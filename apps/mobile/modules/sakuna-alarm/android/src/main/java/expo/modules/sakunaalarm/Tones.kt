package expo.modules.sakunaalarm

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.media.Ringtone
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import org.json.JSONArray
import org.json.JSONObject

/** A built-in melody (see [Melodies]) playing on a loop from one small in-memory buffer. */
class MelodyTrack(name: String, earphones: Boolean) {
  private val track: AudioTrack

  init {
    val pcm = Melodies.render(name)
    val usage = if (earphones) AudioAttributes.USAGE_MEDIA else AudioAttributes.USAGE_ALARM
    track = AudioTrack.Builder()
      .setAudioAttributes(AudioAttributes.Builder().setUsage(usage).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
      .setAudioFormat(AudioFormat.Builder().setSampleRate(Melodies.RATE).setEncoding(AudioFormat.ENCODING_PCM_16BIT)
        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
      .setTransferMode(AudioTrack.MODE_STATIC)
      .setBufferSizeInBytes(pcm.size * 2)
      .build()
    track.write(pcm, 0, pcm.size)
    track.setLoopPoints(0, pcm.size, -1)
  }

  fun start(volume: Float) { setVolume(volume); track.play() }
  fun pause() { try { track.pause() } catch (_: Exception) { } }
  fun resume() { try { track.play() } catch (_: Exception) { } }
  fun setVolume(v: Float) { try { track.setVolume(v) } catch (_: Exception) { } }
  fun release() {
    try { track.stop() } catch (_: Exception) { }
    try { track.release() } catch (_: Exception) { }
  }
}

/** The phone's own alarm tones (to pick one for an alarm) and a short preview of a tone or a built-in melody. */
object Tones {
  private val handler = Handler(Looper.getMainLooper())
  private var melody: MelodyTrack? = null
  private var ringtone: Ringtone? = null

  fun alarmTonesJson(ctx: Context): String {
    val out = JSONArray()
    try {
      val rm = RingtoneManager(ctx).apply { setType(RingtoneManager.TYPE_ALARM) }
      val c = rm.cursor                                                  // owned by RingtoneManager: not closed here
      while (c.moveToNext() && out.length() < 80) {
        val uri = rm.getRingtoneUri(c.position)?.toString() ?: continue
        out.put(JSONObject().put("name", c.getString(RingtoneManager.TITLE_COLUMN_INDEX) ?: "Tone").put("uri", uri))
      }
    } catch (_: Exception) { }
    return out.toString()
  }

  /** About 6 seconds of the sound, on the alarm stream at a moderate volume. */
  fun preview(ctx: Context, sound: String, uri: String) {
    stop()
    if (sound in Melodies.NAMES) {
      melody = try { MelodyTrack(sound, earphones = false).also { it.start(0.6f) } } catch (_: Exception) { null }
    } else {
      val u: Uri? = if (sound == "tone" && uri.startsWith("content://")) Uri.parse(uri)
        else RingtoneManager.getActualDefaultRingtoneUri(ctx, RingtoneManager.TYPE_ALARM) ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
      ringtone = try {
        RingtoneManager.getRingtone(ctx, u)?.apply {
          audioAttributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) volume = 0.6f
          play()
        }
      } catch (_: Exception) { null }
    }
    handler.postDelayed({ stop() }, 6_000)
  }

  fun stop() {
    handler.removeCallbacksAndMessages(null)
    melody?.release(); melody = null
    try { ringtone?.stop() } catch (_: Exception) { }
    ringtone = null
  }
}
