package expo.modules.sakunaalarm

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.util.Size
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.ExperimentalGetImage
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.face.Face
import com.google.mlkit.vision.face.FaceDetection
import com.google.mlkit.vision.face.FaceDetector
import com.google.mlkit.vision.face.FaceDetectorOptions
import com.google.mlkit.vision.face.FaceLandmark
import org.json.JSONObject
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.roundToInt

/** Results and the distance calibration, kept on the phone until the app reads them. */
object Checks {
  private const val PREFS = "sakuna_checks"
  val MODES = setOf("blink", "distance", "meditate", "pulse")

  private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  /** Opens a check. Returns null when it opened, or a short reason. */
  fun open(ctx: Context, from: Activity?, json: String): String? {
    val o = try { JSONObject(json) } catch (_: Exception) { return "Bad check settings" }
    val mode = o.optString("mode")
    if (mode !in MODES) return "Unknown check"
    if (ctx.checkSelfPermission(Manifest.permission.CAMERA) != android.content.pm.PackageManager.PERMISSION_GRANTED) return "Allow the camera first"
    clear(ctx)
    val i = Intent(ctx, CheckActivity::class.java).putExtra("mode", mode).putExtra("id", o.optString("id").take(40))
      .putExtra("endsAt", o.optLong("endsAt", 0L)).putExtra("nudge", o.optBoolean("nudge", false))
      .putExtra("context", o.optString("context", "check").take(12))
    return try {
      if (from != null) from.startActivity(i) else ctx.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      null
    } catch (e: Exception) { e.message ?: "The check couldn't open" }
  }

  fun save(ctx: Context, o: JSONObject) { prefs(ctx).edit().putString("result", o.put("at", System.currentTimeMillis()).toString()).apply() }
  fun result(ctx: Context): String = prefs(ctx).getString("result", "") ?: ""
  fun clear(ctx: Context) { prefs(ctx).edit().remove("result").apply() }

  fun calibration(ctx: Context): Double = prefs(ctx).getFloat("dist_k", 0f).toDouble()
  fun setCalibration(ctx: Context, k: Double) { prefs(ctx).edit().putFloat("dist_k", k.toFloat()).putLong("dist_at", System.currentTimeMillis()).apply() }
  fun clearCalibration(ctx: Context) { prefs(ctx).edit().remove("dist_k").remove("dist_at").apply() }
  fun calibrationJson(ctx: Context): String =
    JSONObject().put("calibrated", calibration(ctx) > 0).put("at", prefs(ctx).getLong("dist_at", 0L)).toString()
}

/**
 * Eye and body checks with the camera, measured on the phone with Google ML Kit's bundled face model (the pulse needs
 * no model). Frames are analysed in memory and dropped; nothing is saved, uploaded or sent to AI. Only the numbers are
 * kept for the app. The camera runs only while this screen is open.
 *  - blink: read for 60 s; blinks a minute while your face is in view.
 *  - distance: live screen-to-eye distance from the gap between your eyes; calibrate once at 40 cm.
 *  - meditate: phone propped up, screen dim: share of time your eyes were closed, and nods (optional gentle buzz).
 *  - pulse: a fingertip over the back camera with the torch on, 30 s.
 */
class CheckActivity : ComponentActivity() {
  private val main = Handler(Looper.getMainLooper())
  private var mode = "blink"
  private var worker: ExecutorService? = null
  private var detector: FaceDetector? = null
  private var provider: ProcessCameraProvider? = null
  private var camera: Camera? = null
  @Volatile private var closed = false
  @Volatile private var lastAt = 0L
  private var finished = false

  private lateinit var big: TextView
  private lateinit var status: TextView
  private lateinit var bar: ProgressBar
  private lateinit var action: android.widget.Button
  private var faceDot: TextView? = null

