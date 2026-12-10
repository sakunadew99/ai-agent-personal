package expo.modules.sakunaalarm

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.GridLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import androidx.activity.ComponentActivity
import kotlin.math.abs
import kotlin.math.sqrt
import kotlin.random.Random

/** Small view helpers so the ringing screen needs no XML layouts. */
object Ui {
  const val BG = "#0b100e"
  const val CARD = "#18211d"
  const val TEXT = "#f1f6f3"
  const val MUTED = "#9aa9a1"
  const val GREEN = "#3ee08f"
  const val AMBER = "#f5b65b"
  const val RED = "#ff7a8a"

  fun dp(ctx: Context, v: Int): Int = (v * ctx.resources.displayMetrics.density).toInt()

  fun text(ctx: Context, s: String, size: Float = 16f, color: String = TEXT, bold: Boolean = false, center: Boolean = true): TextView =
    TextView(ctx).apply {
      text = s; textSize = size; setTextColor(Color.parseColor(color))
      if (bold) typeface = Typeface.DEFAULT_BOLD
      if (center) gravity = Gravity.CENTER
    }

  fun button(ctx: Context, label: String, bg: String = GREEN, fg: String = "#06130c", onClick: () -> Unit): Button =
    Button(ctx).apply {
      text = label; isAllCaps = false; textSize = 17f; setTextColor(Color.parseColor(fg)); typeface = Typeface.DEFAULT_BOLD
      background = GradientDrawable().apply { cornerRadius = dp(ctx, 28).toFloat(); setColor(Color.parseColor(bg)) }
      setPadding(dp(ctx, 18), dp(ctx, 14), dp(ctx, 18), dp(ctx, 14))
      setOnClickListener { onClick() }
    }

  fun column(ctx: Context, gap: Int = 12): LinearLayout = LinearLayout(ctx).apply {
    orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_HORIZONTAL
    showDividers = LinearLayout.SHOW_DIVIDER_MIDDLE
    dividerDrawable = GradientDrawable().apply { setSize(1, dp(ctx, gap)); setColor(Color.TRANSPARENT) }
  }

  fun card(ctx: Context): LinearLayout = column(ctx, 10).apply {
    background = GradientDrawable().apply { cornerRadius = dp(ctx, 26).toFloat(); setColor(Color.parseColor(CARD)) }
    setPadding(dp(ctx, 18), dp(ctx, 18), dp(ctx, 18), dp(ctx, 18))
  }

  fun progress(ctx: Context, max: Int): ProgressBar =
    ProgressBar(ctx, null, android.R.attr.progressBarStyleHorizontal).apply { this.max = max; progress = 0; minimumHeight = dp(ctx, 10) }

  fun hasPermission(ctx: Context, p: String): Boolean = ctx.checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED
}

/** A screen that runs challenges: the ringing screen (AlarmActivity) and the morning proof (ProofActivity). */
abstract class ChallengeHost : ComponentActivity() {
  /** A challenge finished. */
  abstract fun onStepDone()
  /** A challenge couldn't run (no camera, sensor, permission…). */
  abstract fun fallback(why: String)
  /** Real progress: the person is up. */
  abstract fun interacted()
}

/** One step of the wake-up routine shown on the ringing screen. */
abstract class Challenge(protected val host: ChallengeHost) {
  abstract val title: String
  abstract fun view(): View
  open fun start() {}
  open fun stop() {}
  protected fun done() = host.runOnUiThread { host.onStepDone() }
}

// ------------------------------------------------------------------------------------------------ math

class MathChallenge(host: ChallengeHost, private val count: Int) : Challenge(host) {
  override val title = "Solve $count sums"
  private var solved = 0
  private var answer = 0
  private val entry = StringBuilder()
  private lateinit var question: TextView
  private lateinit var input: TextView
  private lateinit var info: TextView

  override fun view(): View {
    val ctx = host
    val col = Ui.card(ctx)
    info = Ui.text(ctx, "", 14f, Ui.MUTED)
    question = Ui.text(ctx, "", 34f, bold = true)
    input = Ui.text(ctx, "?", 30f, Ui.GREEN, bold = true)
    col.addView(info); col.addView(question); col.addView(input)
    val grid = GridLayout(ctx).apply { columnCount = 3 }
    val keys = listOf("1", "2", "3", "4", "5", "6", "7", "8", "9", "⌫", "0", "OK")
    for (k in keys) {
      val b = Ui.button(ctx, k, if (k == "OK") Ui.GREEN else "#26332c", if (k == "OK") "#06130c" else Ui.TEXT) { key(k) }
      grid.addView(b, GridLayout.LayoutParams().apply {
        width = Ui.dp(ctx, 92); height = Ui.dp(ctx, 62); setMargins(Ui.dp(ctx, 5), Ui.dp(ctx, 5), Ui.dp(ctx, 5), Ui.dp(ctx, 5))
      })
    }
    col.addView(grid)
    next()
    return col
  }

