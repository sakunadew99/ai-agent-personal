package expo.modules.sakunaalarm

import android.Manifest
import android.graphics.Bitmap
import android.graphics.Color
import android.os.Bundle
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.label.ImageLabel
import com.google.mlkit.vision.label.ImageLabeling
import com.google.mlkit.vision.label.defaults.ImageLabelerOptions

/**
 * Setting up the camera challenges: scan your bathroom code (any QR code or the barcode on your soap/toothpaste) and an
 * optional second code, or show the camera the object for photo proof. Only the code text / object labels are kept.
 * Morning proof: your toothpaste and soap codes, your towel (a colour fingerprint: 39 numbers) and your shower's sound
 * (16 numbers + a loudness). Never a picture or a recording.
 */
class AlarmSetupActivity : ComponentActivity() {
  private var feed: CameraFeed? = null
  private lateinit var status: TextView
  private val scanner by lazy { BarcodeScanning.getClient() }
  private val labeler by lazy { ImageLabeling.getClient(ImageLabelerOptions.Builder().setConfidenceThreshold(0.5f).build()) }
  private var lastCode = ""
  private var labels: List<ImageLabel> = emptyList()
  private var saved = false
  private var towelHist: FloatArray? = null
  private var meter: WaterMeter? = null
  private var recording = false
  private val shapes = mutableListOf<FloatArray>()
  private val levels = mutableListOf<Float>()

