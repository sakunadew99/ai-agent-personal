package expo.modules.sakunashield

import android.content.Context
import android.speech.tts.TextToSpeech
import java.util.Locale

/** Spoken cues for guided routines with Android's own text-to-speech (no extra package, nothing leaves the phone). */
object Speaker : TextToSpeech.OnInitListener {
  private var tts: TextToSpeech? = null
  private var state = 0                      // 0 = starting, 1 = ready, -1 = not available on this phone
  private val pending = ArrayList<Pair<String, String>>()

  @Synchronized
  fun speak(ctx: Context, text: String, lang: String): Boolean {
    val t = text.trim().take(300)
    if (t.isEmpty() || state == -1) return false
    if (tts == null) tts = TextToSpeech(ctx.applicationContext, this)
    if (state == 0) { pending.clear(); pending.add(t to lang); return true }
    say(t, lang)
    return true
  }

  private fun say(text: String, lang: String) {
    val e = tts ?: return
    val want = if (lang == "si") Locale.forLanguageTag("si-LK") else Locale.US
    e.language = if (e.isLanguageAvailable(want) >= TextToSpeech.LANG_AVAILABLE) want else Locale.US
    e.speak(text, TextToSpeech.QUEUE_FLUSH, null, "sakuna-cue")
  }

  @Synchronized
  override fun onInit(status: Int) {
    state = if (status == TextToSpeech.SUCCESS) 1 else -1
    if (state == 1) pending.forEach { say(it.first, it.second) }
    pending.clear()
  }

  @Synchronized
  fun stop() { tts?.stop() }
}
