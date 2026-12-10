package expo.modules.sakunaalarm

import android.Manifest
import android.app.Activity
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.PointF
import android.graphics.Rect
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.face.Face
import com.google.mlkit.vision.face.FaceDetection
import com.google.mlkit.vision.face.FaceDetectorOptions
import com.google.mlkit.vision.pose.Pose
import com.google.mlkit.vision.pose.PoseDetection
import com.google.mlkit.vision.pose.PoseLandmark
import com.google.mlkit.vision.pose.defaults.PoseDetectorOptions
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.time.LocalDate
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.hypot
import kotlin.math.ln
import kotlin.math.log10
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

/*
 * Morning proof checks. Everything runs on the phone: camera frames and sound are analysed in memory and thrown away.
 * Only small numbers are kept (hair brightness, towel colour match, seconds of water sound). Proof photos are saved only
 * if you switch "Keep my proof photos" on: then in the app's private no-backup folder, deleted after 7 days.
 */

// ------------------------------------------------------------------------------------------------ pixels

object Pix {
  fun upright(bmp: Bitmap, rotation: Int): Bitmap =
    if (rotation == 0) bmp else Bitmap.createBitmap(bmp, 0, 0, bmp.width, bmp.height, Matrix().apply { postRotate(rotation.toFloat()) }, true)

  fun clip(b: Bitmap, l: Float, t: Float, r: Float, btm: Float): Rect? {
    val rect = Rect(l.toInt().coerceIn(0, b.width), t.toInt().coerceIn(0, b.height), r.toInt().coerceIn(0, b.width), btm.toInt().coerceIn(0, b.height))
    return if (rect.width() < 8 || rect.height() < 8) null else rect
  }

  /** Visits about 3,600 pixels of [r] as HSV. */
  private inline fun each(b: Bitmap, r: Rect, f: (FloatArray) -> Unit) {
    val step = maxOf(1, maxOf(r.width(), r.height()) / 60)
    val hsv = FloatArray(3)
    var y = r.top
    while (y < r.bottom) {
      var x = r.left
      while (x < r.right) { Color.colorToHSV(b.getPixel(x, y), hsv); f(hsv); x += step }
      y += step
    }
  }

  /** Brightness, saturation, white share (foam) and shine share (wet skin highlights) of a region. */
  fun stats(b: Bitmap, r: Rect): FloatArray {
    var n = 0; var v = 0f; var s = 0f; var white = 0; var shine = 0
    each(b, r) { h -> n++; v += h[2]; s += h[1]; if (h[2] > 0.78f && h[1] < 0.18f) white++; if (h[2] > 0.92f && h[1] < 0.12f) shine++ }
    if (n == 0) return floatArrayOf(0f, 0f, 0f, 0f)
    return floatArrayOf(v / n, s / n, white.toFloat() / n, shine.toFloat() / n)
  }

  /** Colour fingerprint: 12 hues x 3 saturations + 3 greys (white / grey / dark towels). Sums to 1. */
  fun towelHist(b: Bitmap, r: Rect): FloatArray {
    val h = FloatArray(39)
    var n = 0
    each(b, r) { p ->
      val i = if (p[1] < 0.2f || p[2] < 0.15f) 36 + (if (p[2] < 0.35f) 0 else if (p[2] < 0.7f) 1 else 2)
              else ((p[0] / 30f).toInt().coerceIn(0, 11)) * 3 + (if (p[1] < 0.45f) 0 else if (p[1] < 0.75f) 1 else 2)
      h[i] += 1f; n++
    }
    if (n > 0) for (i in h.indices) h[i] /= n
    return h
  }

  fun match(a: FloatArray, b: FloatArray): Float = if (a.size != b.size) 0f else a.indices.sumOf { minOf(a[it], b[it]).toDouble() }.toFloat()
}

/** Optional proof photos: app-private, excluded from backups (noBackupFilesDir), kept 7 days. Off unless you switch it on. */
object ProofPhotos {
  private fun dir(ctx: Context) = File(ctx.noBackupFilesDir, "proof").apply { mkdirs() }

