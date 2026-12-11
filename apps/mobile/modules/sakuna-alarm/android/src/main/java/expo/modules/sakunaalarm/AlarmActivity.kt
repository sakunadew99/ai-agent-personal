package expo.modules.sakunaalarm

import android.app.AlertDialog
import android.content.Intent
import android.graphics.Color
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * The ringing screen. Shows over the lock screen, runs the wake-up challenges in order, then the morning message.
 * Never a dead end: a challenge that can't run falls back to sums, and "Can't do it" appears after 15 minutes.
 */
class AlarmActivity : ChallengeHost() {
  private val handler = Handler(Looper.getMainLooper())
  private lateinit var root: FrameLayout
  private lateinit var column: LinearLayout
  private lateinit var clock: TextView
  private lateinit var stage: FrameLayout
  private lateinit var bottom: LinearLayout
  private var alarm: Alarm? = null
  private var session: JSONObject? = null
  private var steps: List<String> = emptyList()
  private var current: Challenge? = null
  private var tts: TextToSpeech? = null
  private var voice: MediaPlayer? = null
  private var lastPing = 0L
  private var morning = false
  private var flash: ScreenFlash? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) { setShowWhenLocked(true); setTurnScreenOn(true) }
    else @Suppress("DEPRECATION") window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() { if (morning || session == null) finish() }    // while ringing: do the challenge
    })
    build()
    load()
  }

  override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); if (!morning) load() }

  private fun build() {
    root = FrameLayout(this).apply { setBackgroundColor(Color.parseColor(Ui.BG)) }
    val scroll = ScrollView(this).apply { isFillViewport = true }
    column = Ui.column(this, 14).apply { setPadding(Ui.dp(this@AlarmActivity, 18), Ui.dp(this@AlarmActivity, 36), Ui.dp(this@AlarmActivity, 18), Ui.dp(this@AlarmActivity, 28)) }
    clock = Ui.text(this, "", 64f, bold = true)
    stage = FrameLayout(this)
    bottom = Ui.column(this, 8)
    column.addView(clock); column.addView(stage); column.addView(bottom)
    scroll.addView(column)
    root.addView(scroll)
    setContentView(root)
    flash = ScreenFlash(this, root)
    tickClock()
  }

  private fun tickClock() {
    clock.text = LocalTime.now().format(DateTimeFormatter.ofPattern("HH:mm"))
    handler.postDelayed({ tickClock() }, 10_000)
  }

  private fun load() {
    session = AlarmStore.session(this)
    alarm = session?.let { AlarmStore.get(this, it.optString("alarmId")) }
    val s = session; val a = alarm
    if (s == null || a == null) { showMessage("No alarm is ringing.", close = true); return }
    if (s.optString("kind") == "proof") {                    // the proof alarm has its own screen
      try { startActivity(Intent(this, ProofActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } catch (_: Exception) { }
      finish(); return
    }
    steps = s.optJSONArray("steps")?.let { arr -> (0 until arr.length()).map { arr.optString(it) } } ?: listOf("math")
    if (a.wake == "sunrise" && s.optString("kind") == "ring") sunrise(s.optLong("ringAt", System.currentTimeMillis()))
    else if (a.quiet && s.optString("stage") == "ring") flash?.start()     // bodim mode: a flashing screen next to the vibration
    when (s.optString("stage")) {
      "bath_wait" -> bathWait(s.optLong("bathUntil"))
      "bath2" -> bathSecond()
      else -> startStep(s.optInt("stepIndex", 0))
    }
    renderBottom()
  }

  // ------------------------------------------------------------------------------------------ steps

  private fun startStep(i: Int) {
    current?.stop()
    if (i >= steps.size) { allDone(gaveUp = false); return }
    val a = alarm ?: return
    val backup = session?.optString("kind") == "backup"
    // Before the first unlock after a restart, codes, photos and the camera/voice setup are locked away: sums instead.
    val step = if (!AlarmStore.unlocked(this) && steps[i] in setOf("voice", "qr", "photo", "squats", "pushups", "bath")) "math" else steps[i]
    val c: Challenge = when (step) {
      "walk" -> WalkChallenge(this, a.walkSteps)
      "shake" -> ShakeChallenge(this, a.shakes)
      "voice" -> VoiceChallenge(this)
      "qr" -> QrChallenge(this, "qr1", "bathroom")
      "photo" -> PhotoChallenge(this)
      "squats", "pushups" -> PoseChallenge(this, step, a.reps)
      "bath" -> QrChallenge(this, "qr1", "bathroom") { bathFirstDone() }
      else -> MathChallenge(this, a.mathCount + if (backup) 2 else 0)
    }
    show(c)
  }

  private fun show(c: Challenge) {
    current = c
    stage.removeAllViews()
    val wrap = Ui.column(this, 10)
    val total = steps.size
    val idx = (session?.optInt("stepIndex", 0) ?: 0) + 1
    wrap.addView(Ui.text(this, if (total > 1) "Step $idx of $total · ${c.title}" else c.title, 15f, Ui.MUTED))
    wrap.addView(c.view())
    stage.addView(wrap)
    c.start()
  }

  /** Called by a challenge when it's complete. */
  override fun onStepDone() {
    val s = session ?: return
    current?.stop(); current = null
    val next = s.optInt("stepIndex", 0) + 1
    s.put("stepIndex", next)
    AlarmStore.saveSession(this, s)
    startStep(next)
  }

  /** A challenge couldn't run (no camera, sensor, permission…): sums instead, never stuck. */
  override fun fallback(why: String) {
    runOnUiThread {
      current?.stop()
      val a = alarm ?: return@runOnUiThread
      val m = MathChallenge(this, maxOf(3, a.mathCount))
      show(m)
      (stage.getChildAt(0) as? LinearLayout)?.addView(Ui.text(this, "ℹ $why", 13f, Ui.AMBER), 1)
    }
  }

  /** Any real progress counts as "you're up": the alarm stops getting louder. */
  override fun interacted() {
    val now = System.currentTimeMillis()
    if (now - lastPing > 5_000) { lastPing = now; AlarmService.send(this, "INTERACT") }
  }

  override fun onUserInteraction() { super.onUserInteraction(); interacted(); flash?.stop() }

  // ------------------------------------------------------------------------------------------ bath-first

  private fun bathFirstDone() {
    AlarmService.send(this, "BATH_WAIT")
    val a = alarm ?: return
    val until = System.currentTimeMillis() + a.bathMinutes * 60_000L
    session?.put("stage", "bath_wait")?.put("bathUntil", until)
    bathWait(until)
  }

  private fun bathWait(until: Long) {
    current?.stop(); current = null
    stage.removeAllViews()
    val card = Ui.card(this)
    card.addView(Ui.text(this, "🛁 Bath time", 24f, bold = true))
    val left = Ui.text(this, "", 44f, Ui.GREEN, bold = true)
    card.addView(left)
    card.addView(Ui.text(this, "Leave the phone outside the shower. Come back when the timer ends and scan your second code.", 15f, Ui.MUTED))
    stage.addView(card)
    fun update() {
      val ms = until - System.currentTimeMillis()
      if (ms <= 0) { bathSecond(); return }
      left.text = String.format("%d:%02d", ms / 60_000, (ms / 1000) % 60)
      handler.postDelayed({ if (!morning) update() }, 1000)
    }
    update()
  }

  private fun bathSecond() {
    val s = session ?: return
    s.put("stage", "bath2"); AlarmStore.saveSession(this, s)
    val finish = { AlarmScheduler.cancelBathCheck(this, alarm?.id ?: ""); allDone(gaveUp = false) }
    val c: Challenge = when {
      AlarmStore.qr(this, "qr2").isNotBlank() -> QrChallenge(this, "qr2", "second") { finish() }
      AlarmStore.photoLabels(this).isNotEmpty() -> PhotoChallenge(this) { finish() }
      else -> QrChallenge(this, "qr1", "bathroom") { finish() }
    }
    show(c)
  }

  // ------------------------------------------------------------------------------------------ snooze / can't do it

  private fun renderBottom() {
    bottom.removeAllViews()
    val s = session ?: return
    val a = alarm ?: return
    if (morning) return
    val left = a.snoozeMax - s.optInt("snoozes")
    if (left > 0 && s.optString("kind") != "backup" && s.optString("stage") == "ring" && s.optInt("stepIndex") == 0) {
      val mins = maxOf(2, a.snoozeMinutes - 3 * s.optInt("snoozes"))
      bottom.addView(Ui.button(this, "😴 Snooze $mins min ($left left)", "#26332c", Ui.TEXT) { AlarmService.send(this, "SNOOZE"); finish() })
    }
    val giveUpAt = s.optLong("firstAt", System.currentTimeMillis()) + 15 * 60_000L
    if (System.currentTimeMillis() >= giveUpAt) {
      bottom.addView(Ui.button(this, "Can't do it", "#2a1a1d", Ui.RED) { confirmGiveUp() })
    } else handler.postDelayed({ if (!morning) renderBottom() }, giveUpAt - System.currentTimeMillis() + 500)
  }

  private fun confirmGiveUp() {
    AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
      .setTitle("Can't do it?")
      .setMessage("The alarm stops, but your wake-up streak starts again from zero.")
      .setNegativeButton("Keep trying", null)
      .setPositiveButton("Stop the alarm") { _, _ -> allDone(gaveUp = true) }
      .show()
  }

  // ------------------------------------------------------------------------------------------ done: the morning screen

  private fun allDone(gaveUp: Boolean) {
    if (morning) return
    morning = true
    flash?.stop()
    current?.stop(); current = null
    AlarmService.send(this, if (gaveUp) "GIVEUP" else "DONE")
    window.attributes = window.attributes.apply { screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE }
    root.setBackgroundColor(Color.parseColor(Ui.BG))
    bottom.removeAllViews()
    stage.removeAllViews()
    val a = alarm
    val x = AlarmStore.extras(this)
    val card = Ui.card(this)
    val name = x?.optString("name").orEmpty()
    card.addView(Ui.text(this, if (gaveUp) "Alarm stopped" else "☀️ Good morning${if (name.isNotBlank()) ", $name" else ""}!", 26f, bold = true))
    val text = x?.optString("text").orEmpty()
    if (text.isNotBlank()) card.addView(Ui.text(this, text, 18f))
    x?.optJSONArray("lines")?.let { arr -> for (i in 0 until arr.length()) card.addView(Ui.text(this, "• ${arr.optString(i)}", 15f, Ui.MUTED, center = false)) }
    if (a != null && a.proof && !gaveUp) {
      val by = LocalTime.now().plusMinutes(a.proofMinutes.toLong()).format(DateTimeFormatter.ofPattern("HH:mm"))
      card.addView(Ui.text(this, "🪥🚿 Next: brush and bath by $by. Back in bed = the proof alarm rings.", 15f, Ui.AMBER))
    } else if (a != null && a.guardMinutes > 0 && !gaveUp) card.addView(Ui.text(this, "🛡 Stay-awake check is on for ${a.guardMinutes} min. Keep moving!", 14f, Ui.AMBER))
    stage.addView(card)
    if (gaveUp) bottom.addView(Ui.button(this, "📨 Tell my accountability partner", "#26332c", Ui.TEXT) { share() })
    if (a?.proof == true && !gaveUp) bottom.addView(Ui.button(this, "🪥 Start the morning proof") {
      try { startActivity(Intent(this, ProofActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } catch (_: Exception) { }
      finish()
    })
    bottom.addView(Ui.button(this, "Start my day") { finish() })
    bottom.addView(Ui.button(this, "Open Sakuna", "#26332c", Ui.TEXT) { openApp() })
    if (a?.speak == true && !gaveUp) speak(x)
  }

  private fun speak(x: JSONObject?) {
    val audio = x?.optString("audioPath").orEmpty().removePrefix("file://")
    if (audio.isNotBlank() && File(audio).exists()) {
      try {
        voice = MediaPlayer().apply {
          setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
          setDataSource(audio); prepare(); start()
        }
        return
      } catch (_: Exception) { }
    }
    val say = listOfNotNull(x?.optString("text")?.takeIf { it.isNotBlank() },
      x?.optJSONArray("lines")?.let { arr -> (0 until arr.length()).joinToString(". ") { arr.optString(it) } }?.takeIf { it.isNotBlank() })
      .joinToString(". ").ifBlank { "Good morning. You're up. Have a great day." }
    tts = TextToSpeech(this) { status ->
      if (status == TextToSpeech.SUCCESS) {
        val t = tts ?: return@TextToSpeech
        val want = if (x?.optString("lang") == "si") Locale.forLanguageTag("si-LK") else Locale.US
        t.language = if (t.isLanguageAvailable(want) >= TextToSpeech.LANG_AVAILABLE) want else Locale.US
        t.speak(say.take(1200), TextToSpeech.QUEUE_FLUSH, null, "sakuna-morning")
      }
    }
  }

  private fun share() {
    val a = alarm
    val msg = "I couldn't get up with my ${a?.let { String.format("%02d:%02d", it.hour, it.minute) } ?: ""} alarm today. Please check on me and keep me accountable tomorrow 🙏"
    try { startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, msg), "Tell your partner")) } catch (_: Exception) { }
  }

  private fun openApp() {
    packageManager.getLaunchIntentForPackage(packageName)?.let { startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    finish()
  }

  private fun showMessage(msg: String, close: Boolean) {
    stage.removeAllViews()
    val card = Ui.card(this)
    card.addView(Ui.text(this, msg, 18f))
    if (close) card.addView(Ui.button(this, "Close") { finish() })
    stage.addView(card)
  }

  // ------------------------------------------------------------------------------------------ sunrise: dark amber -> warm white

  private fun sunrise(from: Long) {
    val lead = AlarmScheduler.SUNRISE_LEAD_MIN * 60_000f
    fun step() {
      if (morning) return
      val f = ((System.currentTimeMillis() - from) / lead).coerceIn(0f, 1f)
      val r = (42 + (255 - 42) * f).toInt(); val g = (18 + (244 - 18) * f).toInt(); val b = (5 + (224 - 5) * f).toInt()
      root.setBackgroundColor(Color.rgb(r, g, b))
      clock.setTextColor(if (f > 0.6f) Color.parseColor("#3a2410") else Color.parseColor(Ui.TEXT))
      window.attributes = window.attributes.apply { screenBrightness = 0.02f + 0.98f * f }
      if (f < 1f) handler.postDelayed({ step() }, 3000)
    }
    step()
  }

  override fun onDestroy() {
    handler.removeCallbacksAndMessages(null)
    current?.stop()
    flash?.stop()
    tts?.shutdown()
    try { voice?.release() } catch (_: Exception) { }
    super.onDestroy()
  }
}
