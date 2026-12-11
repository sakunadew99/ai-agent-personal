package expo.modules.sakunashield

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import org.json.JSONArray
import org.json.JSONObject
import java.util.Random
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.sin

/**
 * Meditation timer settings sent from JS. seconds 0 = open-ended (count up until you stop). Times are seconds after
 * the warm-up ends: `every` repeats a soft bell, `cues` are one-off soft bells (body-scan steps). `pace` is an audio
 * breath guide [in, hold, out, hold] in seconds, so a pacer works with eyes closed and the screen off.
 */
class MeditationPlan(
  val id: String, val warmup: Int, val seconds: Int, val every: Int, val cues: IntArray, val bell: String, val noise: String,
  val noiseLevel: Float, val silent: Boolean, val haptic: Boolean, val pace: IntArray, val title: String,
) {
  companion object {
    val BELLS = setOf("bowl", "bell", "wood")

    fun parse(json: String): MeditationPlan? = try {
      val o = JSONObject(json)
      val cuesA = o.optJSONArray("cues") ?: JSONArray()
      val paceA = o.optJSONArray("pace") ?: JSONArray()
      val pace = if (paceA.length() == 4) IntArray(4) { paceA.optInt(it, 0).coerceIn(0, 20) } else IntArray(0)
      val silent = o.optBoolean("silent", false)
      MeditationPlan(
        id = o.optString("id", "").take(40),
        warmup = o.optInt("warmup", 10).coerceIn(0, 120),
        seconds = o.optInt("seconds", 600).coerceIn(0, 6 * 3600),
        every = o.optInt("every", 0).coerceIn(0, 3600).let { if (it in 1..29) 30 else it },
        cues = (0 until minOf(cuesA.length(), 60)).map { cuesA.optInt(it, 0) }.filter { it > 0 }.sorted().toIntArray(),
        bell = o.optString("bell", "bowl").let { if (it in BELLS) it else "bowl" },
        noise = if (silent) "" else o.optString("noise", "").let { if (it in SoundService.NOISES) it else "" },
        noiseLevel = o.optDouble("noiseLevel", 0.35).toFloat().coerceIn(0f, 1f),
        silent = silent,
        haptic = o.optBoolean("haptic", true),
        pace = if (pace.size == 4 && pace[0] > 0 && pace[2] > 0 && !silent) pace else IntArray(0),
        title = o.optString("title", "Meditation").ifBlank { "Meditation" }.take(40),
      )
    } catch (_: Exception) { null }
  }
}

/** One strike of a bell: a few decaying partials (sine waves). Bowls beat slowly, like a real singing bowl. */
class Strike(freqs: DoubleArray, amps: DoubleArray, decays: DoubleArray, rate: Int, gain: Double) {
  private val inc = DoubleArray(freqs.size) { 2 * PI * freqs[it] / rate }
  private val mul = DoubleArray(freqs.size) { exp(-1.0 / (decays[it] * rate)) }
  private val env = DoubleArray(freqs.size) { amps[it] * gain }
  private val ph = DoubleArray(freqs.size)
  private val attackN = (0.004 * rate).toInt().coerceAtLeast(1)
  private var t = 0

  fun next(): Double {
    var s = 0.0
    for (i in inc.indices) {
      s += env[i] * sin(ph[i])
      ph[i] += inc[i]; if (ph[i] > 2 * PI) ph[i] -= 2 * PI
      env[i] *= mul[i]
    }
    val a = if (t < attackN) t.toDouble() / attackN else 1.0
    t++
    return s * a
  }

  fun alive(): Boolean = env.any { it > 0.0002 }