  fun save(ctx: Context, bmp: Bitmap, kind: String) {
    if (!AlarmStore.keepPhotos(ctx)) return
    try {
      prune(ctx)
      val scale = minOf(1f, 720f / maxOf(bmp.width, bmp.height))
      val small = if (scale < 1f) Bitmap.createScaledBitmap(bmp, (bmp.width * scale).toInt(), (bmp.height * scale).toInt(), true) else bmp
      FileOutputStream(File(dir(ctx), "${LocalDate.now()}-$kind.jpg")).use { small.compress(Bitmap.CompressFormat.JPEG, 80, it) }
    } catch (_: Exception) { }
  }

  fun prune(ctx: Context) {
    val oldest = LocalDate.now().minusDays(7).toString()
    dir(ctx).listFiles()?.forEach { f -> if (f.name.take(10) < oldest) f.delete() }
  }

  fun listJson(ctx: Context): String {
    prune(ctx)
    val arr = JSONArray()
    dir(ctx).listFiles()?.sortedByDescending { it.name }?.forEach { f ->
      arr.put(JSONObject().put("uri", "file://" + f.absolutePath).put("day", f.name.take(10)).put("kind", f.name.drop(11).substringBefore(".")))
    }
    return arr.toString()
  }

  fun deleteAll(ctx: Context) { dir(ctx).listFiles()?.forEach { it.delete() } }
}

/** Bodim mode: the screen flashes while the alarm rings, so a vibrating phone is seen, not just heard. */
class ScreenFlash(private val act: Activity, private val view: View) {
  private val handler = Handler(Looper.getMainLooper())
  private var on = false
  private var bright = false
  fun start() {
    if (on) return
    on = true
    act.window.attributes = act.window.attributes.apply { screenBrightness = 1f }
    tick()
  }
  private fun tick() {
    if (!on) return
    bright = !bright
    view.setBackgroundColor(Color.parseColor(if (bright) "#f4f7f5" else Ui.BG))
    handler.postDelayed({ tick() }, 550)
  }
  fun stop() {
    if (!on) return
    on = false
    handler.removeCallbacksAndMessages(null)
    view.setBackgroundColor(Color.parseColor(Ui.BG))
    act.window.attributes = act.window.attributes.apply { screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE }
  }
}

// ------------------------------------------------------------------------------------------------ scan a code

/** Scan one saved code (toothpaste barcode, soap tag…). Two matching frames in a row = found. */
class CodeScan(host: ChallengeHost, private val expected: String, private val headingText: String, private val onOk: () -> Unit) :
  CameraChallenge(host, front = false) {
  override val title = headingText
  private val scanner = BarcodeScanning.getClient()
  private var hits = 0
  private var finished = false

  override fun heading() = headingText

  override fun frame(bmp: Bitmap, rotation: Int, release: () -> Unit) {
    scanner.process(InputImage.fromBitmap(bmp, rotation))
      .addOnSuccessListener { codes ->
        val values = codes.mapNotNull { it.rawValue }
        when {
          values.contains(expected) -> { hits++; status.text = "✓ Found it"; if (hits >= 2 && !finished) { finished = true; host.interacted(); stop(); onOk() } }
          values.isNotEmpty() -> { hits = 0; status.text = "That's a different code" }
          else -> status.text = "Hold the code in front of the camera"
        }
      }
      .addOnCompleteListener { release() }
  }

  override fun stop() { super.stop(); try { scanner.close() } catch (_: Exception) { } }
}

// ------------------------------------------------------------------------------------------------ selfie: before / after the bath

/**
 * Chest-up selfie with the front camera. Exactly one face (a second face is rejected: only you), eyes open (the awake
 * check). Before: notes hair brightness and skin shine. After: also needs your towel (its colour fingerprint from setup)
 * and at least 8 minutes since the before photo; hair darker or more shine than before = wet (a bonus, never required).
 */