  // shared measurement state (written on the camera thread, read by the 4-a-second UI tick)
  @Volatile private var running = false
  @Volatile private var startedAt = 0L
  @Volatile private var faceSeen = 0L
  private val blink = BlinkCounter.State()
  private val nod = NodWatch.State()
  @Volatile private var faceFrames = 0
  @Volatile private var closedFrames = 0
  @Volatile private var allFrames = 0
  private val liveCm = ArrayList<Double>()
  private val measuredCm = ArrayList<Double>()
  private val calGaps = ArrayList<Double>()
  @Volatile private var calibrating = 0L               // when calibration sampling began (0 = not calibrating)
  @Volatile private var focalPx = 0.0
  private var k = 0.0
  private val pulseT = ArrayList<Long>()
  private val pulseR = ArrayList<Double>()
  @Volatile private var fingerOn = false
  @Volatile private var fingerSince = 0L
  @Volatile private var pulseNow: Pulse.Estimate? = null
  private var endsAt = 0L
  private var nudge = false

  private val tick = object : Runnable { override fun run() { if (!closed) { refresh(); main.postDelayed(this, 250) } } }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    mode = intent.getStringExtra("mode")?.takeIf { it in Checks.MODES } ?: "blink"
    endsAt = intent.getLongExtra("endsAt", 0L)
    nudge = intent.getBooleanExtra("nudge", false)
    k = Checks.calibration(this)
    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    if (mode == "meditate") window.attributes = window.attributes.apply { screenBrightness = 0.02f }
    setContentView(layout())
    if (!Ui.hasPermission(this, Manifest.permission.CAMERA)) { status.text = "Camera permission is off. Allow it in Sakuna and try again."; return }
    startCamera()
    if (mode == "meditate") begin()           // a sit starts right away; the others wait for Start
    main.post(tick)
  }

  // ------------------------------------------------------------------ layout
  private fun layout(): View {
    val dark = mode == "meditate"
    val col = Ui.column(this, 14).apply {
      setPadding(Ui.dp(context, 20), Ui.dp(context, 28), Ui.dp(context, 20), Ui.dp(context, 28))
      setBackgroundColor(Color.parseColor(if (dark) "#000000" else Ui.BG))
    }
    val (title, sub) = when (mode) {
      "distance" -> "📏 Screen distance" to "Hold the phone as you usually do. Below about 30 cm is close for long reading."
      "meditate" -> "👁 Eyes check is on" to "Camera on this phone only · nothing saved but the numbers"
      "pulse" -> "❤️ Finger pulse" to "Cover the back camera and the flash with a fingertip. Rest your hand and keep still for 30 seconds."
      else -> "👁 Blink check" to "Read the text below normally for 60 seconds. Sakuna counts blinks while it sees your face."
    }
    col.addView(Ui.text(this, title, if (dark) 15f else 22f, if (dark) "#5d6b63" else Ui.TEXT, bold = !dark))
    col.addView(Ui.text(this, sub, 13f, if (dark) "#3d4842" else Ui.MUTED))
    if (mode != "meditate") {
      val pv = PreviewView(this).apply { scaleType = PreviewView.ScaleType.FILL_CENTER; implementationMode = PreviewView.ImplementationMode.COMPATIBLE }
      previewView = pv
      col.addView(pv, LinearLayout.LayoutParams(Ui.dp(this, if (mode == "pulse") 120 else 150), Ui.dp(this, if (mode == "pulse") 120 else 200)))
      faceDot = Ui.text(this, "", 13f, Ui.MUTED).also { col.addView(it) }
    }
    big = Ui.text(this, if (mode == "meditate") "" else "—", if (mode == "meditate") 40f else 44f, if (dark) "#4a564f" else Ui.TEXT, bold = true)
    col.addView(big)
    status = Ui.text(this, "Starting the camera…", 15f, if (dark) "#3d4842" else Ui.MUTED)
    col.addView(status)
    bar = Ui.progress(this, 1000)
    if (mode != "distance") col.addView(bar, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, Ui.dp(this, 10)))
    if (mode == "blink") col.addView(Ui.text(this, READING, 17f, Ui.TEXT, center = false).apply { setLineSpacing(0f, 1.25f) })
    val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER }
    action = when (mode) {
      "meditate" -> Ui.button(this, "Stop", "#1a1f1c", "#7d8a83") { done(true) }
      "distance" -> Ui.button(this, "Measure 30 s") { begin() }
      else -> Ui.button(this, "Start") { begin() }
    }
    row.addView(action)
    if (mode == "distance") {
      row.addView(View(this), LinearLayout.LayoutParams(Ui.dp(this, 10), 1))
      row.addView(Ui.button(this, if (k > 0) "Recalibrate" else "Calibrate", Ui.CARD, Ui.TEXT) { calibrate() })
    }
    if (mode != "meditate") {
      row.addView(View(this), LinearLayout.LayoutParams(Ui.dp(this, 10), 1))
      row.addView(Ui.button(this, "Close", Ui.CARD, Ui.TEXT) { finish() })
    }
    col.addView(row)
    return ScrollView(this).apply { setBackgroundColor(Color.parseColor(if (dark) "#000000" else Ui.BG)); addView(col) }
  }

  private var previewView: PreviewView? = null

  // ------------------------------------------------------------------ camera
  private fun startCamera() {
    val w = Executors.newSingleThreadExecutor()
    worker = w
    if (mode != "pulse") {
      detector = FaceDetection.getClient(FaceDetectorOptions.Builder()
        .setPerformanceMode(FaceDetectorOptions.PERFORMANCE_MODE_FAST)
        .setClassificationMode(FaceDetectorOptions.CLASSIFICATION_MODE_ALL)
        .setLandmarkMode(if (mode == "distance") FaceDetectorOptions.LANDMARK_MODE_ALL else FaceDetectorOptions.LANDMARK_MODE_NONE)
        .setMinFaceSize(0.15f)
        .build())
      if (mode == "distance") w.execute { focalPx = frontFocalPx() }
    }
    val future = ProcessCameraProvider.getInstance(this)
    future.addListener({
      if (closed) return@addListener
      try {
        val p = future.get()
        provider = p
        val front = mode != "pulse"
        val selector = if (front && p.hasCamera(CameraSelector.DEFAULT_FRONT_CAMERA)) CameraSelector.DEFAULT_FRONT_CAMERA else CameraSelector.DEFAULT_BACK_CAMERA
        val size = if (mode == "pulse") Size(320, 240) else Size(640, 480)
        val res = ResolutionSelector.Builder().setResolutionStrategy(ResolutionStrategy(size, ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER)).build()
        val analysis = ImageAnalysis.Builder().setResolutionSelector(res)
          .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
          .apply { if (mode == "pulse") setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_RGBA_8888) }
          .build()
        analysis.setAnalyzer(w) { img -> if (mode == "pulse") pulseFrame(img) else faceFrame(img) }
        p.unbindAll()
        val pv = previewView
        camera = if (pv != null) {
          val preview = Preview.Builder().setResolutionSelector(res).build().also { it.setSurfaceProvider(pv.surfaceProvider) }
          p.bindToLifecycle(this, selector, preview, analysis)
        } else p.bindToLifecycle(this, selector, analysis)
        if (mode == "pulse") {
          if (camera?.cameraInfo?.hasFlashUnit() == true) camera?.cameraControl?.enableTorch(true)
          else status.text = "No flash on this camera: sit near a bright light."
        }
        if (mode != "meditate" && !running) status.text = readyText()
      } catch (e: Exception) {
        status.text = "The camera couldn't start: ${e.message ?: "unknown error"}"
      }
    }, { r -> main.post(r) })
  }

  private fun readyText() = when (mode) {
    "distance" -> if (k > 0) "Calibrated ✓ Hold the phone as usual." else "Not calibrated: the number is a rough guess. Tap Calibrate once for your own eyes."
    "pulse" -> "Cover the camera and flash, then tap Start."
    else -> "Tap Start, then read normally."
  }

  @androidx.annotation.OptIn(markerClass = [ExperimentalGetImage::class])
  private fun faceFrame(img: ImageProxy) {
    val now = SystemClock.elapsedRealtime()
    if (closed || (mode == "meditate" && now - lastAt < 250)) { img.close(); return }
    lastAt = now
    val media = img.image
    if (media == null) { img.close(); return }
    val rot = img.imageInfo.rotationDegrees
    val width = if (rot % 180 == 0) img.width else img.height
    try {
      val faces = Tasks.await(detector!!.process(InputImage.fromMediaImage(media, rot)))
      onFace(faces.maxByOrNull { it.boundingBox.width() }, now, width)
    } catch (_: Exception) {
    } finally { img.close() }
  }

  private fun eyesOpen(f: Face?): Float? {
    val l = f?.leftEyeOpenProbability ?: return null
    val r = f.rightEyeOpenProbability ?: return null
    return (l + r) / 2f
  }

  private fun onFace(face: Face?, now: Long, width: Int) {
    if (face != null) faceSeen = now
    when (mode) {
      "blink" -> if (running) synchronized(blink) { BlinkCounter.frame(blink, eyesOpen(face), now) }
      "meditate" -> if (running) {
        allFrames++
        val p = eyesOpen(face)
        if (p != null) {
          faceFrames++
          if (p < minOf(0.35, blink.openLevel * 0.45)) closedFrames++
          if (p > 0.5f) blink.openLevel = blink.openLevel * 0.95 + p * 0.05
        }
        if (NodWatch.frame(nod, face?.headEulerAngleX, now) && nudge) buzz()
      }
      "distance" -> {
        val le = face?.getLandmark(FaceLandmark.LEFT_EYE)?.position
        val re = face?.getLandmark(FaceLandmark.RIGHT_EYE)?.position
        if (face == null || le == null || re == null || abs(face.headEulerAngleY) > 30f) return
        val gap = hypot((le.x - re.x).toDouble(), (le.y - re.y).toDouble()) / cos(Math.toRadians(face.headEulerAngleY.toDouble()))
        synchronized(liveCm) {
          if (calibrating > 0L) { calGaps.add(gap / width); return }
          val fp = if (focalPx > 0) focalPx * width / FOCAL_REF_WIDTH else width * 0.85
          val cm = Distance.cm(gap, width, k, fp)
          if (cm !in 8.0..150.0) return
          liveCm.add(cm); if (liveCm.size > 12) liveCm.removeAt(0)
          if (running) measuredCm.add(cm)
        }
      }
    }
  }

  /** Front camera focal length in pixels for an image FOCAL_REF_WIDTH wide along the sensor's long side. */
  private fun frontFocalPx(): Double = try {
    val cm = getSystemService(CameraManager::class.java)
    val id = cm.cameraIdList.firstOrNull { cm.getCameraCharacteristics(it).get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_FRONT }
    val ch = id?.let { cm.getCameraCharacteristics(it) }
    val f = ch?.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS)?.firstOrNull()
    val s = ch?.get(CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE)
    // Portrait images are upright: their width runs along the sensor's short side.
    if (f != null && s != null && s.width > 0 && s.height > 0) f / minOf(s.width, s.height) * FOCAL_REF_WIDTH else 0.0
  } catch (_: Exception) { 0.0 }

  private fun pulseFrame(img: ImageProxy) {
    try {
      if (closed) return
      val now = SystemClock.elapsedRealtime()
      val plane = img.planes[0]
      val buf = plane.buffer
      val rs = plane.rowStride; val ps = plane.pixelStride
      var r = 0L; var g = 0L; var n = 0
      val x0 = img.width / 4; val x1 = img.width * 3 / 4; val y0 = img.height / 4; val y1 = img.height * 3 / 4
      var y = y0
      while (y < y1) {
        var x = x0
        while (x < x1) {
          val i = y * rs + x * ps
          r += buf.get(i).toInt() and 0xff; g += buf.get(i + 1).toInt() and 0xff; n++
          x += 6
        }
        y += 6
      }
      if (n == 0) return
      val red = r.toDouble() / n; val green = g.toDouble() / n
      val finger = red > 90 && green < red * 0.6
      synchronized(pulseT) {
        if (!finger) { if (fingerOn) { pulseT.clear(); pulseR.clear() }; fingerOn = false; return }
        if (!fingerOn) { fingerOn = true; fingerSince = now }
        if (!running || now - fingerSince < 2_500L) return            // let the brightness settle first
        pulseT.add(now); pulseR.add(red)
        if (pulseT.size % 15 == 0) pulseNow = Pulse.estimate(pulseT.toLongArray(), pulseR.toDoubleArray())
      }
    } catch (_: Exception) {
    } finally { img.close() }
  }

  // ------------------------------------------------------------------ flow
  private fun begin() {
    if (running) return
    synchronized(blink) { blink.blinks = 0; blink.longClosures = 0; blink.faceMs = 0L; blink.frames = 0; blink.lastFaceAt = 0L; blink.closed = false }
    synchronized(liveCm) { measuredCm.clear() }
    synchronized(pulseT) { pulseT.clear(); pulseR.clear(); pulseNow = null; if (fingerOn) fingerSince = SystemClock.elapsedRealtime() }
    startedAt = SystemClock.elapsedRealtime()
    running = true
    if (mode != "meditate") { action.isEnabled = false; action.alpha = 0.5f }
  }

  private fun calibrate() {
    if (running || calibrating > 0L) return
    status.text = "Hold the phone 40 cm from your eyes (about elbow to fingertips). Measuring in 3…"
    main.postDelayed({ status.text = "Measuring in 2…" }, 1000)
    main.postDelayed({ status.text = "Measuring in 1…" }, 2000)
    main.postDelayed({ synchronized(liveCm) { calGaps.clear(); calibrating = SystemClock.elapsedRealtime() }; status.text = "Hold still…" }, 3000)
    main.postDelayed({
      val gaps = synchronized(liveCm) { calibrating = 0L; ArrayList(calGaps) }
      if (gaps.size < 8) { status.text = "Couldn't see both eyes clearly. Face the phone in good light and try again."; return@postDelayed }
      k = 40.0 * Distance.median(gaps)
      Checks.setCalibration(this, k)
      synchronized(liveCm) { liveCm.clear() }
      status.text = "Calibrated ✓ Now hold the phone as you usually do."
    }, 5200)
  }

  private fun refresh() {
    val now = SystemClock.elapsedRealtime()
    val face = now - faceSeen < 1_000L
    faceDot?.text = when (mode) {
      "pulse" -> if (fingerOn) "● Finger on the camera" else "○ Cover the camera and flash"
      else -> if (face) "● Face found" else "○ Looking for your face…"
    }
    faceDot?.setTextColor(Color.parseColor(if (face || (mode == "pulse" && fingerOn)) Ui.GREEN else Ui.AMBER))
    val elapsed = if (running) now - startedAt else 0L
    when (mode) {
      "blink" -> if (running) {
        bar.progress = (elapsed * 1000 / BLINK_MS).toInt().coerceAtMost(1000)
        big.text = "${((BLINK_MS - elapsed) / 1000).coerceAtLeast(0)} s"
        status.text = if (face) "Keep reading normally…" else "Sakuna can't see your face: hold the phone in front of you."
        if (elapsed >= BLINK_MS) done(true)
      }
      "distance" -> {
        val cm = synchronized(liveCm) { if (liveCm.size >= 3) Distance.median(liveCm) else 0.0 }
        if (cm > 0 && now - faceSeen < 1_500L) {
          big.text = "${cm.roundToInt()} cm"
          big.setTextColor(Color.parseColor(if (cm < 30) Ui.RED else if (cm < 40) Ui.AMBER else Ui.GREEN))
        } else if (!face) big.text = "—"
        if (running) {
          status.text = "Measuring how you usually hold it… ${((DIST_MS - elapsed) / 1000).coerceAtLeast(0)} s"
          if (elapsed >= DIST_MS) done(true)
        }
      }
      "pulse" -> {
        val est = pulseNow
        if (running) {
          val have = synchronized(pulseT) { if (pulseT.size > 1) pulseT.last() - pulseT.first() else 0L }
          bar.progress = (have * 1000 / PULSE_MS).toInt().coerceAtMost(1000)
          big.text = if (est != null && have >= 8_000L) "${est.bpm} bpm" else if (fingerOn) "…" else "—"
          status.text = when {
            !fingerOn -> "Cover the back camera and the flash fully with your fingertip."
            have < 8_000L -> "Keep still… finding your pulse"
            else -> "Keep still… ${((PULSE_MS - have) / 1000).coerceAtLeast(0)} s"
          }
          if (have >= PULSE_MS) done(true)
        }
      }
      "meditate" -> {
        val left = if (endsAt > 0) endsAt - System.currentTimeMillis() else -1L
        big.text = if (left >= 0) mmss(left / 1000) else mmss(elapsed / 1000)
        status.text = if (face) "" else "Prop the phone so the camera sees your face"
        if (endsAt > 0 && System.currentTimeMillis() >= endsAt) done(true)
      }
    }
  }

  private fun mmss(s: Long) = String.format(java.util.Locale.US, "%d:%02d", s / 60, s % 60)

  private fun buzz() {
    main.post {
      try { getSystemService(Vibrator::class.java)?.vibrate(VibrationEffect.createOneShot(300, VibrationEffect.DEFAULT_AMPLITUDE)) } catch (_: Exception) { }
    }
  }

  /** Ends the check: keeps the numbers for the app (when there is something worth keeping) and closes. */
  private fun done(save: Boolean) {
    if (finished) return
    finished = true
    if (save && running) result()?.let { Checks.save(this, it) }
    running = false
    finish()
  }

  private fun result(): JSONObject? {
    val secs = ((SystemClock.elapsedRealtime() - startedAt) / 1000).toInt()
    val o = JSONObject().put("mode", mode).put("seconds", secs)
    return when (mode) {
      "blink" -> synchronized(blink) {
        val fps = if (secs > 0) blink.frames.toDouble() / secs else 0.0
        val faceS = (blink.faceMs / 1000).toInt()
        o.put("blinks", blink.blinks).put("per_min", Math.round(BlinkCounter.perMinute(blink) * 10) / 10.0).put("face_s", faceS)
          .put("fps", Math.round(fps * 10) / 10.0).put("long_closures", blink.longClosures).put("valid", faceS >= 20 && fps >= 8)
      }
      "distance" -> synchronized(liveCm) {
        if (measuredCm.size < 10) return null
        val close = measuredCm.count { it < 30 } * 100 / measuredCm.size
        o.put("cm", Math.round(Distance.median(measuredCm) * 10) / 10.0).put("close_pct", close).put("calibrated", k > 0)
          .put("samples", measuredCm.size).put("valid", true)
      }
      "pulse" -> {
        val est = synchronized(pulseT) { if (pulseT.size >= 60) Pulse.estimate(pulseT.toLongArray(), pulseR.toDoubleArray()) else null } ?: return null
        o.put("bpm", est.bpm).put("quality", est.quality).put("valid", est.quality != "poor" && est.bpm in 35..200)
          .put("context", intent.getStringExtra("context") ?: "check")
        est.rmssd?.let { o.put("rmssd", it) }
        o
      }
      else -> {
        if (secs < 30 || allFrames < 20) return null
        o.put("id", intent.getStringExtra("id") ?: "").put("eyes_closed_pct", if (faceFrames > 0) closedFrames * 100 / faceFrames else 0)
          .put("face_pct", allFrames.takeIf { it > 0 }?.let { faceFrames * 100 / it } ?: 0).put("nods", nod.nods).put("valid", faceFrames >= allFrames / 3)
      }
    }
  }

  override fun onStop() {
    super.onStop()
    // Leaving the screen stops the camera (it never runs in the background). A sit keeps what it measured so far.
    if (!finished && !isChangingConfigurations) done(mode == "meditate")
  }

  override fun onDestroy() {
    closed = true
    main.removeCallbacksAndMessages(null)
    try { if (mode == "pulse") camera?.cameraControl?.enableTorch(false) } catch (_: Exception) { }
    try { provider?.unbindAll() } catch (_: Exception) { }
    worker?.shutdown()
    try { detector?.close() } catch (_: Exception) { }
    super.onDestroy()
  }

  companion object {
    private const val BLINK_MS = 60_000L
    private const val DIST_MS = 30_000L
    private const val PULSE_MS = 30_000L
    private const val FOCAL_REF_WIDTH = 1000.0
    private const val READING = "Your eyes blink about 15 to 20 times a minute when you talk or look around. On a screen, many people " +
      "blink far less, and some blinks only close the eye halfway. Each full blink spreads a fresh tear film over the eye, so fewer " +
      "blinks can leave eyes feeling dry, tired or gritty by the evening.\n\nA few habits help. Every 20 minutes, look at something " +
      "about six metres away for 20 seconds. Hold the phone a little further away than feels natural, at least 30 to 40 centimetres. " +
      "Turn the brightness to match the room, and blink fully and slowly a few times when you notice your eyes feel dry.\n\nKeep " +
      "reading at your normal pace. There is nothing to remember and no score for reading; Sakuna only counts blinks while it can " +
      "see your face. When the minute is up, you will see your blinks a minute and what they mean."
  }
}