  private fun next() {
    entry.clear(); input.text = "?"
    info.text = "Sum ${solved + 1} of $count"
    when (Random.nextInt(3)) {
      0 -> { val a = Random.nextInt(12, 99); val b = Random.nextInt(12, 99); answer = a + b; question.text = "$a + $b" }
      1 -> { val a = Random.nextInt(40, 99); val b = Random.nextInt(11, a); answer = a - b; question.text = "$a − $b" }
      else -> { val a = Random.nextInt(3, 13); val b = Random.nextInt(6, 20); answer = a * b; question.text = "$a × $b" }
    }
  }

  private fun key(k: String) {
    when (k) {
      "⌫" -> if (entry.isNotEmpty()) entry.deleteCharAt(entry.length - 1)
      "OK" -> {
        if (entry.toString().toIntOrNull() == answer) {
          solved++
          if (solved >= count) { done(); return }
          next(); return
        }
        input.setTextColor(Color.parseColor(Ui.RED)); input.text = "✗ try another"; entry.clear()
        input.postDelayed({ input.setTextColor(Color.parseColor(Ui.GREEN)); next() }, 700)
        return
      }
      else -> if (entry.length < 5) entry.append(k)
    }
    input.text = if (entry.isEmpty()) "?" else entry.toString()
  }
}

// ------------------------------------------------------------------------------------------------ walk / shake (sensors)

class WalkChallenge(host: ChallengeHost, private val target: Int) : Challenge(host), SensorEventListener {
  override val title = "Walk $target steps"
  private var steps = 0
  private var lastStep = 0L
  private var below = true
  private var usingDetector = false
  private lateinit var count: TextView
  private lateinit var bar: ProgressBar
  private val sm = host.getSystemService(SensorManager::class.java)

  override fun view(): View {
    val col = Ui.card(host)
    col.addView(Ui.text(host, "🚶 Get up and walk", 22f, bold = true))
    count = Ui.text(host, "0 / $target", 40f, Ui.GREEN, bold = true)
    bar = Ui.progress(host, target)
    col.addView(count); col.addView(bar)
    col.addView(Ui.text(host, "Carry the phone in your hand or pocket.", 14f, Ui.MUTED))
    return col
  }

  override fun start() {
    val detector = sm?.getDefaultSensor(Sensor.TYPE_STEP_DETECTOR)
    val allowed = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || Ui.hasPermission(host, Manifest.permission.ACTIVITY_RECOGNITION)
    if (detector != null && allowed) { usingDetector = true; sm?.registerListener(this, detector, SensorManager.SENSOR_DELAY_FASTEST) }
    else sm?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)?.let { sm.registerListener(this, it, SensorManager.SENSOR_DELAY_GAME) }
      ?: host.fallback("No step sensor on this phone")
  }

  override fun stop() { sm?.unregisterListener(this) }

  override fun onSensorChanged(e: SensorEvent) {
    if (usingDetector) { step(); return }
    // accelerometer fallback: a step is a peak above ~11.5 m/s² after dipping below ~10
    val m = sqrt(e.values[0] * e.values[0] + e.values[1] * e.values[1] + e.values[2] * e.values[2])
    val now = System.currentTimeMillis()
    if (below && m > 11.5f && now - lastStep > 300) { below = false; lastStep = now; step() }
    else if (m < 10f) below = true
  }

  private fun step() {
    steps++
    count.text = "${minOf(steps, target)} / $target"; bar.progress = minOf(steps, target)
    host.interacted()
    if (steps >= target) { stop(); done() }
  }

  override fun onAccuracyChanged(s: Sensor?, a: Int) {}
}

class ShakeChallenge(host: ChallengeHost, private val target: Int) : Challenge(host), SensorEventListener {
  override val title = "Shake $target times"
  private var shakes = 0
  private var last = 0L
  private lateinit var count: TextView
  private lateinit var bar: ProgressBar
  private val sm = host.getSystemService(SensorManager::class.java)

