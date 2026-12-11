package expo.modules.sakunaalarm

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.DateTimeFormatter

/**
 * Plays the alarm (alarm audio stream, so Do Not Disturb's "alarms" setting applies), vibrates, raises the volume when
 * you don't respond, and shows the ringing screen as a full-screen notification. It only stops when the ringing screen
 * reports the challenge done (or "Can't do it", snooze, or the bath pause).
 */
class AlarmService : Service() {
  companion object {
    const val CHANNEL = "sakuna_alarm_ring_v1"
    const val NOTIF_ID = 77001
    const val NOTIF_BATH = 77002
    const val QUIET_CAP = 0.35f                 // bodim mode: the speaker never goes above this
    @Volatile var running = false

    fun start(ctx: Context, alarmId: String, kind: String) {
      val i = Intent(ctx, AlarmService::class.java).setAction("START").putExtra("alarmId", alarmId).putExtra("kind", kind)
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ctx.startForegroundService(i) else ctx.startService(i)
      } catch (_: Exception) {
        // Android refused a background service start (e.g. the inexact fallback alarm): show the ringing screen anyway.
        prepareSession(ctx, alarmId, kind)
        notifyFullScreen(ctx, AlarmStore.get(ctx, alarmId), kind)
      }
    }

    /** Messages from the ringing screen: INTERACT, QUIET, RESUME, SNOOZE, BATH_WAIT, DONE, GIVEUP; PROOF_QUIET (proof started / ended). */
    fun send(ctx: Context, action: String) {
      try { ctx.startService(Intent(ctx, AlarmService::class.java).setAction(action)) } catch (_: Exception) { /* app in background */ }
    }

