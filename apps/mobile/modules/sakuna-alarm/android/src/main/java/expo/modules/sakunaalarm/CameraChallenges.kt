package expo.modules.sakunaalarm

import android.Manifest
import android.graphics.Bitmap
import android.os.Handler
import android.os.Looper
import android.util.Size
import android.view.View
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.label.ImageLabeling
import com.google.mlkit.vision.label.defaults.ImageLabelerOptions
import com.google.mlkit.vision.pose.Pose
import com.google.mlkit.vision.pose.PoseDetection
import com.google.mlkit.vision.pose.PoseLandmark
import com.google.mlkit.vision.pose.defaults.PoseDetectorOptions
import java.util.concurrent.Executor
import java.util.concurrent.Executors
import kotlin.math.abs
import kotlin.math.atan2

/**
 * Live camera (never a photo from the gallery) with about 10 analysed frames a second at ~640x480, so ML Kit keeps up
 * on a mid-range phone. Frames are analysed on the phone and thrown away; nothing is saved or uploaded.
 */
class CameraFeed(private val owner: ComponentActivity, private var front: Boolean, private val onFrame: (Bitmap, Int, () -> Unit) -> Unit) {
  val preview: PreviewView = PreviewView(owner).apply {
    scaleType = PreviewView.ScaleType.FILL_CENTER
    implementationMode = PreviewView.ImplementationMode.COMPATIBLE
  }
  private var provider: ProcessCameraProvider? = null
  private val worker = Executors.newSingleThreadExecutor()
  private val main = Executor { r -> Handler(Looper.getMainLooper()).post(r) }
  private var lastAt = 0L
  @Volatile private var busy = false
  @Volatile private var stopped = false

  fun start(onError: (String) -> Unit) {
    val future = ProcessCameraProvider.getInstance(owner)
    future.addListener({
      if (stopped) return@addListener
      try {
        val p = future.get()
        provider = p
        val wanted = if (front) CameraSelector.DEFAULT_FRONT_CAMERA else CameraSelector.DEFAULT_BACK_CAMERA
        val selector = if (p.hasCamera(wanted)) wanted else CameraSelector.DEFAULT_BACK_CAMERA
        val res = ResolutionSelector.Builder()
          .setResolutionStrategy(ResolutionStrategy(Size(640, 480), ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER)).build()
        val pv = Preview.Builder().setResolutionSelector(res).build()
        pv.setSurfaceProvider(preview.surfaceProvider)
        val analysis = ImageAnalysis.Builder().setResolutionSelector(res)
          .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
          .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_RGBA_8888).build()
        analysis.setAnalyzer(worker) { img -> analyze(img) }
        p.unbindAll()
        p.bindToLifecycle(owner, selector, pv, analysis)
      } catch (e: Exception) {
        onError(e.message ?: "The camera couldn't start")
      }
    }, main)
  }

  fun flip(onError: (String) -> Unit) { front = !front; start(onError) }

  private fun analyze(img: ImageProxy) {
    val now = System.currentTimeMillis()
    if (stopped || busy || now - lastAt < 100) { img.close(); return }
    lastAt = now
    busy = true
    val rotation = img.imageInfo.rotationDegrees
    val bmp: Bitmap? = try { img.toBitmap() } catch (_: Exception) { null } finally { img.close() }
    if (bmp == null) { busy = false; return }
    main.execute { if (stopped) busy = false else onFrame(bmp, rotation) { busy = false } }
  }

  fun stop() {
    stopped = true
    try { provider?.unbindAll() } catch (_: Exception) { }
    worker.shutdown()
  }
}

/** Shared layout for camera challenges: title, live preview, status line. */
abstract class CameraChallenge(host: AlarmActivity, private val front: Boolean) : Challenge(host) {
  protected var feed: CameraFeed? = null
  protected lateinit var status: TextView
  protected lateinit var box: LinearLayout

  abstract fun heading(): String
  abstract fun frame(bmp: Bitmap, rotation: Int, release: () -> Unit)
  open fun extra(col: LinearLayout) {}