class SelfieChallenge(host: ChallengeHost, private val after: Boolean, private val before: JSONObject?, private val onOk: (JSONObject) -> Unit) :
  CameraChallenge(host, front = true) {
  override val title = if (after) "After photo: you + your towel" else "Before photo"
  private val detector = FaceDetection.getClient(FaceDetectorOptions.Builder()
    .setPerformanceMode(FaceDetectorOptions.PERFORMANCE_MODE_FAST)
    .setClassificationMode(FaceDetectorOptions.CLASSIFICATION_MODE_ALL)
    .setMinFaceSize(0.15f).build())
  private val towel = AlarmStore.towelPrint(host)
  private var good = 0
  private var finished = false

  override fun heading() = if (after) "🧍 After photo: chest-up, towel on your shoulders" else "🙂 Before photo: chest-up, eyes open"

  override fun extra(col: LinearLayout) {
    col.addView(Ui.text(host, "Only you in the picture. Checked on the phone; nothing is uploaded.", 13f, Ui.MUTED))
  }

  override fun frame(bmp: Bitmap, rotation: Int, release: () -> Unit) {
    val up = try { Pix.upright(bmp, rotation) } catch (_: Exception) { release(); return }
    detector.process(InputImage.fromBitmap(up, 0))
      .addOnSuccessListener { faces -> onFaces(up, faces) }
      .addOnCompleteListener { release() }
  }

  private fun miss(why: String) { good = 0; status.text = why }

  private fun onFaces(b: Bitmap, faces: List<Face>) {
    if (finished) return
    if (faces.isEmpty()) return miss("Show your face and chest")
    if (faces.size > 1) return miss("Only you in the photo, please")
    val f = faces[0]
    val box = f.boundingBox
    val w = box.width().toFloat(); val h = box.height().toFloat()
    if (w < b.width * 0.18f) return miss("Come a little closer")
    if ((f.leftEyeOpenProbability ?: 0.7f) < 0.55f || (f.rightEyeOpenProbability ?: 0.7f) < 0.55f) return miss("Open your eyes 👀")
    val chest = Pix.clip(b, box.left - w * 0.6f, box.bottom + h * 0.15f, box.right + w * 0.6f, box.bottom + h * 1.6f)
      ?: return miss("Move the phone back a little: show your shoulders")
    val hair = Pix.clip(b, box.left - w * 0.1f, box.top - h * 0.45f, box.right + w * 0.1f, box.top + h * 0.08f)
    val beforeAt = before?.optLong("at") ?: 0L
    if (after && beforeAt > 0 && System.currentTimeMillis() - beforeAt < 8 * 60_000L) return miss("Too soon: the after photo needs 8+ minutes after the before photo")
    if (after && towel != null) {
      val m = Pix.match(Pix.towelHist(b, chest), towel)
      if (m < 0.45f) return miss("Show your towel on your shoulders (${(m * 100).toInt()}% match)")
    }
    good++
    host.interacted()
    status.text = "✓ Hold still…"
    if (good < 4) return
    finished = true
    val hs = hair?.let { Pix.stats(b, it) } ?: floatArrayOf(0f, 0f, 0f, 0f)
    val cs = Pix.stats(b, chest)
    val out = JSONObject().put("at", System.currentTimeMillis()).put("hairL", hs[0].toDouble()).put("shine", cs[3].toDouble())
    if (after && before != null && before.has("hairL")) {
      val darker = hs[0] < before.optDouble("hairL") * 0.94          // wet hair looks darker
      val shinier = cs[3] > before.optDouble("shine") + 0.01         // water on the skin catches the light
      out.put("wetHair", darker).put("shinier", shinier)
    }
    ProofPhotos.save(host, b, if (after) "after" else "before")
    stop()
    onOk(out)
  }

  override fun stop() { super.stop(); try { detector.close() } catch (_: Exception) { } }
}

// ------------------------------------------------------------------------------------------------ brushing motion (pose)

/**
 * Front camera on the sink shelf, or the phone in your other hand. Brushing = a hand at your mouth that keeps moving back
 * and forth; [seconds] of it in total. Then up to 8 s looking for white foam around the mouth (a bonus, never required).
 */
class BrushChallenge(host: ChallengeHost, private val seconds: Int, private val onOk: (Boolean) -> Unit) : CameraChallenge(host, front = true) {
  override val title = "Brush for $seconds seconds"
  private val detector = PoseDetection.getClient(PoseDetectorOptions.Builder().setDetectorMode(PoseDetectorOptions.STREAM_MODE).build())
  private val trail = ArrayDeque<Pair<Long, PointF>>()
  private var brushedMs = 0L
  private var lastAt = 0L
  private var foamFrom = 0L
  private var foamHits = 0
  private var finished = false
  private lateinit var count: TextView
  private lateinit var bar: ProgressBar

  override fun heading() = "🪥 Brush your teeth: face and brushing hand in view"

