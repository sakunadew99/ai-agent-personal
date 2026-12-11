package expo.modules.sakunaalarm

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin

/**
 * Built-in melodic alarm tones, made in code (no sound files). In small studies, melodic alarm sounds went with less
 * morning grogginess than harsh beeps. They also ring before the first unlock after a restart, and whenever a picked
 * ringtone file can't be played, so an alarm never rings silently. Pure code (no Android), unit-tested off the phone.
 */
object Melodies {
  val NAMES = listOf("morning", "marimba", "bells", "chime")
  const val RATE = 22050

  private class Note(val at: Double, val semis: Int, val len: Double)
  private class Voice(val partials: DoubleArray, val amps: DoubleArray, val decay: Double)
  private class Tune(val notes: List<Note>, val voice: Voice, val loop: Double)

  private fun tune(name: String): Tune = when (name) {
    // Marimba: a quick pentatonic run and a low landing note
    "marimba" -> Tune(
      listOf(0, 2, 4, 7, 9, 7, 4, 2).mapIndexed { i, s -> Note(i * 0.18, s, 0.6) } + Note(1.62, 0, 0.8),
      Voice(doubleArrayOf(1.0, 4.0, 10.0), doubleArrayOf(1.0, 0.3, 0.06), 0.25), 2.6)
    // Bells: four slow bell strikes (bell-like partials ring longer)
    "bells" -> Tune(
      listOf(7, 12, 16, 12).mapIndexed { i, s -> Note(i * 0.8, s, 1.6) },
      Voice(doubleArrayOf(1.0, 2.0, 2.76, 5.4), doubleArrayOf(1.0, 0.5, 0.35, 0.15), 0.9), 4.2)
    // Chime: a soft two-note ding-dong
    "chime" -> Tune(
      listOf(Note(0.0, 4, 1.2), Note(0.55, 0, 1.3)),
      Voice(doubleArrayOf(1.0, 3.0), doubleArrayOf(1.0, 0.2), 0.5), 2.2)
    // Morning: a rising major arpeggio that settles back down
    else -> Tune(
      listOf(Note(0.0, 0, 1.2), Note(0.3, 4, 1.2), Note(0.6, 7, 1.2), Note(0.9, 12, 1.2), Note(1.5, 7, 0.8), Note(1.8, 4, 1.0)),
      Voice(doubleArrayOf(1.0, 2.0, 3.0), doubleArrayOf(1.0, 0.35, 0.12), 0.6), 3.2)
  }

  /** One loop of the tune as 16-bit mono PCM; the loop ends in silence, so it repeats without a click. */
  fun render(name: String, rate: Int = RATE): ShortArray {
    val t = tune(name)
    val n = (t.loop * rate).toInt()
    val out = DoubleArray(n)
    val nyquist = rate / 2.0
    for (note in t.notes) {
      val f0 = 523.25 * 2.0.pow(note.semis / 12.0)                   // semitones from C5
      val start = (note.at * rate).toInt()
      val len = min((note.len * rate).toInt(), n - start)
      val release = (0.03 * rate).toInt()
      for (i in 0 until len) {
        val s = i.toDouble() / rate
        var env = min(1.0, s / 0.006) * exp(-s / t.voice.decay)
        if (i > len - release) env *= (len - i).toDouble() / release  // fade the tail: no click at the note's end
        var v = 0.0
        for (k in t.voice.partials.indices) {
          val f = f0 * t.voice.partials[k]
          if (f < nyquist * 0.9) v += t.voice.amps[k] * sin(2 * PI * f * s)
        }
        out[start + i] += env * v
      }
    }
    val peak = out.maxOf { abs(it) }.takeIf { it > 0 } ?: 1.0
    return ShortArray(n) { (out[it] / peak * 0.85 * Short.MAX_VALUE).toInt().toShort() }
  }
}
