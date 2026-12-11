package expo.modules.sakunaalarm

import kotlin.math.abs
import kotlin.math.sqrt

/**
 * The arithmetic behind the eye and body checks, kept apart from the camera so it can be tested with made-up signals.
 * No model here: ML Kit gives the eye-open probabilities and eye positions; this turns them into blinks, distance and
 * nods, and turns fingertip brightness into a pulse.
 */
object BlinkCounter {
  const val MAX_BLINK_MS = 600L       // longer closures are "eyes closed", not blinks

  class State {
    var openLevel = 0.85               // your usual "eyes open" probability (some people / glasses sit lower)
    var closed = false
    var closedAt = 0L
    var blinks = 0
    var longClosures = 0
    var faceMs = 0L
    var lastFaceAt = 0L
    var frames = 0
  }

  /** One analysed frame. p = average eye-open probability, or null when no face (or no eyes) was found. */
  fun frame(s: State, p: Float?, now: Long) {
    s.frames++
    if (p == null) { s.lastFaceAt = 0L; return }
    if (s.lastFaceAt > 0L && now - s.lastFaceAt < 500L) s.faceMs += now - s.lastFaceAt
    s.lastFaceAt = now
    if (p > 0.5f) s.openLevel = s.openLevel * 0.95 + p * 0.05
    val closeAt = minOf(0.35, s.openLevel * 0.45)
    val openAt = minOf(0.6, s.openLevel * 0.75)
    if (!s.closed && p < closeAt) { s.closed = true; s.closedAt = now }
    else if (s.closed && p > openAt) {
      s.closed = false
      if (now - s.closedAt <= MAX_BLINK_MS) s.blinks++ else s.longClosures++
    }
  }

  fun perMinute(s: State): Double = if (s.faceMs > 0) s.blinks * 60_000.0 / s.faceMs else 0.0
}

object Distance {
  const val EYE_GAP_CM = 6.3            // average adult gap between the eye centres; calibration replaces it

  /**
   * Screen-to-eye distance in cm. gapPx = pixels between the eye centres (already corrected for head turn), width =
   * upright image width. Calibrated: k = 40 cm × gap ÷ width measured at 40 cm. Otherwise the camera's focal length in
   * pixels (focalPx) and the average eye gap.
   */
  fun cm(gapPx: Double, width: Int, k: Double, focalPx: Double): Double =
    if (gapPx <= 0.0) 0.0 else if (k > 0.0) k * width / gapPx else focalPx * EYE_GAP_CM / gapPx

  fun median(v: List<Double>): Double {
    if (v.isEmpty()) return 0.0
    val s = v.sorted()
    return if (s.size % 2 == 1) s[s.size / 2] else (s[s.size / 2 - 1] + s[s.size / 2]) / 2
  }
}

/** Nodding off during a sit: the head drops well below where it settled and stays there, or the face drops out of view. */
object NodWatch {
  class State {
    val pitches = ArrayList<Float>()
    var base = Float.NaN
    var downSince = 0L
    var lowAt = 0L
    var lostSince = 0L
    var nodding = false
    var nods = 0
    var lastNodAt = 0L
  }

  /** pitch = ML Kit head angle X (looking down is negative), or null when no face. Returns true when a new nod starts. */
  fun frame(s: State, pitch: Float?, now: Long): Boolean {
    if (pitch == null) {
      if (s.lostSince == 0L) s.lostSince = now
      // The face dropped out of view right after the head was going down: that's a nod too.
      return if (!s.nodding && s.lowAt > 0L && s.lostSince - s.lowAt < 3_000L && now - s.lostSince >= 4_000L) start(s, now) else false
    }
    s.lostSince = 0L
    if (s.base.isNaN()) {
      s.pitches.add(pitch)
      if (s.pitches.size >= 40) s.base = s.pitches.sorted()[s.pitches.size / 2]
      return false
    }
    val drop = s.base - pitch
    if (drop > 8f) s.lowAt = now
    if (s.nodding) {
      if (drop < 8f) { s.nodding = false; s.downSince = 0L }
      return false
    }
    if (drop > 18f) {
      if (s.downSince == 0L) s.downSince = now
      if (now - s.downSince >= 2_000L) return start(s, now)
    } else s.downSince = 0L
    return false
  }

  private fun start(s: State, now: Long): Boolean {
    if (now - s.lastNodAt < 10_000L) return false
    s.nodding = true; s.nods++; s.lastNodAt = now; s.downSince = 0L
    return true
  }
}

/** Fingertip pulse (photoplethysmography): the red brightness dips a little with every heartbeat. */
object Pulse {
  class Estimate(val bpm: Int, val quality: String, val rmssd: Int?, val beats: Int)

  private fun windowMean(t: LongArray, x: DoubleArray, half: Long): DoubleArray {
    val out = DoubleArray(x.size)
    var lo = 0; var hi = 0; var sum = 0.0
    for (i in x.indices) {
      while (hi < x.size && t[hi] <= t[i] + half) { sum += x[hi]; hi++ }
      while (t[lo] < t[i] - half) { sum -= x[lo]; lo++ }
      out[i] = sum / (hi - lo)
    }
    return out
  }

  /** t = frame times (ms, rising), red = mean red value per frame. Needs about 8 s or more. */
  fun estimate(t: LongArray, red: DoubleArray): Estimate? {
    if (t.size < 60 || t.last() - t.first() < 7_000L) return null
    val trend = windowMean(t, red, 750L)
    val ac = DoubleArray(red.size) { trend[it] - red[it] }          // flipped: more blood = darker = a peak here
    val smooth = windowMean(t, ac, 60L)
    var sd = 0.0
    for (v in smooth) sd += v * v
    sd = sqrt(sd / smooth.size)
    if (sd <= 0.0) return null
    val peaks = ArrayList<Long>()
    for (i in smooth.indices) {
      if (smooth[i] <= 0.3 * sd) continue
      var j = i - 1; var top = true
      while (j >= 0 && t[i] - t[j] <= 250L) { if (smooth[j] > smooth[i]) { top = false; break }; j-- }
      if (!top) continue
      j = i + 1
      while (j < smooth.size && t[j] - t[i] <= 250L) { if (smooth[j] >= smooth[i]) { top = false; break }; j++ }
      if (top && (peaks.isEmpty() || t[i] - peaks.last() >= 330L)) peaks.add(t[i])
    }
    val ibis = (1 until peaks.size).map { (peaks[it] - peaks[it - 1]).toDouble() }.filter { it in 330.0..1500.0 }
    if (ibis.size < 5) return null
    val med = Distance.median(ibis)
    val clean = ibis.filter { abs(it - med) < 0.3 * med }
    if (clean.size < 5) return null
    val mean = clean.average()
    val cv = sqrt(clean.sumOf { (it - mean) * (it - mean) } / clean.size) / mean
    // Steady beats that agree with each other; noise makes uneven gaps and throws many of them out.
    val kept = clean.size.toDouble() / ibis.size
    val quality = when { cv < 0.12 && kept >= 0.8 -> "good"; cv < 0.16 && kept >= 0.7 -> "fair"; else -> "poor" }
    val diffs = (1 until clean.size).map { clean[it] - clean[it - 1] }
    val rmssd = if (quality == "good" && diffs.size >= 8) sqrt(diffs.sumOf { it * it } / diffs.size).toInt().coerceIn(1, 300) else null
    return Estimate((60_000.0 / Distance.median(clean)).toInt(), quality, rmssd, peaks.size)
  }
}