  override fun extra(col: LinearLayout) {
    count = Ui.text(host, "0 / $seconds s", 34f, Ui.GREEN, bold = true)
    bar = Ui.progress(host, seconds)
    col.addView(count); col.addView(bar)
    col.addView(Ui.text(host, "Prop the phone on the sink or hold it in your other hand. Move the brush around your teeth.", 13f, Ui.MUTED))
  }

  override fun frame(bmp: Bitmap, rotation: Int, release: () -> Unit) {
    val up = try { Pix.upright(bmp, rotation) } catch (_: Exception) { release(); return }
    detector.process(InputImage.fromBitmap(up, 0))
      .addOnSuccessListener { pose -> onPose(up, pose) }
      .addOnCompleteListener { release() }
  }

  private fun lm(p: Pose, type: Int, min: Float): PoseLandmark? = p.getPoseLandmark(type)?.takeIf { it.inFrameLikelihood > min }
  private fun d(a: PointF, b: PointF) = hypot(a.x - b.x, a.y - b.y)

  private fun onPose(b: Bitmap, p: Pose) {
    if (finished) return
    val now = System.currentTimeMillis()
    val dt = if (lastAt == 0L) 0L else minOf(400L, now - lastAt)
    lastAt = now
    val ml = lm(p, PoseLandmark.LEFT_MOUTH, 0.5f); val mr = lm(p, PoseLandmark.RIGHT_MOUTH, 0.5f)
    if (ml == null || mr == null) { status.text = "Show your face"; trail.clear(); return }
    val mouth = PointF((ml.position.x + mr.position.x) / 2, (ml.position.y + mr.position.y) / 2)
    val el = lm(p, PoseLandmark.LEFT_EAR, 0.3f); val er = lm(p, PoseLandmark.RIGHT_EAR, 0.3f)
    val eyl = lm(p, PoseLandmark.LEFT_EYE_OUTER, 0.3f); val eyr = lm(p, PoseLandmark.RIGHT_EYE_OUTER, 0.3f)
    val scale = when {
      el != null && er != null -> d(el.position, er.position)
      eyl != null && eyr != null -> d(eyl.position, eyr.position) * 2.2f
      else -> d(ml.position, mr.position) * 3f
    }.coerceAtLeast(20f)

    if (brushedMs >= seconds * 1000L) { foam(b, mouth, scale, d(ml.position, mr.position), now); return }

    val hands = listOf(PoseLandmark.LEFT_WRIST, PoseLandmark.RIGHT_WRIST, PoseLandmark.LEFT_INDEX, PoseLandmark.RIGHT_INDEX,
      PoseLandmark.LEFT_THUMB, PoseLandmark.RIGHT_THUMB, PoseLandmark.LEFT_PINKY, PoseLandmark.RIGHT_PINKY).mapNotNull { lm(p, it, 0.3f) }
    val hand = hands.minByOrNull { d(it.position, mouth) }
    if (hand == null || d(hand.position, mouth) > scale * 1.3f) { status.text = "Bring the brush to your mouth"; trail.clear(); return }

    trail.addLast(now to PointF((hand.position.x - mouth.x) / scale, (hand.position.y - mouth.y) / scale))
    while (trail.isNotEmpty() && now - trail.first().first > 1500) trail.removeFirst()
    if (moving()) {
      brushedMs += dt
      val s = (brushedMs / 1000).toInt().coerceAtMost(seconds)
      count.text = "$s / $seconds s"; bar.progress = s
      status.text = "🪥 Brushing… keep going"
      host.interacted()
      if (brushedMs >= seconds * 1000L) { foamFrom = now; status.text = "✓ Done! Now show your mouth (foam check)" }
    } else status.text = "Keep the brush moving"
  }

  /** Back-and-forth: enough travel on the main axis and at least one change of direction in the last 1.5 s. */
  private fun moving(): Boolean {
    if (trail.size < 4) return false
    val xs = trail.map { it.second.x }; val ys = trail.map { it.second.y }
    val rx = xs.max() - xs.min(); val ry = ys.max() - ys.min()
    val axis = if (rx >= ry) xs else ys
    if (maxOf(rx, ry) < 0.04f) return false
    var turns = 0; var dir = 0
    for (i in 1 until axis.size) {
      val delta = axis[i] - axis[i - 1]
      if (abs(delta) < 0.01f) continue
      val nd = if (delta > 0) 1 else -1
      if (dir != 0 && nd != dir) turns++
      dir = nd
    }
    return turns >= 1
  }

