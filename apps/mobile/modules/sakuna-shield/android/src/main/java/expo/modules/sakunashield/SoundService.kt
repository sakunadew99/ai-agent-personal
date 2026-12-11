package expo.modules.sakunashield

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.media.MediaPlayer
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import org.json.JSONObject
import java.util.Calendar
import java.util.Random
import kotlin.math.PI
import kotlin.math.sin

/**
 * Focus & sleep sounds and downloaded podcasts, played by a media foreground service so they keep going with the screen
 * off and Sakuna closed.
 *  - Noise (white, pink, brown, ocean waves) is generated on the phone: nothing is streamed, it works offline.
 *  - Podcasts play from files the user downloaded (see Downloads); the place is remembered for next time.
 *  - The sleep timer fades out over the last minute and then stops by itself. Calls and alarms pause it.
 *  - The meditation timer (see Meditation.kt) rings its bells from here too, so they ring with the screen off. Its
 *    result (time practised, finished or stopped) is kept for the app to save, then cleared.
 */
class SoundService : Service() {
  companion object {
    private const val CHANNEL = "sakuna_sounds"
    private const val NOTE_ID = 7301
    private const val PREFS = "sakuna_sounds"
    val NOISES = linkedMapOf("white" to "White noise", "pink" to "Pink noise", "brown" to "Brown noise", "ocean" to "Ocean waves")

    @Volatile private var kind = ""          // a noise, "file", or "" when nothing plays
    @Volatile private var fileId = ""
    @Volatile private var title = ""
    @Volatile private var endsAt = 0L        // 0 = no timer
    @Volatile private var paused = false
    @Volatile private var volume = 0.6f
    @Volatile private var running: SoundService? = null

    private fun intent(ctx: Context, action: String) = Intent(ctx, SoundService::class.java).setAction(action)

    private fun send(ctx: Context, i: Intent, foreground: Boolean): String = try {
      if (foreground && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ctx.startForegroundService(i) else ctx.startService(i)
      ""
    } catch (e: Exception) { e.message ?: "Couldn't start the player" }

    /** Returns "" when started, or a short reason. minutes 0 = no timer. */
    fun playNoise(ctx: Context, noise: String, minutes: Int, vol: Double): String {
      if (noise !in NOISES) return "Unknown sound"
      return send(ctx, intent(ctx, "noise").putExtra("kind", noise).putExtra("minutes", minutes.coerceIn(0, 720))
        .putExtra("volume", vol.toFloat().coerceIn(0.05f, 1f)), true)
    }

    fun playFile(ctx: Context, id: String, minutes: Int): String {
      if (Downloads.file(ctx, id) == null) return "That episode isn't downloaded"
      return send(ctx, intent(ctx, "file").putExtra("id", id).putExtra("minutes", minutes.coerceIn(0, 720)), true)
    }

    /** Starts a meditation sit (JSON settings, see MeditationPlan). "" when started, or a short reason. */
    fun meditate(ctx: Context, json: String): String {
      if (MeditationPlan.parse(json) == null) return "The meditation settings didn't make sense"
      return send(ctx, intent(ctx, "meditate").putExtra("plan", json), true)
    }

    /** The last sit that ended (JSON), or "" if none is waiting to be saved. */
    fun meditationResult(ctx: Context): String = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("med_result", "") ?: ""
    fun clearMeditationResult(ctx: Context) { ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove("med_result").apply() }

    fun togglePause(ctx: Context): String = if (running != null) send(ctx, intent(ctx, "pause"), false) else ""
    fun stop(ctx: Context): String = if (running != null) send(ctx, intent(ctx, "stop"), false) else ""
    fun seek(ctx: Context, deltaMs: Int): String = if (running != null) send(ctx, intent(ctx, "seek").putExtra("delta", deltaMs), false) else ""
    fun setTimer(ctx: Context, minutes: Int): String =
      if (running != null) send(ctx, intent(ctx, "timer").putExtra("minutes", minutes.coerceIn(0, 720)), false) else ""

    fun status(): String {
      val o = JSONObject().put("playing", running != null && kind.isNotEmpty()).put("paused", paused).put("kind", kind)
        .put("id", fileId).put("title", title).put("ends_at", endsAt).put("volume", volume.toDouble())
      running?.let { s -> if (s.prepared) s.player?.let { p -> try { o.put("position", p.currentPosition).put("duration", p.duration) } catch (_: Exception) { } } }
      running?.med?.let { m ->
        o.put("meditation", JSONObject().put("id", m.plan.id).put("phase", m.phase()).put("elapsed", m.practiceSeconds())
          .put("seconds", m.plan.seconds).put("warmup_left", m.warmupLeft()).put("started_at", running?.medStartWall ?: 0L))
      }
      return o.toString()
    }

    fun position(ctx: Context, id: String): Int = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getInt("pos_$id", 0)
    fun clearPosition(ctx: Context, id: String) { ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove("pos_$id").apply() }
    private fun savePosition(ctx: Context, id: String, ms: Int) { ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putInt("pos_$id", ms).apply() }

    private fun hhmm(at: Long): String {
      val c = Calendar.getInstance().apply { timeInMillis = at }
      return String.format(java.util.Locale.US, "%02d:%02d", c.get(Calendar.HOUR_OF_DAY), c.get(Calendar.MINUTE))
    }
  }

  private val main = Handler(Looper.getMainLooper())
  private var track: AudioTrack? = null
  private var noiseThread: Thread? = null
  @Volatile private var noiseOn = false
  private var player: MediaPlayer? = null
  @Volatile private var prepared = false     // MediaPlayer calls are only safe once it is prepared
  private var focus: AudioFocusRequest? = null
  private var wake: PowerManager.WakeLock? = null
  private var gain = 0f
  private var ticks = 0
  private var pausedAt = 0L
  private var resumeOnGain = false
  @Volatile private var med: MeditationSound? = null
  @Volatile private var medStartWall = 0L
  private val tick = object : Runnable { override fun run() { onTick(); if (running === this@SoundService) main.postDelayed(this, 1000) } }

  private val attrsMusic = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build()
  private val attrsSpeech = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()

  private val focusListener = AudioManager.OnAudioFocusChangeListener { change ->
    main.post {
      when (change) {
        AudioManager.AUDIOFOCUS_LOSS -> finish()                                     // another app started playing
        AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> if (!paused) { setPaused(true); resumeOnGain = true }   // a call or an alarm
        AudioManager.AUDIOFOCUS_GAIN -> if (resumeOnGain) {
          resumeOnGain = false
          if (System.currentTimeMillis() - pausedAt < 10 * 60_000L) setPaused(false)   // not after a long call or the morning alarm
        }
      }
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      "noise", "file" -> {
        foreground(intent.getStringExtra("kind")?.let { NOISES[it] } ?: Downloads.title(this, intent.getStringExtra("id") ?: ""))
        val minutes = intent.getIntExtra("minutes", 0)
        endsAt = if (minutes > 0) System.currentTimeMillis() + minutes * 60_000L else 0L
        val ok = if (intent.action == "noise") startNoise(intent.getStringExtra("kind") ?: "brown", intent.getFloatExtra("volume", 0.6f))
                 else startFile(intent.getStringExtra("id") ?: "")
        if (!ok) finish() else { running = this; main.removeCallbacks(tick); main.post(tick); hold(); updateNote() }
      }
      "meditate" -> {
        val plan = MeditationPlan.parse(intent.getStringExtra("plan") ?: "")
        foreground(plan?.title ?: "Meditation")
        endsAt = 0L
        if (plan == null || !startMeditation(plan)) finish() else { running = this; main.removeCallbacks(tick); main.post(tick); hold(); updateNote() }
      }
      "pause" -> if (running === this) setPaused(!paused)
      "seek" -> if (prepared) player?.let { p -> try { p.seekTo((p.currentPosition + intent.getIntExtra("delta", 0)).coerceIn(0, maxOf(0, p.duration - 1000))) } catch (_: Exception) { } }
      "timer" -> if (running === this) {
        val m = intent.getIntExtra("minutes", 0)
        endsAt = if (m > 0) System.currentTimeMillis() + m * 60_000L else 0L
        hold(); updateNote()
      }
      "stop" -> finish()
      else -> if (running !== this) finish()
    }
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    main.removeCallbacks(tick)
    stopPlayback()
    abandonFocus()
    release()
    if (running === this) { running = null; kind = ""; fileId = ""; title = ""; endsAt = 0L; paused = false }
    super.onDestroy()
  }

  // ------------------------------------------------------------------ noise
  private fun startNoise(noise: String, vol: Float): Boolean {
    stopPlayback()
    if (!requestFocus(attrsMusic)) return false
    kind = noise; fileId = ""; title = NOISES[noise] ?: "Sound"; volume = vol; paused = false
    val rate = 22050
    val minBuf = AudioTrack.getMinBufferSize(rate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)
    val t = try {
      AudioTrack.Builder()
        .setAudioAttributes(attrsMusic)
        .setAudioFormat(AudioFormat.Builder().setSampleRate(rate).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
        .setBufferSizeInBytes(maxOf(minBuf, rate))
        .setTransferMode(AudioTrack.MODE_STREAM)
        .build()
    } catch (_: Exception) { return false }
    track = t
    gain = 0f
    t.setVolume(0f)
    t.play()
    noiseOn = true
    noiseThread = Thread({ generate(t, noise, rate) }, "sakuna-noise").also { it.start() }
    return true
  }

  /** Pink: Paul Kellet's filter. Brown: leaky integrated white noise. Ocean: brown noise swelling every ~9 seconds. */
  private fun generate(t: AudioTrack, noise: String, rate: Int) {
    val buf = ShortArray(rate / 10)
    val rnd = Random()
    var b0 = 0.0; var b1 = 0.0; var b2 = 0.0; var b3 = 0.0; var b4 = 0.0; var b5 = 0.0; var b6 = 0.0
    var brown = 0.0
    var phase = 0.0
    val step = 2 * PI / (rate * 9.0)
    while (noiseOn) {
      for (i in buf.indices) {
        val white = rnd.nextDouble() * 2 - 1
        val s = when (noise) {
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
            if (noise == "ocean") { phase += step; if (phase > 2 * PI) phase -= 2 * PI; v * (0.3 + 0.7 * (0.5 + 0.5 * sin(phase))) } else v
          }
        }
        buf[i] = (s.coerceIn(-1.0, 1.0) * 29000).toInt().toShort()
      }
      val n = try { t.write(buf, 0, buf.size) } catch (_: Exception) { -1 }
      if (n < 0) break
    }
  }

  // ------------------------------------------------------------------ meditation timer
  private fun startMeditation(plan: MeditationPlan): Boolean {
    stopPlayback()
    // Haptic-only sits stay silent, so they don't stop music another app is playing.
    if (!plan.silent && !requestFocus(attrsMusic)) return false
    kind = "meditate"; fileId = ""; title = plan.title; volume = 0.9f; paused = false
    val rate = 22050
    val minBuf = AudioTrack.getMinBufferSize(rate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)
    val t = try {
      AudioTrack.Builder()
        .setAudioAttributes(attrsMusic)
        .setAudioFormat(AudioFormat.Builder().setSampleRate(rate).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
        .setBufferSizeInBytes(maxOf(minBuf, rate / 2))
        .setTransferMode(AudioTrack.MODE_STREAM)
        .build()
    } catch (_: Exception) { return false }
    val m = MeditationSound(plan, rate) { event, pulses -> main.post { onMeditationEvent(event, pulses) } }
    track = t
    med = m
    medStartWall = 0L
    gain = volume                       // no fade-in: a start bell right away must be heard in full
    t.setVolume(volume)
    t.play()
    noiseOn = true
    noiseThread = Thread({
      val buf = ShortArray(rate / 10)
      while (noiseOn) {
        val more = m.fill(buf)
        val n = try { t.write(buf, 0, buf.size) } catch (_: Exception) { -1 }
        if (n < 0) break
        if (!more) { main.post { if (med === m) endMeditation(true) }; break }
      }
    }, "sakuna-meditation").also { it.start() }
    return true
  }

  private fun onMeditationEvent(event: String, pulses: Int) {
    val m = med ?: return
    if (event == "start") medStartWall = System.currentTimeMillis()
    if (m.plan.haptic) buzz(pulses)
    updateNote()
  }

  private fun buzz(pulses: Int) {
    try {
      val v = getSystemService(Vibrator::class.java) ?: return
      if (!v.hasVibrator()) return
      val pattern = LongArray(pulses * 2) { if (it % 2 == 0) (if (it == 0) 0L else 260L) else 180L }
      v.vibrate(VibrationEffect.createWaveform(pattern, -1))
    } catch (_: Exception) { }
  }

  /** Keeps what the sit did for the app to save, then ends playback. Called once per sit. */
  private fun recordMeditation(completed: Boolean) {
    val m = med ?: return
    med = null
    val seconds = m.practiceSeconds()
    if (medStartWall <= 0L || seconds <= 0) return          // stopped during the warm-up: nothing to save
    val open = m.plan.seconds == 0
    val o = JSONObject().put("id", m.plan.id).put("started_at", medStartWall).put("ended_at", System.currentTimeMillis())
      .put("seconds", seconds).put("planned", m.plan.seconds)
      .put("completed", completed || (open && seconds >= 60) || (!open && seconds >= m.plan.seconds))   // stopped while the closing bell rang = done
    getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("med_result", o.toString()).apply()
  }

  private fun endMeditation(completed: Boolean) {
    recordMeditation(completed)
    finish()
  }

  // ------------------------------------------------------------------ downloaded podcast
  private fun startFile(id: String): Boolean {
    val f = Downloads.file(this, id) ?: return false
    stopPlayback()
    if (!requestFocus(attrsSpeech)) return false
    kind = "file"; fileId = id; title = Downloads.title(this, id); paused = false
    val mp = MediaPlayer()
    return try {
      mp.setAudioAttributes(attrsSpeech)
      mp.setDataSource(f.absolutePath)
      mp.setOnPreparedListener { p ->
        val pos = position(this, id)
        if (pos > 5_000 && pos < p.duration - 5_000) p.seekTo(pos)
        prepared = true
        gain = 0f
        p.setVolume(0f, 0f)
        if (!paused) p.start()
      }
      mp.setOnCompletionListener { clearPosition(this, id); finish() }
      mp.setOnErrorListener { _, _, _ -> finish(); true }
      mp.prepareAsync()
      player = mp
      volume = 1f
      true
    } catch (_: Exception) { try { mp.release() } catch (_: Exception) { }; false }
  }

  // ------------------------------------------------------------------ shared
  private fun onTick() {
    val now = System.currentTimeMillis()
    if (endsAt > 0 && now >= endsAt) { finish(); return }
    val target = if (endsAt > 0 && endsAt - now < 60_000) volume * ((endsAt - now) / 60_000f) else volume
    gain = if (gain < target) minOf(target, gain + volume / 3f) else target          // 3-second fade in, 1-minute fade out
    try { track?.setVolume(gain) } catch (_: Exception) { }
    if (prepared) try { player?.setVolume(gain, gain) } catch (_: Exception) { }
    if (++ticks % 10 == 0 && kind == "file" && prepared) player?.let { p -> try { savePosition(this, fileId, p.currentPosition) } catch (_: Exception) { } }
  }

  private fun setPaused(p: Boolean) {
    if (kind.isEmpty()) return
    paused = p
    if (p) pausedAt = System.currentTimeMillis()
    try { if (p) track?.pause() else track?.play() } catch (_: Exception) { }
    if (prepared) try { player?.let { if (p) { it.pause(); savePosition(this, fileId, it.currentPosition) } else it.start() } } catch (_: Exception) { }
    updateNote()
  }

  private fun stopPlayback() {
    recordMeditation(false)          // only does something while a sit is running (stopped, or replaced by another sound)
    noiseOn = false
    track?.let { t -> try { t.pause(); t.flush() } catch (_: Exception) { } }
    noiseThread?.let { try { it.join(400) } catch (_: Exception) { } }
    noiseThread = null
    track?.let { t -> try { t.stop() } catch (_: Exception) { }; try { t.release() } catch (_: Exception) { } }
    track = null
    player?.let { p ->
      try { if (prepared && kind == "file" && fileId.isNotEmpty() && p.currentPosition > 0) savePosition(this, fileId, p.currentPosition) } catch (_: Exception) { }
      try { p.stop() } catch (_: Exception) { }
      try { p.release() } catch (_: Exception) { }
    }
    player = null
    prepared = false
  }

  private fun finish() {
    main.removeCallbacks(tick)
    stopPlayback()
    abandonFocus()
    release()
    if (running === this || running == null) { running = null; kind = ""; fileId = ""; title = ""; endsAt = 0L; paused = false }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) stopForeground(STOP_FOREGROUND_REMOVE) else @Suppress("DEPRECATION") stopForeground(true)
    stopSelf()
  }

  private fun requestFocus(attrs: AudioAttributes): Boolean {
    val am = getSystemService(AudioManager::class.java) ?: return true
    abandonFocus()
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN).setAudioAttributes(attrs)
        .setOnAudioFocusChangeListener(focusListener, main).setWillPauseWhenDucked(false).build()
      focus = req
      am.requestAudioFocus(req) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
    } else {
      @Suppress("DEPRECATION")
      am.requestAudioFocus(focusListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
    }
  }