  companion object {
    fun of(kind: String, rate: Int, gain: Double): Strike = when (kind) {
      "bell" -> Strike(doubleArrayOf(330.0, 660.0, 792.0, 990.0, 1320.0, 1650.0, 1980.0), doubleArrayOf(0.22, 0.42, 0.22, 0.18, 0.15, 0.07, 0.04),
                       doubleArrayOf(6.0, 4.5, 3.0, 2.5, 2.0, 1.2, 0.8), rate, gain)
      "wood" -> Strike(doubleArrayOf(880.0, 1420.0, 2290.0), doubleArrayOf(0.6, 0.3, 0.15), doubleArrayOf(0.07, 0.05, 0.03), rate, gain)
      else -> Strike(doubleArrayOf(220.0, 220.9, 596.2, 600.6, 1139.6, 1892.0), doubleArrayOf(0.34, 0.26, 0.2, 0.1, 0.08, 0.035),
                     doubleArrayOf(9.0, 8.0, 6.0, 5.0, 3.0, 1.6), rate, gain)
    }

    /** How long the closing bell rings out after its last strike. */
    fun ringOut(kind: String): Double = when (kind) { "wood" -> 1.5; "bell" -> 7.0; else -> 10.0 }
  }
}

/** Background noise for a sit (same recipes as the sleep sounds). */
class NoiseGen(private val kind: String, rate: Int) {
  private val rnd = Random()
  private var b0 = 0.0; private var b1 = 0.0; private var b2 = 0.0; private var b3 = 0.0; private var b4 = 0.0; private var b5 = 0.0; private var b6 = 0.0
  private var brown = 0.0
  private var phase = 0.0
  private val step = 2 * PI / (rate * 9.0)

  fun next(): Double {
    val white = rnd.nextDouble() * 2 - 1
    return when (kind) {
      "white" -> white * 0.35
      "pink" -> {
        b0 = 0.99886 * b0 + white * 0.0555179; b1 = 0.99332 * b1 + white * 0.0750759; b2 = 0.96900 * b2 + white * 0.1538520
        b3 = 0.86650 * b3 + white * 0.3104856; b4 = 0.55000 * b4 + white * 0.5329522; b5 = -0.7616 * b5 - white * 0.0168980
        val p = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11
        b6 = white * 0.115926
        p
      }
      else -> {
        brown = (brown + 0.02 * white) / 1.02
        val v = brown * 3.5
        if (kind == "ocean") { phase += step; if (phase > 2 * PI) phase -= 2 * PI; v * (0.3 + 0.7 * (0.5 + 0.5 * sin(phase))) } else v
      }
    }
  }
}

/**
 * The sound of one sit, generated sample by sample. Time is counted in samples actually written to the speaker, so
 * when playback pauses (a phone call) the session pauses too. Events ("start", "interval", "cue", "end") are reported
 * with a number of haptic pulses; fill() returns false once the closing bell has rung out.
 */
class MeditationSound(val plan: MeditationPlan, private val rate: Int, private val onEvent: (String, Int) -> Unit) {
  @Volatile var written = 0L
    private set
  private val warmN = plan.warmup.toLong() * rate
  private val endN = if (plan.seconds > 0) warmN + plan.seconds.toLong() * rate else Long.MAX_VALUE
  private val doneN = if (plan.seconds > 0) endN + ((5.0 + Strike.ringOut(plan.bell)) * rate).toLong() else Long.MAX_VALUE
  private val strikes = ArrayList<Strike>()
  private val noise = if (plan.noise.isNotEmpty()) NoiseGen(plan.noise, rate) else null
  private val everyN = plan.every.toLong() * rate
  private var nextInterval = if (everyN > 0) warmN + everyN else Long.MAX_VALUE
  private var cueIdx = 0
  private var started = false
  private var endStrikes = 0           // closing bell: three strikes 2.5 s apart
  private var paceNow = 0.0
  private val paceIn = plan.pace.getOrElse(0) { 0 }.toLong() * rate
  private val paceHold1 = plan.pace.getOrElse(1) { 0 }.toLong() * rate
  private val paceOut = plan.pace.getOrElse(2) { 0 }.toLong() * rate
  private val paceCycle = paceIn + paceHold1 + paceOut + plan.pace.getOrElse(3) { 0 }.toLong() * rate

  /** Seconds of practice so far (after the warm-up), never past the planned length. */
  fun practiceSeconds(): Int {
    val s = ((written - warmN).coerceAtLeast(0) / rate).toInt()
    return if (plan.seconds > 0) minOf(s, plan.seconds) else s
  }

  fun warmupLeft(): Int = ((warmN - written).coerceAtLeast(0) / rate).toInt()

