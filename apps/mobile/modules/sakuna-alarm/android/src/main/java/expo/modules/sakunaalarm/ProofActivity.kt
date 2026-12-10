package expo.modules.sakunaalarm

import android.app.AlertDialog
import android.content.Intent
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import org.json.JSONObject
import java.time.Instant
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/**
 * The morning proof screen: before photo -> brush (toothpaste code, brushing motion, foam) -> bath (soap code, walk,
 * stay + water sound, walk back) -> after photo with your towel. Opens when the proof alarm rings, from the
 * "Proof by 06:25" notification, or from the good-morning screen. Shows over the lock screen.
 * Never a dead end: a check that can't run is skipped (and logged), "Bathroom busy" waits, "I'm sick" ends it,
 * and 15 minutes after the proof alarm first rang, "Can't do it" offers a harder replacement (30 squats + 5 sums).
 */
class ProofActivity : ChallengeHost() {
  private val handler = Handler(Looper.getMainLooper())
  private lateinit var root: FrameLayout
  private lateinit var clock: TextView
  private lateinit var header: TextView
  private lateinit var sub: TextView
  private lateinit var list: TextView
  private lateinit var stage: FrameLayout
  private lateinit var bottom: LinearLayout
  private var current: Challenge? = null
  private var bath: BathChallenge? = null
  private var step = ""
  private var part = 0
  private var replaceIndex = 0
  private var lastPing = 0L
  private var flash: ScreenFlash? = null
  private var flashDismissed = false
  private var lockView: TextView? = null
  private var retried = false
  private var final = false

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) { setShowWhenLocked(true); setTurnScreenOn(true) }
    else @Suppress("DEPRECATION") window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)       // the bath check listens while the screen is on
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        if (lockView != null) return                                        // pocket lock: hold to unlock instead
        if (final || Proof.session(this@ProofActivity)?.optString("state") != "ringing") finish()
      }
    })
    build()
    load()
    tick()
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    flashDismissed = false                                                  // a new ring: flash again (bodim mode)
    if (final) { final = false; current = null }
    load()
  }

  private fun build() {
    root = FrameLayout(this).apply { setBackgroundColor(Color.parseColor(Ui.BG)) }
    val scroll = ScrollView(this).apply { isFillViewport = true }
    val column = Ui.column(this, 12).apply { setPadding(Ui.dp(this@ProofActivity, 18), Ui.dp(this@ProofActivity, 30), Ui.dp(this@ProofActivity, 18), Ui.dp(this@ProofActivity, 28)) }
    clock = Ui.text(this, "", 40f, bold = true)
    header = Ui.text(this, "", 24f, bold = true)
    sub = Ui.text(this, "", 15f, Ui.AMBER)
    list = Ui.text(this, "", 15f, Ui.MUTED)
    stage = FrameLayout(this)
    bottom = Ui.column(this, 8)
    listOf(clock, header, sub, list, stage, bottom).forEach { column.addView(it) }
    scroll.addView(column)
    root.addView(scroll)
    setContentView(root)
    flash = ScreenFlash(this, root)
  }

  private fun hhmm(ms: Long): String = Instant.ofEpochMilli(ms).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("HH:mm"))

  /** Every 5 s: clock, header (the state can change from outside: a ring, a busy pause ending), bottom buttons. */
  private fun tick() {
    clock.text = LocalTime.now().format(DateTimeFormatter.ofPattern("HH:mm"))
    if (!final) Proof.session(this)?.let { s -> if (Proof.isFinal(s.optString("state"))) showFinal(s) else { refreshHeader(s); renderBottom(s) } }
    lockView?.let { v -> v.text = "🔒 ${bath?.lockText() ?: "Pocket lock"}\n\nHold anywhere to unlock" }
    handler.postDelayed({ tick() }, if (lockView != null) 1000L else 5000L)
  }

  private fun load() {
    val s = Proof.session(this)
    if (s == null) {
      if (!retried) { retried = true; message("Getting your morning proof ready…"); handler.postDelayed({ load() }, 1500); return }
      showFinal(null); return
    }
    if (Proof.isFinal(s.optString("state"))) { showFinal(s); return }
    refreshHeader(s)
    renderBottom(s)
    if (current == null) next()
  }

  private fun alarm(s: JSONObject?): Alarm? = s?.let { AlarmStore.get(this, it.optString("alarmId")) }

  private fun refreshHeader(s: JSONObject) {
    val st = s.optString("state")
    val ringing = st == "ringing" && AlarmService.running
    header.text = when (st) { "ringing" -> "⏰ Proof alarm"; "busy" -> "🚿 Bathroom busy"; else -> "🪥🚿 Morning proof" }
    val mins = maxOf(0L, (s.optLong("deadline") - System.currentTimeMillis()) / 60_000L)
    sub.text = when (st) {
      "ringing" -> "Scan your toothpaste or soap to stop the ringing"
      "busy" -> "The proof alarm waits until ${hhmm(s.optLong("nextRingAt"))}"
      "doing" -> "Keep going · next check ${hhmm(s.optLong("stepDeadline"))}"
      else -> if (s.optLong("firstRingAt") > 0) "Proof alarm again at ${hhmm(s.optLong("nextRingAt"))}"
              else "Finish by ${hhmm(s.optLong("deadline"))} · $mins min left"
    }
    list.text = Proof.checklist(s)
    if (ringing && s.optBoolean("quiet") && !flashDismissed) flash?.start() else flash?.stop()
  }

  // ------------------------------------------------------------------------------------------ steps

  private fun next() {
    val s = Proof.session(this) ?: return showFinal(null)
    if (Proof.isFinal(s.optString("state"))) return showFinal(s)
    val done = Proof.done(s)
    val steps = Proof.steps(s)
    val todo = mutableListOf<String>()
    if ("towel" in steps && "before" !in done && "bath" !in done) todo += "before"
    todo += steps.filter { it !in done }
    if (todo.isEmpty()) { Proof.finish(this, "done"); showFinal(Proof.session(this)); return }
    startStep(todo.first(), 0)
  }

  private fun startStep(st: String, p: Int) {
    current?.stop(); current = null; bath = null
    step = st; part = p
    val s = Proof.session(this) ?: return showFinal(null)
    val a = alarm(s)
    when (st) {
      "before" -> show(SelfieChallenge(this, after = false, before = null) { r ->
        Proof.note(this, "before", r); Proof.stepDone(this, "before"); next() }, skippable = true)
      "brush" -> if (p == 0) scanOrTap("paste", "🪥 Scan your toothpaste barcode to start", 6 * 60_000L)
        else show(BrushChallenge(this, 60) { foam -> Proof.note(this, "foam", foam); Proof.stepDone(this, "brush"); next() }, skippable = true)
      "bath" -> if (p == 0) scanOrTap("soap", "🧼 Scan your soap / kit tag to start the bath", ((a?.bathMinutes ?: 10) + 15) * 60_000L)
        else {
          val b = BathChallenge(this, a?.bathMinutes ?: 10, 60, { on -> pocketLock(on) }) { water, skipped ->
            Proof.note(this, "water", water); skipped.forEach { Proof.skipped(this, "bath:$it") }
            Proof.stepDone(this, "bath"); next()
          }
          bath = b
          show(b, skippable = false)
        }
      "towel" -> show(SelfieChallenge(this, after = true, before = s.optJSONObject("before")) { r ->
        Proof.note(this, "after", r); if (r.optBoolean("wetHair")) Proof.note(this, "wetHair", true)
        Proof.stepDone(this, "towel"); next() }, skippable = true)
    }
  }

  /** Scanning your toothpaste / soap code starts the step (and quiets the proof alarm). No code set up: a tap starts it. */
  private fun scanOrTap(slot: String, heading: String, limitMs: Long) {
    val code = AlarmStore.qr(this, slot).ifBlank { AlarmStore.qr(this, "qr1") }
    val st = step
    val go = { Proof.started(this, st, limitMs); startStep(st, 1) }
    if (code.isNotBlank()) { show(CodeScan(this, code, heading) { go() }, skippable = true); return }
    stage.removeAllViews()
    val card = Ui.card(this)
    card.addView(Ui.text(this, if (st == "brush") "🪥 Brush your teeth" else "🚿 Bath time", 22f, bold = true))
    card.addView(Ui.text(this, "No ${if (st == "brush") "toothpaste" else "soap"} code is set up, so a tap starts it. Add one in Sakuna → Smart alarm → Morning proof setup for a stronger proof.", 14f, Ui.MUTED))
    card.addView(Ui.button(this, "Start") { Proof.skipped(this, "$st:code"); go() })
    stage.addView(card)
  }

  private fun show(c: Challenge, skippable: Boolean) {
    current = c
    stage.removeAllViews()
    val wrap = Ui.column(this, 10)
    wrap.addView(c.view())
    stage.addView(wrap)
    c.start()
    if (skippable) {
      val mine = c
      handler.postDelayed({
        if (current === mine && !final) wrap.addView(Ui.button(this, "Skip this check", "#26332c", Ui.MUTED) {
          Proof.skipped(this, "$step:camera"); current?.stop(); current = null; advance()
        })
      }, 120_000)
    }
  }

  /** Move past the current part (after a skip or a check that couldn't run). */
  private fun advance() {
    when (step) {
      "brush", "bath" -> if (part == 0) { Proof.started(this, step, if (step == "brush") 6 * 60_000L else 25 * 60_000L); startStep(step, 1) }
                         else { Proof.stepDone(this, step); next() }
      "replace" -> onStepDone()
      else -> { Proof.stepDone(this, step); next() }
    }
  }

  override fun fallback(why: String) {
    runOnUiThread {
      current?.stop(); current = null
      if (step == "replace") { show(MathChallenge(this, 5), skippable = false); replaceIndex = 1; return@runOnUiThread }
      Proof.skipped(this, "$step:${why.take(40)}")
      android.widget.Toast.makeText(this, "Skipped: $why", android.widget.Toast.LENGTH_LONG).show()
      advance()
    }
  }

  /** Standard challenges (the replacement squats and sums) report here. */
  override fun onStepDone() {
    if (step != "replace") return
    current?.stop(); current = null
    replaceIndex++
    if (replaceIndex == 1) show(MathChallenge(this, 5), skippable = false)
    else { Proof.finish(this, "replaced"); showFinal(Proof.session(this)) }
  }

  override fun interacted() {
    val now = System.currentTimeMillis()
    if (now - lastPing > 5_000) { lastPing = now; AlarmService.send(this, "INTERACT") }
  }

  override fun onUserInteraction() {
    super.onUserInteraction()
    interacted()
    if (flash != null) { flashDismissed = true; flash?.stop() }
  }

  // ------------------------------------------------------------------------------------------ bottom buttons

  private fun renderBottom(s: JSONObject) {
    bottom.removeAllViews()
    if (final || step == "replace") return
    val st = s.optString("state")
    val left = Proof.BUSY_MAX - s.optInt("busy")
    if ("bath" !in Proof.done(s) && left > 0 && st != "busy") bottom.addView(Ui.button(this, "🚿 Bathroom busy · wait 10 min ($left left)", "#26332c", Ui.TEXT) {
      if (Proof.busy(this)) { Proof.session(this)?.let { refreshHeader(it); renderBottom(it) } }
    })
    val first = s.optLong("firstRingAt")
    if (first > 0 && System.currentTimeMillis() - first >= Proof.GIVE_UP_AFTER_MS)
      bottom.addView(Ui.button(this, "Can't do it", "#2a1a1d", Ui.RED) { confirmReplace() })
    bottom.addView(Ui.button(this, "🤒 I'm sick / emergency", "#26332c", Ui.MUTED) { confirmSick() })
    if (st != "ringing") bottom.addView(Ui.button(this, "Close (keep going later)", "#18211d", Ui.MUTED) { finish() })
  }

  private fun confirmSick() {
    AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
      .setTitle("Turn off today's proof?")
      .setMessage("The proof alarm stops for today. Your streak pauses; it doesn't break. Get well soon.")
      .setNegativeButton("Keep going", null)
      .setPositiveButton("Turn it off") { _, _ -> Proof.finish(this, "sick"); showFinal(Proof.session(this)) }
      .show()
  }

  private fun confirmReplace() {
    AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
      .setTitle("Can't brush and bathe right now?")
      .setMessage("Do the harder replacement instead: 30 squats, then 5 sums. Your streak is kept, with fewer points.")
      .setNegativeButton("Keep trying", null)
      .setPositiveButton("Do the replacement") { _, _ ->
        current?.stop(); current = null
        step = "replace"; replaceIndex = 0
        Proof.started(this, "replace", 10 * 60_000L)
        bottom.removeAllViews()
        show(PoseChallenge(this, "squats", 30), skippable = false)
      }
      .show()
  }

  // ------------------------------------------------------------------------------------------ pocket lock (phone in a pouch)

  private fun pocketLock(on: Boolean) {
    if (on && lockView == null) {
      val v = Ui.text(this, "🔒 Pocket lock\n\nHold anywhere to unlock", 30f, Ui.GREEN, bold = true).apply {
        setBackgroundColor(Color.BLACK); gravity = Gravity.CENTER; isClickable = true; isLongClickable = true
        setOnLongClickListener { pocketLock(false); true }
      }
      root.addView(v, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
      lockView = v
      window.attributes = window.attributes.apply { screenBrightness = 0.02f }      // dim, but the screen (and mic) stay on
    } else if (!on && lockView != null) {
      root.removeView(lockView)
      lockView = null
      window.attributes = window.attributes.apply { screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE }
    }
  }

  // ------------------------------------------------------------------------------------------ results

  private fun message(text: String) {
    stage.removeAllViews()
    val card = Ui.card(this)
    card.addView(Ui.text(this, text, 18f))
    stage.addView(card)
  }

  private fun showFinal(s: JSONObject?) {
    final = true
    current?.stop(); current = null; bath = null
    pocketLock(false); flash?.stop()
    header.text = "🪥🚿 Morning proof"
    sub.text = ""
    list.text = s?.let { Proof.checklist(it) } ?: ""
    stage.removeAllViews()
    val card = Ui.card(this)
    val (title, line) = when (s?.optString("result")) {
      "ontime" -> "✅ Done before the deadline!" to "+20 points when Sakuna syncs. Have a great day."
      "late" -> "✅ Done" to "+5 points (after the proof alarm rang). Tomorrow: beat the deadline for +20."
      "replaced" -> "💪 Replacement done" to "Streak kept, +2 points. Try the real thing tomorrow."
      "sick" -> "🤒 Proof off for today" to "Rest well. Your streak is paused, not broken."
      "missed" -> "Today's proof was missed" to "The proof alarm stopped after an hour. Tomorrow is a new start."
      else -> "No morning proof right now" to "It starts after an alarm with Morning proof turned on."
    }
    card.addView(Ui.text(this, title, 24f, bold = true))
    card.addView(Ui.text(this, line, 16f, Ui.MUTED))
    if (s != null) {
      val extras = listOfNotNull(
        if (s.optBoolean("foam")) "🪥 Foam seen" else null,
        if (s.optBoolean("wetHair")) "💧 Wet hair seen" else null,
        if (s.optInt("water") > 0) "🚿 Water heard ${s.optInt("water")} s" else null,
      )
      if (extras.isNotEmpty()) card.addView(Ui.text(this, extras.joinToString(" · "), 14f, Ui.GREEN))
    }
    stage.addView(card)
    bottom.removeAllViews()
    bottom.addView(Ui.button(this, "Start my day") { finish() })
    bottom.addView(Ui.button(this, "Open Sakuna", "#26332c", Ui.TEXT) {
      packageManager.getLaunchIntentForPackage(packageName)?.let { startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
      finish()
    })
  }

  override fun onDestroy() {
    handler.removeCallbacksAndMessages(null)
    current?.stop()
    flash?.stop()
    super.onDestroy()
  }
}