  private fun foam(b: Bitmap, mouth: PointF, scale: Float, mouthW: Float, now: Long) {
    val r = maxOf(mouthW * 0.9f, scale * 0.22f)
    val rect = Pix.clip(b, mouth.x - r, mouth.y - r * 0.6f, mouth.x + r, mouth.y + r * 0.8f)
    if (rect != null && Pix.stats(b, rect)[2] >= 0.10f) foamHits++
    if (foamHits >= 3) { finish(true); return }
    if (now - foamFrom > 8_000) finish(false)
  }

  private fun finish(foam: Boolean) {
    if (finished) return
    finished = true
    stop()
    onOk(foam)
  }

  override fun stop() { super.stop(); try { detector.close() } catch (_: Exception) { } }
}

// ------------------------------------------------------------------------------------------------ water sound

/** One 64 ms sound frame: loudness (dBFS), flatness (noise-like 0..1), brightness (2-7.8 kHz share), 16-band shape. */
class WaterFeatures(val db: Float, val flat: Float, val bright: Float, val shape: FloatArray)

/**
 * Listens for running water / bucket pours. Plain signal maths, no AI model: running water is a steady, bright, noise-like
 * hiss (flat spectrum with plenty of 2-8 kHz), unlike voices, music or a fan. If you recorded your own shower in setup,
 * the sound must also match its shape. Reports once a second: water yes/no. Audio is never saved or sent.
 */
class WaterMeter(ctx: Context, private val onSecond: (water: Boolean, info: String) -> Unit) {
  companion object {
    const val RATE = 16000
    const val N = 1024
    private val EDGES = IntArray(17) { i -> (200.0 * (7800.0 / 200.0).pow(i / 16.0) / (RATE.toDouble() / N)).toInt().coerceIn(1, N / 2 - 1) }


    /** One 64 ms frame -> loudness (dBFS), flatness 500 Hz-7.8 kHz, brightness (2-7.8 kHz share) and the 16-band shape. */
    fun features(x: ShortArray): WaterFeatures {
      val re = DoubleArray(N); val im = DoubleArray(N)
      var sq = 0.0
      for (i in 0 until N) {
        val v = x[i] / 32768.0
        sq += v * v
        re[i] = v * (0.5 - 0.5 * cos(2 * PI * i / (N - 1)))     // Hann window
      }
      fft(re, im)
      val p = DoubleArray(N / 2) { re[it] * re[it] + im[it] * im[it] + 1e-12 }
      var lnSum = 0.0; var sum = 0.0
      for (k in 32 until 500) { lnSum += ln(p[k]); sum += p[k] }
      val flat = (exp(lnSum / 468) / (sum / 468)).toFloat()
      var hi = 0.0; var all = 0.0
      for (k in 13 until 500) { all += p[k]; if (k >= 128) hi += p[k] }
      val bands = DoubleArray(16) { b -> var e = 0.0; for (k in EDGES[b] until maxOf(EDGES[b] + 1, EDGES[b + 1])) e += p[k]; ln(e + 1e-9) }
      val mean = bands.average()
      val c = bands.map { it - mean }
      val norm = sqrt(c.sumOf { it * it }).coerceAtLeast(1e-9)
      return WaterFeatures((10 * log10(sq / N + 1e-12)).toFloat(), flat, (hi / all).toFloat(), FloatArray(16) { (c[it] / norm).toFloat() })
    }

    fun similar(a: FloatArray, b: FloatArray): Float = if (a.size != b.size) 0f else a.indices.sumOf { (a[it] * b[it]).toDouble() }.toFloat()

    fun isWater(f: WaterFeatures, print: FloatArray?, printDb: Float): Boolean =
      if (print != null) similar(f.shape, print) >= 0.8f && f.db > printDb - 15f && f.flat > 0.12f
      else f.db > -55f && f.flat > 0.25f && f.bright > 0.2f

    private fun fft(re: DoubleArray, im: DoubleArray) {
      val n = re.size
      var j = 0
      for (i in 1 until n) {
        var bit = n shr 1
        while (j and bit != 0) { j = j xor bit; bit = bit shr 1 }
        j = j xor bit
        if (i < j) { val t = re[i]; re[i] = re[j]; re[j] = t; val u = im[i]; im[i] = im[j]; im[j] = u }
      }
      var len = 2
      while (len <= n) {
        val ang = -2 * PI / len
        for (i in 0 until n step len) {
          for (k in 0 until len / 2) {
            val wr = cos(ang * k); val wi = sin(ang * k)
            val ar = re[i + k + len / 2] * wr - im[i + k + len / 2] * wi
            val ai = re[i + k + len / 2] * wi + im[i + k + len / 2] * wr
            re[i + k + len / 2] = re[i + k] - ar; im[i + k + len / 2] = im[i + k] - ai
            re[i + k] += ar; im[i + k] += ai
          }
        }
        len = len shl 1
      }
    }
  }