    fun channel(ctx: Context) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
      val nm = ctx.getSystemService(NotificationManager::class.java) ?: return
      if (nm.getNotificationChannel(CHANNEL) != null) return
      val ch = NotificationChannel(CHANNEL, ctx.getString(R.string.sakuna_alarm_channel_ring), NotificationManager.IMPORTANCE_HIGH)
      ch.setSound(null, null)                       // the service plays the sound itself
      ch.enableVibration(false)
      ch.lockscreenVisibility = Notification.VISIBILITY_PUBLIC
      nm.createNotificationChannel(ch)
    }

    private fun builder(ctx: Context): Notification.Builder =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(ctx, CHANNEL) else @Suppress("DEPRECATION") Notification.Builder(ctx)

    fun ringIntent(ctx: Context, proof: Boolean = false): PendingIntent = PendingIntent.getActivity(ctx, if (proof) 7702 else 7701,
      Intent(ctx, if (proof) ProofActivity::class.java else AlarmActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_USER_ACTION),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

    fun ringNotification(ctx: Context, a: Alarm?, kind: String = "ring"): Notification {
      channel(ctx)
      val time = a?.let { String.format("%02d:%02d", it.hour, it.minute) } ?: ""
      val proof = kind == "proof"
      return builder(ctx)
        .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
        .setContentTitle(if (proof) "🪥🚿 Proof alarm" else "⏰ $time ${a?.label?.takeIf { it.isNotBlank() } ?: "Wake up"}".trim())
        .setContentText(if (proof) "Brush and bathe to stop it: scan your toothpaste or soap to start" else "Open to do your wake-up challenge")
        .setCategory(Notification.CATEGORY_ALARM)
        .setOngoing(true)
        .setVisibility(Notification.VISIBILITY_PUBLIC)
        .setFullScreenIntent(ringIntent(ctx, proof), true)
        .setContentIntent(ringIntent(ctx, proof))
        .build()
    }

    fun notifyFullScreen(ctx: Context, a: Alarm?, kind: String = "ring") {
      try { ctx.getSystemService(NotificationManager::class.java)?.notify(NOTIF_ID, ringNotification(ctx, a, kind)) } catch (_: Exception) { }
    }

    /** Wired, USB or Bluetooth earphones connected (bodim mode rings there first). */
    fun headset(ctx: Context): Boolean {
      val am = ctx.getSystemService(AudioManager::class.java) ?: return false
      val types = setOf(AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
        AudioDeviceInfo.TYPE_USB_HEADSET, AudioDeviceInfo.TYPE_BLE_HEADSET)
      return try { am.getDevices(AudioManager.GET_DEVICES_OUTPUTS).any { it.type in types } } catch (_: Exception) { false }
    }

    /** Create or continue the ringing session (kept on disk, so the ringing screen can rebuild after Android kills things). */
    fun prepareSession(ctx: Context, alarmId: String, kind: String): JSONObject? {
      val a = AlarmStore.get(ctx, alarmId) ?: return null
      val prev = AlarmStore.session(ctx)?.takeIf { it.optString("alarmId") == alarmId }
      val now = System.currentTimeMillis()
      val s = when {
        kind == "bath" && prev != null -> prev.put("stage", "bath2")
        kind == "snooze" && prev != null -> prev.put("stage", "ring").put("kind", "snooze")
        kind == "proof" -> JSONObject().put("alarmId", alarmId).put("kind", "proof").put("firstAt", now).put("snoozes", 0)
          .put("stage", "ring").put("stepIndex", 0).put("steps", JSONArray())
        kind == "backup" -> JSONObject().put("alarmId", alarmId).put("kind", "backup").put("firstAt", now).put("snoozes", 0)
          .put("stage", "ring").put("stepIndex", 0).put("steps", JSONArray(backupSteps(prev ?: lastSteps(ctx, alarmId))))
        else -> JSONObject().put("alarmId", alarmId).put("kind", kind).put("firstAt", now).put("snoozes", 0)
          .put("stage", "ring").put("stepIndex", 0).put("steps", JSONArray(resolveSteps(ctx, a)))
      }
      s.put("ringAt", now)
      AlarmStore.saveSession(ctx, s)
      return s
    }

    /** "random" -> one challenge; camera challenges only if that camera setup exists (the screen falls back to math anyway). */
    fun resolveSteps(ctx: Context, a: Alarm): List<String> {
      if (a.steps != listOf("random")) return a.steps
      val ready = { s: String -> when (s) { "qr" -> AlarmStore.qr(ctx, "qr1").isNotBlank(); "photo" -> AlarmStore.photoLabels(ctx).isNotEmpty(); else -> true } }
      val mine = a.randomPool.filter(ready)                                  // "random from my list", e.g. math / squats / walk
      val pool = mine.ifEmpty { listOf("math", "walk", "shake", "qr", "photo", "squats").filter(ready) }
      return listOf(pool.random())
    }

    private fun lastSteps(ctx: Context, alarmId: String): JSONObject = JSONObject().put("steps", JSONArray(AlarmStore.get(ctx, alarmId)?.steps ?: listOf("math")))

    /** The backup alarm needs a DIFFERENT challenge from the one you already did. */
    fun backupSteps(prev: JSONObject): List<String> {
      val arr = prev.optJSONArray("steps")
      val first = arr?.optString(0) ?: "math"
      return listOf(if (first == "walk") "math" else "walk")
    }
  }

  private val handler = Handler(Looper.getMainLooper())
  private var player: MediaPlayer? = null
  private var melody: MelodyTrack? = null         // a built-in melody (chosen, or the fallback when a tone file can't play)
  private var vibrator: Vibrator? = null
  private var wakeLock: PowerManager.WakeLock? = null
  private var savedStreamVolume = -1
  private var savedMediaVolume = -1
  private var earUntil = 0L                    // bodim mode: ringing in the earphones only, until this time
  private var toneType = RingtoneManager.TYPE_ALARM
  private var volume = 0.5f
  private var startedAt = 0L
  private var lastInteraction = 0L
  private var alarm: Alarm? = null
  private var kind = "ring"
  private var quietUntil = 0L
  private var gentleSwitched = false

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      "START" -> begin(intent.getStringExtra("alarmId") ?: "", intent.getStringExtra("kind") ?: "ring")
      "INTERACT" -> lastInteraction = System.currentTimeMillis()
      "QUIET" -> { quietUntil = System.currentTimeMillis() + 45_000; soundPause(); vibrator?.cancel() }
      "RESUME" -> { quietUntil = 0; soundResume() }
      "SNOOZE" -> snooze()
      "BATH_WAIT" -> bathWait()
      "DONE" -> finish(gaveUp = false)
      "GIVEUP" -> finish(gaveUp = true)
      "PROOF_QUIET" -> if (running && kind == "proof") proofStop() else if (!running) stopSelf()
      else -> if (!running) stopSelf()
    }
    return START_NOT_STICKY
  }

  private fun begin(alarmId: String, k: String) {
    val a = AlarmStore.get(this, alarmId)
    val session = prepareSession(this, alarmId, k)
    if (a == null || session == null) { stopSelf(); return }
    alarm = a; kind = k; running = true
    startedAt = System.currentTimeMillis(); lastInteraction = startedAt; gentleSwitched = false
    val notif = ringNotification(this, a, k)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
    else startForeground(NOTIF_ID, notif)
    getSystemService(NotificationManager::class.java)?.cancel(NOTIF_BATH)

    val pm = getSystemService(PowerManager::class.java)
    wakeLock?.let { if (it.isHeld) it.release() }
    wakeLock = pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "sakuna:alarm")?.apply { acquire(60 * 60_000L) }

    volume = when {
      a.quiet -> 0.1f                                                 // bodim: vibration + flash first, quiet sound
      k == "snooze" || k == "backup" || k == "proof" -> 0.8f          // each snooze, the backup and the proof alarm start louder
      a.wake == "sunrise" && k == "ring" -> 0.03f
      a.wake == "gentle" && k == "ring" -> 0.25f
      else -> 0.5f
    }
    toneType = if (a.wake == "gentle" && k == "ring") RingtoneManager.TYPE_NOTIFICATION else RingtoneManager.TYPE_ALARM
    earUntil = if (a.quiet && headset(this)) startedAt + 60_000L else 0L
    if (earUntil > 0) { volume = 1f; play(toneType, earphones = true) } else play(toneType)
    if (!(a.wake == "sunrise" && k == "ring") || a.quiet) vibrate()
    val screen = if (k == "proof") ProofActivity::class.java else AlarmActivity::class.java
    try { startActivity(Intent(this, screen).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } catch (_: Exception) { }
    handler.removeCallbacksAndMessages(null)
    handler.postDelayed(tick, 5_000)
  }

  /**
   * Alarm stream (speaker, follows Do Not Disturb's alarm setting), or media in bodim mode so only the earphones ring.
   * The sound is the alarm's choice: the phone's alarm tone (default), a picked tone, or a built-in melody. A picked
   * tone waits for the first unlock after a restart (its file may not be readable yet): a melody rings instead. If a
   * tone can't play for any reason, the "morning" melody rings: never silence.
   */
  private fun play(type: Int, earphones: Boolean = false) {
    try { player?.release() } catch (_: Exception) { }
    player = null
    melody?.release(); melody = null
    val a = alarm
    val sound = a?.sound ?: "default"
    if (earphones) {
      val am = getSystemService(AudioManager::class.java)
      if (am != null && savedMediaVolume < 0) {
        val max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
        val cur = am.getStreamVolume(AudioManager.STREAM_MUSIC)
        if (cur < max * 6 / 10) { savedMediaVolume = cur; try { am.setStreamVolume(AudioManager.STREAM_MUSIC, max * 6 / 10, 0) } catch (_: Exception) { } }
      }
    }
    if (sound in Melodies.NAMES) { playMelody(sound, earphones); return }
    val uri: Uri? = when {
      sound == "tone" -> a?.toneUri?.takeIf { it.isNotBlank() && AlarmStore.unlocked(this) }?.let { Uri.parse(it) }
      else -> RingtoneManager.getActualDefaultRingtoneUri(this, type)
        ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM) ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
    }
    if (uri == null) { playMelody("morning", earphones); return }
    val usage = if (earphones) AudioAttributes.USAGE_MEDIA else AudioAttributes.USAGE_ALARM
    player = try {
      MediaPlayer().apply {
        setAudioAttributes(AudioAttributes.Builder().setUsage(usage).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
        setDataSource(this@AlarmService, uri)
        isLooping = true
        prepare()
        setVolume(volume, volume)
        start()
      }
    } catch (_: Exception) { null }
    if (player == null) playMelody("morning", earphones)
  }

  private fun playMelody(name: String, earphones: Boolean) {
    melody = try { MelodyTrack(name, earphones).also { it.start(volume) } } catch (_: Exception) { null }
  }

  private fun soundPause() { try { player?.pause() } catch (_: Exception) { }; melody?.pause() }
  private fun soundResume() { try { player?.start() } catch (_: Exception) { }; melody?.resume() }
  private fun soundVolume() { try { player?.setVolume(volume, volume) } catch (_: Exception) { }; melody?.setVolume(volume) }

  private fun vibrate() {
    val v = getSystemService(Vibrator::class.java) ?: return
    vibrator = v
    val strong = alarm?.quiet == true                       // bodim: long, full-strength pulses do the waking
    val pattern = if (strong) longArrayOf(0, 1100, 350) else longArrayOf(0, 700, 900)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      v.vibrate(if (strong && v.hasAmplitudeControl()) VibrationEffect.createWaveform(pattern, intArrayOf(0, 255, 0), 0) else VibrationEffect.createWaveform(pattern, 0))
    } else @Suppress("DEPRECATION") v.vibrate(pattern, 0)
  }

  /** Every 5 s: volume ramp (sunrise/gentle), then louder steps while nobody touches the screen. */
  private val tick = object : Runnable {
    override fun run() {
      val a = alarm ?: return
      val now = System.currentTimeMillis()
      val elapsed = now - startedAt
      if (now >= quietUntil && quietUntil != 0L) { quietUntil = 0; soundResume() }
      // Proof alarm: 3 minutes with nobody starting the proof -> quiet, and again in 5 (Proof.ringTimeout schedules it).
      if (kind == "proof" && elapsed > Proof.RING_MAX_MS && now - lastInteraction > 60_000) { Proof.ringTimeout(this@AlarmService); proofStop(); return }
      // Bodim: a minute in the earphones with no reaction -> the speaker (still capped).
      if (earUntil > 0 && now > earUntil && now - lastInteraction > 30_000) { earUntil = 0; volume = 0.2f; play(toneType) }
      when {
        a.wake == "sunrise" && kind == "ring" && elapsed < AlarmScheduler.SUNRISE_LEAD_MIN * 60_000L ->
          volume = 0.03f + 0.97f * elapsed / (AlarmScheduler.SUNRISE_LEAD_MIN * 60_000f)
        a.wake == "gentle" && kind == "ring" && !gentleSwitched && elapsed > 90_000 -> {
          gentleSwitched = true; volume = 0.6f; play(RingtoneManager.TYPE_ALARM); vibrate()
        }
        else -> {
          if (a.wake == "sunrise" && vibrator == null) vibrate()
          val idle = now - lastInteraction
          if (idle > 30_000 && earUntil == 0L) volume = minOf(1f, volume + 0.1f)
          if (idle > 3 * 60_000 && savedStreamVolume < 0 && !a.quiet) {       // still nothing after 3 minutes: alarm volume to the max
            val am = getSystemService(AudioManager::class.java)
            if (am != null) {
              savedStreamVolume = am.getStreamVolume(AudioManager.STREAM_ALARM)
              try { am.setStreamVolume(AudioManager.STREAM_ALARM, am.getStreamMaxVolume(AudioManager.STREAM_ALARM), 0) } catch (_: Exception) { }
            }
          }
        }
      }
      if (a.quiet && earUntil == 0L) volume = minOf(volume, QUIET_CAP)
      soundVolume()
      handler.postDelayed(this, 5_000)
    }
  }

  private fun silence() {
    handler.removeCallbacksAndMessages(null)
    try { player?.stop() } catch (_: Exception) { }
    try { player?.release() } catch (_: Exception) { }
    player = null
    melody?.release(); melody = null
    vibrator?.cancel(); vibrator = null
    if (savedStreamVolume >= 0) {
      try { getSystemService(AudioManager::class.java)?.setStreamVolume(AudioManager.STREAM_ALARM, savedStreamVolume, 0) } catch (_: Exception) { }
      savedStreamVolume = -1
    }
    if (savedMediaVolume >= 0) {
      try { getSystemService(AudioManager::class.java)?.setStreamVolume(AudioManager.STREAM_MUSIC, savedMediaVolume, 0) } catch (_: Exception) { }
      savedMediaVolume = -1
    }
    earUntil = 0
  }

  /** The proof alarm stops ringing (you started the proof, it timed out, or the proof ended). Nothing is logged here. */
  private fun proofStop() {
    if (AlarmStore.session(this)?.optString("kind") == "proof") AlarmStore.saveSession(this, null)
    stopAll()
  }

  private fun stopAll() {
    silence()
    running = false
    wakeLock?.let { if (it.isHeld) it.release() }
    wakeLock = null
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) stopForeground(STOP_FOREGROUND_REMOVE) else @Suppress("DEPRECATION") stopForeground(true)
    getSystemService(NotificationManager::class.java)?.cancel(NOTIF_ID)
    stopSelf()
  }

  private fun snooze() {
    val s = AlarmStore.session(this) ?: return stopAll()
    val a = AlarmStore.get(this, s.optString("alarmId")) ?: return stopAll()
    val used = s.optInt("snoozes")
    if (used >= a.snoozeMax || s.optString("kind") == "backup") return      // no snoozes left: keep ringing
    val minutes = maxOf(2, a.snoozeMinutes - 3 * used)                       // each snooze is shorter
    s.put("snoozes", used + 1).put("stage", "snoozed")
    AlarmStore.saveSession(this, s)
    AlarmScheduler.snooze(this, a.id, minutes)
    stopAll()
  }

  /** First bath proof done: quiet until the bath time is over; rings again if the second proof isn't done 10 min after. */
  private fun bathWait() {
    val s = AlarmStore.session(this)
    val a = s?.let { AlarmStore.get(this, it.optString("alarmId")) }
    if (s == null || a == null) return stopAll()
    val until = System.currentTimeMillis() + a.bathMinutes * 60_000L
    s.put("stage", "bath_wait").put("bathUntil", until)
    AlarmStore.saveSession(this, s)
    AlarmScheduler.bathCheck(this, a.id, a.bathMinutes * 60_000L + 10 * 60_000L)
    stopAll()
    val at = LocalTime.now().plusMinutes(a.bathMinutes.toLong()).format(DateTimeFormatter.ofPattern("HH:mm"))
    try {
      channel(this)
      getSystemService(NotificationManager::class.java)?.notify(NOTIF_BATH, builder(this)
        .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
        .setContentTitle("🛁 Bath time until $at")
        .setContentText("Then scan your second code to finish waking up")
        .setOngoing(true).setContentIntent(ringIntent(this)).build())
    } catch (_: Exception) { }
  }

  private fun finish(gaveUp: Boolean) {
    if (kind == "proof" || AlarmStore.session(this)?.optString("kind") == "proof") { proofStop(); return }   // proof results are logged by Proof
    val s = AlarmStore.session(this)
    val a = s?.let { AlarmStore.get(this, it.optString("alarmId")) }
    silence()
    if (s != null && a != null) {
      val k = s.optString("kind")
      val now = System.currentTimeMillis()
      val setToday = LocalDate.now().atTime(a.hour, a.minute).atZone(java.time.ZoneId.systemDefault()).toInstant().toEpochMilli()
      if (k != "test") {
        AlarmStore.addEvent(this, JSONObject().put("type", if (k == "backup") "backup" else "wake").put("alarmId", a.id)
          .put("label", a.label).put("date", LocalDate.now().toString()).put("set", String.format("%02d:%02d", a.hour, a.minute))
          .put("firstAt", s.optLong("firstAt")).put("doneAt", now).put("lateMin", maxOf(0L, (now - setToday) / 60_000L))
          .put("snoozes", s.optInt("snoozes")).put("steps", s.optJSONArray("steps") ?: JSONArray()).put("gaveUp", gaveUp))
        AlarmStore.markDone(this, a.id)
        if (a.days.isEmpty() && k != "backup") { AlarmStore.setEnabled(this, a.id, false) }
      }
      AlarmScheduler.cancel(this, a.id)                                                   // pending snooze / backup / bath re-ring
      AlarmStore.get(this, a.id)?.let { if (it.enabled) AlarmScheduler.schedule(this, it) }   // re-arm the next ring
      getSystemService(NotificationManager::class.java)?.cancel(NOTIF_BATH)
      // Morning proof on: the proof window (with its own back-to-bed check) replaces the plain stay-awake guard.
      // Before the first unlock after a restart the proof's codes and prints are locked away: the guard runs instead.
      if (!gaveUp && a.proof && k != "backup" && k != "proof" && AlarmStore.unlocked(this)) Proof.begin(this, a, test = k == "test")
      else if (!gaveUp && k != "test" && k != "backup" && a.guardMinutes > 0) GuardService.start(this, a.id, a.guardMinutes)
    }
    AlarmStore.saveSession(this, null)
    stopAll()
  }

  override fun onDestroy() {
    silence()
    running = false
    wakeLock?.let { if (it.isHeld) it.release() }
    super.onDestroy()
  }
}