  override fun view(): View {
    val col = Ui.card(host)
    col.addView(Ui.text(host, "📳 Shake the phone hard", 22f, bold = true))
    count = Ui.text(host, "0 / $target", 40f, Ui.GREEN, bold = true)
    bar = Ui.progress(host, target)
    col.addView(count); col.addView(bar)
    return col
  }

  override fun start() {
    sm?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)?.let { sm.registerListener(this, it, SensorManager.SENSOR_DELAY_GAME) }
      ?: host.fallback("No motion sensor on this phone")
  }

  override fun stop() { sm?.unregisterListener(this) }

  override fun onSensorChanged(e: SensorEvent) {
    val m = sqrt(e.values[0] * e.values[0] + e.values[1] * e.values[1] + e.values[2] * e.values[2])
    val now = System.currentTimeMillis()
    if (abs(m - SensorManager.GRAVITY_EARTH) > 9f && now - last > 250) {
      last = now; shakes++
      count.text = "${minOf(shakes, target)} / $target"; bar.progress = minOf(shakes, target)
      host.interacted()
      if (shakes >= target) { stop(); done() }
    }
  }

  override fun onAccuracyChanged(s: Sensor?, a: Int) {}
}

// ------------------------------------------------------------------------------------------------ voice (tongue twister)

class VoiceChallenge(host: ChallengeHost) : Challenge(host) {
  override val title = "Say the tongue twister"
  private val phrases = listOf(
    "red lorry yellow lorry red lorry yellow lorry", "she sells sea shells by the sea shore",
    "unique new york unique new york", "six slippery snails slid slowly seaward", "fresh fried fish fish fresh fried")
  private val phrase = phrases.random()
  private var recognizer: SpeechRecognizer? = null
  private var fails = 0
  private lateinit var status: TextView

  override fun view(): View {
    val col = Ui.card(host)
    col.addView(Ui.text(host, "🗣 Say this clearly:", 16f, Ui.MUTED))
    col.addView(Ui.text(host, "“${phrase.replaceFirstChar { it.uppercase() }}”", 24f, bold = true))
    status = Ui.text(host, "", 15f, Ui.MUTED)
    col.addView(status)
    col.addView(Ui.button(host, "🎙 Tap and speak") { listen() })
    return col
  }

  override fun start() {
    if (!SpeechRecognizer.isRecognitionAvailable(host) || !Ui.hasPermission(host, Manifest.permission.RECORD_AUDIO)) {
      host.fallback("Voice isn't available, so do a few sums instead"); return
    }
    recognizer = SpeechRecognizer.createSpeechRecognizer(host).apply { setRecognitionListener(listener) }
  }

  private fun listen() {
    val r = recognizer ?: return
    AlarmService.send(host, "QUIET")                 // pause the alarm sound so the microphone can hear you
    status.text = "Listening…"
    r.startListening(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
      .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
      .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-US").putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5))
  }

  private fun matches(said: String): Boolean {
    val want = phrase.split(' ').filter { it.isNotBlank() }
    val got = said.lowercase().replace(Regex("[^a-z ]"), " ").split(' ').filter { it.isNotBlank() }.toMutableList()
    var hit = 0
    for (w in want) { val i = got.indexOf(w); if (i >= 0) { hit++; got.removeAt(i) } }
    return hit >= (want.size * 0.7).toInt()
  }

  private val listener = object : RecognitionListener {
    override fun onResults(results: Bundle?) {
      AlarmService.send(host, "RESUME")
      val said = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION) ?: arrayListOf()
      if (said.any { matches(it) }) { stop(); done(); return }
      fails++
      status.text = "Heard: “${said.firstOrNull() ?: "…"}”. Try again."
      if (fails >= 4) host.fallback("Let's do sums instead")
    }
    override fun onError(error: Int) {
      AlarmService.send(host, "RESUME")
      fails++
      status.text = "Didn't catch that. Tap and try again."
      if (fails >= 4) host.fallback("Let's do sums instead")
    }
    override fun onReadyForSpeech(params: Bundle?) {}
    override fun onBeginningOfSpeech() {}
    override fun onRmsChanged(rmsdB: Float) {}
    override fun onBufferReceived(buffer: ByteArray?) {}
    override fun onEndOfSpeech() {}
    override fun onPartialResults(partialResults: Bundle?) {}
    override fun onEvent(eventType: Int, params: Bundle?) {}
  }

  override fun stop() {
    try { recognizer?.destroy() } catch (_: Exception) { }
    recognizer = null
  }
}