  private val askMic = registerForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
    if (ok) startMeter() else fail("Microphone permission is needed for the sound check.")
  }

  private val askCamera = registerForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
    if (ok) feed?.start { fail(it) } else fail("Camera permission is needed to set this up.")
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val kind = intent.getStringExtra("kind") ?: "qr1"
    val root = FrameLayout(this).apply { setBackgroundColor(Color.parseColor(Ui.BG)) }
    val col = Ui.column(this, 12).apply { setPadding(Ui.dp(this@AlarmSetupActivity, 18), Ui.dp(this@AlarmSetupActivity, 36), Ui.dp(this@AlarmSetupActivity, 18), Ui.dp(this@AlarmSetupActivity, 24)) }
    val (title, hint) = when (kind) {
      "qr2" -> "Second code" to "Scan a different code, e.g. on your towel rack or wardrobe. Bath mode needs it after the bath."
      "photo" -> "Photo proof object" to "Point at the thing you must show each morning (your sink, kettle, toothbrush…), then tap Use this."
      "paste" -> "Toothpaste code" to "Scan the barcode on your toothpaste box or tube. The morning proof starts brushing with it."
      "soap" -> "Soap / kit tag" to "Scan the barcode on your soap box, or a QR tag on your toiletry basket. It starts the bath check."
      "towel" -> "Your towel" to "Hold your towel up so it fills the middle of the view (good light), then tap Use this towel."
      "water" -> "Your shower's sound" to "Turn on the shower or tap (or pour from your bucket), hold the phone near it, outside the water, and tap Record."
      else -> "Bathroom code" to "Stick a QR code in your bathroom, or use the barcode on your soap or toothpaste. Hold it in view."
    }
    col.addView(Ui.text(this, title, 24f, bold = true))
    col.addView(Ui.text(this, hint, 15f, Ui.MUTED))
    if (kind == "water") {
      status = Ui.text(this, "Starting the microphone…", 15f, Ui.MUTED)
      col.addView(status)
      col.addView(Ui.button(this, "🎙 Record 8 seconds") { record() })
      col.addView(Ui.text(this, "Only 16 numbers describing the sound are saved, never a recording.", 13f, Ui.MUTED))
      col.addView(Ui.button(this, "Cancel", "#26332c", Ui.TEXT) { finish() })
      root.addView(col)
      setContentView(root)
      if (Ui.hasPermission(this, Manifest.permission.RECORD_AUDIO)) startMeter() else askMic.launch(Manifest.permission.RECORD_AUDIO)
      return
    }
    val f = CameraFeed(this, front = false) { b, r, release ->
      when (kind) { "photo" -> label(b, r, release); "towel" -> towel(b, r, release); else -> scan(kind, b, r, release) }
    }
    feed = f
    col.addView(f.preview, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, Ui.dp(this, 380)))
    status = Ui.text(this, "Starting the camera…", 15f, Ui.MUTED)
    col.addView(status)
    if (kind == "photo") col.addView(Ui.button(this, "✓ Use this object") { usePhoto() })
    if (kind == "towel") col.addView(Ui.button(this, "✓ Use this towel") { useTowel() })
    col.addView(Ui.button(this, "Cancel", "#26332c", Ui.TEXT) { finish() })
    root.addView(col)
    setContentView(root)
    if (Ui.hasPermission(this, Manifest.permission.CAMERA)) f.start { fail(it) } else askCamera.launch(Manifest.permission.CAMERA)
  }

  private fun scan(slot: String, bmp: Bitmap, rotation: Int, release: () -> Unit) {
    scanner.process(InputImage.fromBitmap(bmp, rotation))
      .addOnSuccessListener { codes ->
        val v = codes.firstNotNullOfOrNull { it.rawValue }
        if (v == null) { status.text = "Looking for a code…"; return@addOnSuccessListener }
        if (slot == "qr2" && v == AlarmStore.qr(this, "qr1")) { status.text = "That's your bathroom code. Use a different one."; return@addOnSuccessListener }
        if (v == lastCode && !saved) {
          saved = true
          AlarmStore.saveQr(this, slot, v)
          Toast.makeText(this, "✓ Code saved", Toast.LENGTH_SHORT).show()
          finish()
        }
        lastCode = v
        status.text = "Found a code… hold still"
      }
      .addOnCompleteListener { release() }
  }

  private fun label(bmp: Bitmap, rotation: Int, release: () -> Unit) {
    labeler.process(InputImage.fromBitmap(bmp, rotation))
      .addOnSuccessListener { found ->
        labels = found.sortedByDescending { it.confidence }
        status.text = if (labels.isEmpty()) "Point at the object…" else "I see: " + labels.take(3).joinToString(", ") { "${it.text} ${(it.confidence * 100).toInt()}%" }
      }
      .addOnCompleteListener { release() }
  }

  private fun usePhoto() {
    val good = labels.filter { it.confidence >= 0.6f }.take(3).ifEmpty { labels.take(2) }
    if (good.isEmpty()) { status.text = "Nothing recognised yet. Move closer or add light."; return }
    AlarmStore.savePhoto(this, good.map { it.text }, good.first().text)
    Toast.makeText(this, "✓ Saved: ${good.joinToString(", ") { it.text }}", Toast.LENGTH_SHORT).show()
    finish()
  }

  private fun towel(bmp: Bitmap, rotation: Int, release: () -> Unit) {
    try {
      val up = Pix.upright(bmp, rotation)
      Pix.clip(up, up.width * 0.2f, up.height * 0.2f, up.width * 0.8f, up.height * 0.8f)?.let { towelHist = Pix.towelHist(up, it) }
      status.text = "Fill the middle of the view with your towel, then tap Use this towel"
    } catch (_: Exception) { } finally { release() }
  }

  private fun useTowel() {
    val h = towelHist ?: run { status.text = "Point the camera at your towel first."; return }
    AlarmStore.saveTowelPrint(this, h)
    Toast.makeText(this, "✓ Towel saved", Toast.LENGTH_SHORT).show()
    finish()
  }

  private fun startMeter() {
    val m = WaterMeter(this) { _, _ -> }
    m.onFrame = { f -> onSound(f) }
    if (!m.start()) { fail("The microphone couldn't start."); return }
    meter = m
    status.text = "Listening…"
  }

  private fun record() {
    if (meter == null) { fail("The microphone isn't on."); return }
    shapes.clear(); levels.clear(); recording = true
    status.text = "Recording… keep the water running"
  }

  private fun onSound(f: WaterFeatures) {
    if (!recording) {
      val yes = WaterMeter.isWater(f, null, 0f)
      status.text = "${if (yes) "💧 Sounds like water" else "… not water yet"}\n${f.db.toInt()} dB · noise ${"%.2f".format(f.flat)} · bright ${"%.2f".format(f.bright)}"
      return
    }
    shapes += f.shape; levels += f.db
    status.text = "Recording… ${shapes.size * 64 / 1000} / 8 s"
    if (shapes.size < 125) return
    recording = false
    val level = levels.sorted()[levels.size / 2]
    if (level < -60f) { status.text = "Too quiet: move closer to the water and record again."; return }
    val avg = FloatArray(16) { i -> shapes.sumOf { it[i].toDouble() }.toFloat() / shapes.size }
    val norm = kotlin.math.sqrt(avg.sumOf { (it * it).toDouble() }).toFloat().coerceAtLeast(1e-6f)
    AlarmStore.saveWaterPrint(this, FloatArray(16) { avg[it] / norm }, level)
    meter?.stop(); meter = null
    Toast.makeText(this, "✓ Shower sound saved", Toast.LENGTH_SHORT).show()
    finish()
  }

  private fun fail(why: String) { status.text = why }

  override fun onDestroy() {
    feed?.stop()
    meter?.stop()
    try { scanner.close() } catch (_: Exception) { }
    try { labeler.close() } catch (_: Exception) { }
    super.onDestroy()
  }
}