  private val app = ctx.applicationContext
  private val print = AlarmStore.waterPrint(ctx)
  private val printDb = AlarmStore.waterLevel(ctx)
  private val main = Handler(Looper.getMainLooper())
  @Volatile private var running = false
  private var thread: Thread? = null
  /** For the setup screen: every frame's features. */
  var onFrame: ((WaterFeatures) -> Unit)? = null

  fun start(): Boolean {
    if (!Ui.hasPermission(app, Manifest.permission.RECORD_AUDIO)) return false
    val min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
    if (min <= 0) return false
    val rec = try { AudioRecord(MediaRecorder.AudioSource.MIC, RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(min, N * 4)) }
              catch (_: Exception) { return false }
    if (rec.state != AudioRecord.STATE_INITIALIZED) { rec.release(); return false }
    running = true
    thread = Thread {
      val buf = ShortArray(N)
      var frames = 0; var wet = 0; var last = ""
      try {
        rec.startRecording()
        while (running) {
          var got = 0
          while (got < N && running) { val r = rec.read(buf, got, N - got); if (r <= 0) break; got += r }
          if (got < N) continue
          val f = features(buf)
          onFrame?.let { cb -> main.post { cb(f) } }
          frames++; if (isWater(f, print, printDb)) wet++
          last = "${f.db.toInt()} dB · flat ${"%.2f".format(f.flat)} · bright ${"%.2f".format(f.bright)}"
          if (frames >= 15) {                                 // ~1 second
            val water = wet >= 9
            val info = last
            main.post { if (running) onSecond(water, info) }
            frames = 0; wet = 0
          }
        }
      } catch (_: Exception) {
      } finally {
        try { rec.stop() } catch (_: Exception) { }
        rec.release()
      }
    }.apply { isDaemon = true; start() }
    return true
  }

  fun stop() { running = false; thread = null }
}

// ------------------------------------------------------------------------------------------------ bath: steps + time + water

/**
 * After scanning your soap / kit tag: walk to the bathroom (8+ steps), stay at least [minutes] with water heard for
 * [waterSeconds] (phone in a pouch or on the shelf), then walk back (8+ steps). Walking far during the bath (25+ steps
 * within 40 s) restarts the bath timer. Without a step sensor or microphone those parts are skipped, not blocking.
 */