  fun phase(): String = when {
    written < warmN -> "warmup"
    written < endN -> "practice"
    written < doneN -> "closing"
    else -> "done"
  }

  private fun strike(gain: Double) { if (!plan.silent) strikes.add(Strike.of(plan.bell, rate, gain)) }

  private fun events(n: Long) {
    if (!started && n >= warmN) { started = true; strike(0.9); onEvent("start", 1) }
    if (n >= endN) {
      val due = ((n - endN) / (rate * 2.5)).toInt()
      if (endStrikes == 0) onEvent("end", 3)
      while (endStrikes <= due && endStrikes < 3) { strike(0.9); endStrikes++ }
      return
    }
    while (cueIdx < plan.cues.size && n >= warmN + plan.cues[cueIdx].toLong() * rate) {
      cueIdx++
      strike(0.55); onEvent("cue", 1)
      if (nextInterval - n in 0 until rate * 5L) nextInterval += everyN     // no double bell when a cue meets an interval
    }
    if (n >= nextInterval) {
      if (endN - n > rate * 5L) { strike(0.6); onEvent("interval", 2) }
      nextInterval += everyN
    }
  }

  /** The audio breath guide: a soft tone that rises while you breathe in and falls while you breathe out. */
  private fun pace(n: Long): Double {
    if (paceCycle <= 0 || n < warmN || n >= endN) return 0.0
    val pos = (n - warmN) % paceCycle
    val (x, up) = when {
      pos < paceIn -> pos.toDouble() / paceIn to true
      pos < paceIn + paceHold1 -> return 0.0
      pos < paceIn + paceHold1 + paceOut -> (pos - paceIn - paceHold1).toDouble() / paceOut to false
      else -> return 0.0
    }
    val f = if (up) 180.0 + 90.0 * x else 270.0 - 90.0 * x
    paceNow += 2 * PI * f / rate; if (paceNow > 2 * PI) paceNow -= 2 * PI
    val env = 0.5 - 0.5 * cos(2 * PI * x)
    return env * 0.13 * (sin(paceNow) + 0.3 * sin(2 * paceNow))
  }

  fun fill(buf: ShortArray): Boolean {
    for (i in buf.indices) {
      val n = written
      events(n)
      var s = 0.0
      if (noise != null) s += noise.next() * plan.noiseLevel * 0.6
      if (!plan.silent) s += pace(n)
      if (strikes.isNotEmpty()) {
        var b = 0.0
        for (k in strikes.indices) b += strikes[k].next()
        s += b
        if ((n and 1023L) == 0L) strikes.removeAll { !it.alive() }
      }
      buf[i] = (s.coerceIn(-1.0, 1.0) * 29000).toInt().toShort()
      written = n + 1
    }
    return written < doneN
  }
}

/** Hear a bell before choosing it. Plays once on its own short track; no service, nothing kept. */
object BellPreview {
  @Volatile private var playing = false

  fun play(kind: String, volume: Float) {
    if (playing || kind !in MeditationPlan.BELLS) return
    playing = true
    Thread({
      val rate = 22050
      val n = (rate * (Strike.ringOut(kind) + 0.5)).toInt()
      val buf = ShortArray(n)
      val s = Strike.of(kind, rate, 0.9)
      for (i in 0 until n) buf[i] = (s.next().coerceIn(-1.0, 1.0) * 29000).toInt().toShort()
      var t: AudioTrack? = null
      try {
        t = AudioTrack.Builder()
          .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
          .setAudioFormat(AudioFormat.Builder().setSampleRate(rate).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
          .setBufferSizeInBytes(n * 2)
          .setTransferMode(AudioTrack.MODE_STATIC)
          .build()
        t.write(buf, 0, n)
        t.setVolume(volume.coerceIn(0.05f, 1f))
        t.play()
        Thread.sleep((n * 1000L) / rate + 200)
      } catch (_: Exception) {
      } finally {
        try { t?.stop() } catch (_: Exception) { }
        try { t?.release() } catch (_: Exception) { }
        playing = false
      }
    }, "sakuna-bell").start()
  }
}