  override fun view(): View {
    box = Ui.card(host)
    box.addView(Ui.text(host, heading(), 19f, bold = true))
    val f = CameraFeed(host, front) { b, r, release -> frame(b, r, release) }
    feed = f
    box.addView(f.preview, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, Ui.dp(host, 330)))
    status = Ui.text(host, "Starting the camera…", 15f, Ui.MUTED)
    box.addView(status)
    extra(box)
    return box
  }

  override fun start() {
    if (!Ui.hasPermission(host, Manifest.permission.CAMERA)) { host.fallback("Camera permission is off, so do sums instead"); return }
    feed?.start { host.fallback("The camera couldn't start, so do sums instead") }
  }

  override fun stop() { feed?.stop(); feed = null }
}

// ------------------------------------------------------------------------------------------------ QR / barcode

class QrChallenge(host: AlarmActivity, private val slot: String, private val place: String, private val onOk: (() -> Unit)? = null) :
  CameraChallenge(host, front = false) {
  override val title = "Scan your $place code"
  private val expected = AlarmStore.qr(host, slot)
  private val scanner = BarcodeScanning.getClient()
  private var hits = 0
  private var finished = false

  override fun heading() = "📷 Scan the code in your $place"

  override fun start() {
    if (expected.isBlank()) { host.fallback("No $place code set up yet (set it in Sakuna → Smart alarm)"); return }
    super.start()
  }

  override fun frame(bmp: Bitmap, rotation: Int, release: () -> Unit) {
    scanner.process(InputImage.fromBitmap(bmp, rotation))
      .addOnSuccessListener { codes ->
        val values = codes.mapNotNull { it.rawValue }
        when {
          values.contains(expected) -> { hits++; status.text = "✓ Found it"; if (hits >= 2 && !finished) { finished = true; stop(); onOk?.invoke() ?: done() } }
          values.isNotEmpty() -> { hits = 0; status.text = "That's a different code" }
          else -> status.text = "Point the camera at your $place code"
        }
      }
      .addOnCompleteListener { release() }
  }

  override fun stop() { super.stop(); try { scanner.close() } catch (_: Exception) { } }
}

// ------------------------------------------------------------------------------------------------ photo proof (on-device labels)

class PhotoChallenge(host: AlarmActivity, private val onOk: (() -> Unit)? = null) : CameraChallenge(host, front = false) {
  private val wanted = AlarmStore.photoLabels(host).map { it.lowercase() }
  private val name = AlarmStore.prefs(host).getString("photoName", "") ?: ""
  override val title = "Show the camera your ${name.ifBlank { "object" }}"
  private val labeler = ImageLabeling.getClient(ImageLabelerOptions.Builder().setConfidenceThreshold(0.5f).build())
  private val recent = ArrayDeque<Boolean>()
  private var finished = false

  override fun heading() = "📸 Point the camera at your ${name.ifBlank { "object" }}"

  override fun start() {
    if (wanted.isEmpty()) { host.fallback("No photo object set up yet (set it in Sakuna → Smart alarm)"); return }
    super.start()
  }

  override fun frame(bmp: Bitmap, rotation: Int, release: () -> Unit) {
    labeler.process(InputImage.fromBitmap(bmp, rotation))
      .addOnSuccessListener { labels ->
        val seen = labels.filter { it.confidence >= 0.55f }.map { it.text.lowercase() }
        val hit = seen.any { it in wanted }
        recent.addLast(hit); while (recent.size > 8) recent.removeFirst()
        status.text = if (hit) "✓ Recognised… hold still" else "I see: ${seen.take(3).joinToString(", ").ifBlank { "nothing clear" }}"
        if (recent.count { it } >= 4 && !finished) { finished = true; stop(); onOk?.invoke() ?: done() }
      }
      .addOnCompleteListener { release() }
  }

  override fun stop() { super.stop(); try { labeler.close() } catch (_: Exception) { } }
}

// ------------------------------------------------------------------------------------------------ squats / pushups (pose)

class PoseChallenge(host: AlarmActivity, private val kind: String, private val target: Int) : CameraChallenge(host, front = true) {
  override val title = if (kind == "pushups") "Do $target pushups" else "Do $target squats"
  private val detector = PoseDetection.getClient(PoseDetectorOptions.Builder().setDetectorMode(PoseDetectorOptions.STREAM_MODE).build())
  private var reps = 0
  private var downFrames = 0
  private var upFrames = 0
  private var wasDown = false
  private var lastRep = 0L
  private lateinit var count: TextView
  private lateinit var bar: ProgressBar