class BathChallenge(host: ChallengeHost, private val minutes: Int, private val waterSeconds: Int,
                    private val lock: (Boolean) -> Unit, private val onOk: (Int, List<String>) -> Unit) : Challenge(host), SensorEventListener {
  override val title = "Bath"
  private enum class Phase { WALK, STAY, BACK }
  private var phase = Phase.WALK
  private val sm = host.getSystemService(SensorManager::class.java)
  private var stepsOk = false
  private var phaseSteps = 0
  private val recent = ArrayDeque<Long>()
  private var stayFrom = 0L
  private var water = 0
  private var meter: WaterMeter? = null
  private var micOk = false
  private val skipped = mutableListOf<String>()
  private val handler = Handler(Looper.getMainLooper())
  private var finished = false
  private lateinit var head: TextView
  private lateinit var big: TextView
  private lateinit var waterLine: TextView
  private lateinit var stepLine: TextView

  override fun view(): View {
    val col = Ui.card(host)
    head = Ui.text(host, "", 20f, bold = true)
    big = Ui.text(host, "", 44f, Ui.GREEN, bold = true)
    waterLine = Ui.text(host, "", 15f, Ui.MUTED)
    stepLine = Ui.text(host, "", 15f, Ui.MUTED)
    col.addView(head); col.addView(big); col.addView(waterLine); col.addView(stepLine)
    col.addView(Ui.text(host, "Keep the phone with you in a waterproof pouch, or on the bathroom shelf. Screen stays on; use pocket lock.", 13f, Ui.MUTED))
    col.addView(Ui.button(host, "🔒 Pocket lock", "#26332c", Ui.TEXT) { lock(true) })
    return col
  }

  override fun start() {
    val det = sm?.getDefaultSensor(Sensor.TYPE_STEP_DETECTOR)
    val allowed = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || Ui.hasPermission(host, Manifest.permission.ACTIVITY_RECOGNITION)
    if (det != null && allowed) { stepsOk = true; sm?.registerListener(this, det, SensorManager.SENSOR_DELAY_FASTEST) }
    else skipped += "steps"
    if (stepsOk) enter(Phase.WALK) else enter(Phase.STAY)
    tick()
  }

  private fun enter(p: Phase) {
    phase = p; phaseSteps = 0; recent.clear()
    when (p) {
      Phase.WALK -> head.text = "🚶 Walk to the bathroom"
      Phase.STAY -> {
        head.text = "🚿 Bath time"
        stayFrom = System.currentTimeMillis()
        if (meter == null) {
          val m = WaterMeter(host) { wet, _ -> if (wet && phase == Phase.STAY) water++ }
          micOk = m.start()
          if (micOk) meter = m else skipped += "water"
        }
        handler.postDelayed({ if (!finished && phase == Phase.STAY) lock(true) }, 20_000)
      }
      Phase.BACK -> { head.text = "🚶 Walk back to your room"; meter?.stop(); meter = null; lock(false) }
    }
    render()
  }

  private fun tick() {
    if (finished) return
    if (phase == Phase.STAY) {
      val left = stayFrom + minutes * 60_000L - System.currentTimeMillis()
      val enoughWater = !micOk || water >= waterSeconds
      if (left <= 0 && enoughWater) { if (stepsOk) enter(Phase.BACK) else complete(); return }
    }
    render()
    handler.postDelayed({ tick() }, 1000)
  }

  private fun render() {
    when (phase) {
      Phase.WALK -> { big.text = "${minOf(phaseSteps, 8)} / 8"; stepLine.text = "steps" }
      Phase.STAY -> {
        val left = maxOf(0L, stayFrom + minutes * 60_000L - System.currentTimeMillis())
        big.text = String.format("%d:%02d", left / 60_000, (left / 1000) % 60)
        stepLine.text = if (stepsOk) "Stay in the bathroom (a long walk restarts the timer)" else "No step sensor: timer only"
      }
      Phase.BACK -> { big.text = "${minOf(phaseSteps, 8)} / 8"; stepLine.text = "steps" }
    }
    waterLine.text = when {
      phase != Phase.STAY && water == 0 -> ""
      !micOk -> "💧 Water check off (microphone not allowed)"
      else -> "💧 Water heard: ${minOf(water, waterSeconds)} / $waterSeconds s"
    }
  }

  /** Text for the pocket-lock screen. */
  fun lockText(): String = when (phase) {
    Phase.STAY -> "${big.text}\n💧 ${minOf(water, waterSeconds)} / $waterSeconds s"
    else -> head.text.toString()
  }

  override fun onSensorChanged(e: SensorEvent) {
    if (finished) return
    phaseSteps++
    host.interacted()
    val now = System.currentTimeMillis()
    when (phase) {
      Phase.WALK -> if (phaseSteps >= 8) enter(Phase.STAY)
      Phase.STAY -> {
        recent.addLast(now)
        while (recent.isNotEmpty() && now - recent.first() > 40_000) recent.removeFirst()
        if (recent.size >= 25) {                                       // walked away (back to bed?): the bath starts over
          recent.clear(); stayFrom = now
          head.text = "🚿 You walked away: bath timer restarted"
        }
      }
      Phase.BACK -> if (phaseSteps >= 8) complete()
    }
    render()
  }

  override fun onAccuracyChanged(s: Sensor?, a: Int) {}

  private fun complete() {
    if (finished) return
    finished = true
    stop()
    onOk(water, skipped)
  }

  override fun stop() {
    handler.removeCallbacksAndMessages(null)
    sm?.unregisterListener(this)
    meter?.stop(); meter = null
    lock(false)
  }
}