  private fun abandonFocus() {
    val am = getSystemService(AudioManager::class.java) ?: return
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) focus?.let { am.abandonAudioFocusRequest(it) }
      else @Suppress("DEPRECATION") am.abandonAudioFocus(focusListener)
    } catch (_: Exception) { }
    focus = null
  }

  /** Keeps the CPU awake while sound plays (the noise is generated as it plays), never longer than the timer or 12 hours. */
  private fun hold() {
    release()
    val pm = getSystemService(PowerManager::class.java) ?: return
    val ms = if (endsAt > 0) (endsAt - System.currentTimeMillis() + 60_000L).coerceIn(60_000L, 12 * 3_600_000L) else 12 * 3_600_000L
    wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "sakuna:sounds").apply { setReferenceCounted(false); acquire(ms) }
  }

  private fun release() {
    try { wake?.let { if (it.isHeld) it.release() } } catch (_: Exception) { }
    wake = null
  }

  // ------------------------------------------------------------------ notification
  private fun channel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val nm = getSystemService(NotificationManager::class.java) ?: return
    if (nm.getNotificationChannel(CHANNEL) != null) return
    val ch = NotificationChannel(CHANNEL, "Sounds and podcasts", NotificationManager.IMPORTANCE_LOW)
    ch.setSound(null, null)
    ch.enableVibration(false)
    nm.createNotificationChannel(ch)
  }

  private fun note(name: String): Notification {
    channel()
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    val stop = PendingIntent.getService(this, 7302, intent(this, "stop"), flags)
    val pause = PendingIntent.getService(this, 7303, intent(this, "pause"), flags)
    val open = SakunaWidget.quickIntent(this, "sounds")?.let { PendingIntent.getActivity(this, 7304, it, flags) }
    val m = med
    val text = when {
      paused -> "Paused"
      m != null && m.phase() == "warmup" -> "Settling in · the bell rings to start"
      m != null && m.plan.seconds > 0 -> "Ends at ${hhmm(System.currentTimeMillis() + (m.warmupLeft() + m.plan.seconds - m.practiceSeconds()) * 1000L)} · bells ring with the screen off"
      m != null -> "Open-ended · tap Stop when you're done"
      endsAt > 0 -> "Fades out and stops at ${hhmm(endsAt)}"
      else -> "No timer · tap Stop when you're done"
    }
    val b = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(this, CHANNEL) else @Suppress("DEPRECATION") Notification.Builder(this)
    b.setSmallIcon(if (paused) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play)
      .setContentTitle(if (m != null) "🧘 $name" else "🎧 $name")
      .setContentText(text)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .addAction(Notification.Action.Builder(null as Icon?, if (paused) "Resume" else "Pause", pause).build())
      .addAction(Notification.Action.Builder(null as Icon?, "Stop", stop).build())
    open?.let { b.setContentIntent(it) }
    // A sit shows its own clock: counting down to the end, or up for an open-ended sit.
    if (m != null && !paused && m.phase() == "practice") {
      val now = System.currentTimeMillis()
      if (m.plan.seconds > 0) {
        b.setUsesChronometer(true).setWhen(now + (m.plan.seconds - m.practiceSeconds()) * 1000L)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) b.setChronometerCountDown(true)
      } else b.setUsesChronometer(true).setWhen(now - m.practiceSeconds() * 1000L)
    }
    return b.build()
  }

  private fun foreground(name: String) {
    val n = note(name)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) startForeground(NOTE_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
    else startForeground(NOTE_ID, n)
  }

  private fun updateNote() {
    if (kind.isEmpty()) return
    try { getSystemService(NotificationManager::class.java)?.notify(NOTE_ID, note(title)) } catch (_: Exception) { }
  }
}