  override fun heading() = if (kind == "pushups") "💪 $target pushups (whole body side-on in view)" else "🦵 $target squats (stand back: head to feet in view)"

  override fun extra(col: LinearLayout) {
    count = Ui.text(host, "0 / $target", 36f, Ui.GREEN, bold = true)
    bar = Ui.progress(host, target)
    col.addView(count); col.addView(bar)
    col.addView(Ui.button(host, "🔄 Switch camera", "#26332c", Ui.TEXT) { feed?.flip { host.fallback("The camera couldn't start, so do sums instead") } })
  }

  override fun frame(bmp: Bitmap, rotation: Int, release: () -> Unit) {
    detector.process(InputImage.fromBitmap(bmp, rotation))
      .addOnSuccessListener { pose -> onPose(pose) }
      .addOnCompleteListener { release() }
  }

  private fun lm(p: Pose, type: Int): PoseLandmark? = p.getPoseLandmark(type)?.takeIf { it.inFrameLikelihood > 0.6f }

  private fun angle(a: PoseLandmark, b: PoseLandmark, c: PoseLandmark): Double {
    val ab = atan2((a.position.y - b.position.y).toDouble(), (a.position.x - b.position.x).toDouble())
    val cb = atan2((c.position.y - b.position.y).toDouble(), (c.position.x - b.position.x).toDouble())
    var deg = abs(Math.toDegrees(ab - cb))
    if (deg > 180) deg = 360 - deg
    return deg
  }

  /** Smallest joint angle over the sides that are fully visible, or null if no side is. */
  private fun jointAngle(p: Pose): Double? {
    val sides = if (kind == "pushups") listOf(
      Triple(PoseLandmark.LEFT_SHOULDER, PoseLandmark.LEFT_ELBOW, PoseLandmark.LEFT_WRIST),
      Triple(PoseLandmark.RIGHT_SHOULDER, PoseLandmark.RIGHT_ELBOW, PoseLandmark.RIGHT_WRIST))
    else listOf(
      Triple(PoseLandmark.LEFT_HIP, PoseLandmark.LEFT_KNEE, PoseLandmark.LEFT_ANKLE),
      Triple(PoseLandmark.RIGHT_HIP, PoseLandmark.RIGHT_KNEE, PoseLandmark.RIGHT_ANKLE))
    val angles = sides.mapNotNull { (a, b, c) ->
      val la = lm(p, a); val lb = lm(p, b); val lc = lm(p, c)
      if (la != null && lb != null && lc != null) angle(la, lb, lc) else null
    }
    if (angles.isEmpty()) return null
    if (kind == "pushups") {                                   // body roughly horizontal: not just bending the arms while standing
      val sh = lm(p, PoseLandmark.LEFT_SHOULDER) ?: lm(p, PoseLandmark.RIGHT_SHOULDER)
      val hip = lm(p, PoseLandmark.LEFT_HIP) ?: lm(p, PoseLandmark.RIGHT_HIP)
      if (sh != null && hip != null && abs(sh.position.y - hip.position.y) > abs(sh.position.x - hip.position.x)) return -1.0
    }
    return angles.minOrNull()
  }

  private fun onPose(p: Pose) {
    val a = jointAngle(p)
    if (a == null) { status.text = if (kind == "pushups") "Show your shoulders, elbows and hands" else "Step back: show your hips, knees and feet"; downFrames = 0; upFrames = 0; return }
    if (a < 0) { status.text = "Get into a pushup position (body flat)"; return }
    val downAt = if (kind == "pushups") 95.0 else 100.0
    val upAt = if (kind == "pushups") 150.0 else 155.0
    when {
      a < downAt -> { downFrames++; upFrames = 0; if (downFrames >= 2) wasDown = true; status.text = "⬇ Down… now up" }
      a > upAt -> {
        upFrames++; downFrames = 0
        val now = System.currentTimeMillis()
        if (wasDown && upFrames >= 2 && now - lastRep > 700) {
          reps++; wasDown = false; lastRep = now
          count.text = "${minOf(reps, target)} / $target"; bar.progress = minOf(reps, target)
          host.interacted()
          if (reps >= target) { stop(); done(); return }
        }
        status.text = "⬆ Up… now down"
      }
    }
  }

  override fun stop() { super.stop(); try { detector.close() } catch (_: Exception) { } }
}
