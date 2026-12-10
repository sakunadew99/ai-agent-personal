package expo.modules.sakunaalarm

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.media.AudioManager
import android.media.ToneGenerator
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import org.json.JSONObject
import java.time.LocalDate
import kotlin.math.abs
import kotlin.math.sqrt

/**
 * Stay-awake guard: for a few minutes after you dismiss the alarm, checks once a minute whether you seem awake
 * (movement, steps, screen use). After 4 still minutes it asks "Are you awake?"; no answer in a minute rings the
 * backup alarm, which needs a different challenge. Sensor readings stay on the phone and aren't saved.
 *
 * Proof mode (morning proof on): runs until the proof is finished. Only steps count as awake (scrolling the phone in bed
 * doesn't), 5 minutes without steps asks you to walk 20 steps, and if you don't, the proof alarm rings right away.
 * It pauses while a proof step is in progress (brushing, in the bath) or you've said the bathroom is busy.
 */
class GuardService : Service(), SensorEventListener {
  companion object {
    const val CHANNEL = "sakuna_alarm_guard_v1"
    const val NOTIF_ID = 77011
    const val ASK_ID = 77012

    fun start(ctx: Context, alarmId: String, minutes: Int, proof: Boolean = false) {
      val i = Intent(ctx, GuardService::class.java).setAction("START").putExtra("alarmId", alarmId).putExtra("minutes", minutes).putExtra("proof", proof)
      try { if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ctx.startForegroundService(i) else ctx.startService(i) } catch (_: Exception) { }
    }

    fun stop(ctx: Context) {
      try { ctx.stopService(Intent(ctx, GuardService::class.java)) } catch (_: Exception) { }
      try { ctx.getSystemService(NotificationManager::class.java)?.cancel(ASK_ID) } catch (_: Exception) { }
    }

    fun channel(ctx: Context) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
      val nm = ctx.getSystemService(NotificationManager::class.java) ?: return
      if (nm.getNotificationChannel(CHANNEL) == null)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, ctx.getString(R.string.sakuna_alarm_channel_guard), NotificationManager.IMPORTANCE_HIGH))
    }

    fun builder(ctx: Context): Notification.Builder =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(ctx, CHANNEL) else @Suppress("DEPRECATION") Notification.Builder(ctx)
  }

  private val handler = Handler(Looper.getMainLooper())
  private var sm: SensorManager? = null
  private var alarmId = ""
  private var endsAt = 0L
  private var startedAt = 0L
  private var moves = 0
  private var steps = 0
  private var screenOnMinute = false
  private var stillMinutes = 0
  private var askedAt = 0L
  private var proofMode = false
  private var stepsOk = false
  private var stepsSinceAsk = 0
  private val screen = object : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) { if (i.action == Intent.ACTION_SCREEN_ON || i.action == Intent.ACTION_USER_PRESENT) screenOnMinute = true }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      "START" -> begin(intent.getStringExtra("alarmId") ?: "", intent.getIntExtra("minutes", 20), intent.getBooleanExtra("proof", false))
      "AWAKE" -> { clearAsk(); stillMinutes = 0 }
      else -> if (alarmId.isBlank()) stopSelf()
    }
    return START_NOT_STICKY
  }

  private fun begin(id: String, minutes: Int, proof: Boolean) {
    alarmId = id; startedAt = System.currentTimeMillis(); proofMode = proof
    endsAt = startedAt + (if (proof) 120 else minutes) * 60_000L       // proof mode: until the proof is finished (2 h at most)
    stillMinutes = 0; askedAt = 0; stepsSinceAsk = 0
    channel(this)
    val n = builder(this).setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
      .setContentTitle(if (proof) "🛡 Back-to-bed check" else "🛡 Stay-awake check · $minutes min")
      .setContentText(if (proof) "Keep walking. 5 minutes without steps rings the proof alarm." else "Keep moving. If you seem asleep again, the backup alarm rings.")
      .setOngoing(true).build()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
    else startForeground(NOTIF_ID, n)
    sm = getSystemService(SensorManager::class.java)
    sm?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)?.let { sm?.registerListener(this, it, SensorManager.SENSOR_DELAY_NORMAL) }
    val allowed = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || Ui.hasPermission(this, Manifest.permission.ACTIVITY_RECOGNITION)
    val detector = if (allowed) sm?.getDefaultSensor(Sensor.TYPE_STEP_DETECTOR) else null
    stepsOk = detector != null
    detector?.let { sm?.registerListener(this, it, SensorManager.SENSOR_DELAY_NORMAL) }
    val filter = IntentFilter().apply { addAction(Intent.ACTION_SCREEN_ON); addAction(Intent.ACTION_USER_PRESENT) }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) registerReceiver(screen, filter, Context.RECEIVER_NOT_EXPORTED) else registerReceiver(screen, filter)
    screenOnMinute = getSystemService(PowerManager::class.java)?.isInteractive == true
    handler.postDelayed(minute, 60_000)
  }

  private val minute = object : Runnable {
    override fun run() {
      val now = System.currentTimeMillis()
      if (now >= endsAt) { done(passed = true); return }
      if (proofMode) {
        val st = Proof.session(this@GuardService)?.optString("state")
        if (st == null || Proof.isFinal(st)) { done(passed = true); return }
        if (st == "doing" || st == "busy" || st == "ringing") {          // brushing / in the bath / queue / already ringing
          clearAsk(); stillMinutes = 0; moves = 0; steps = 0; screenOnMinute = false
          handler.postDelayed(this, 60_000); return
        }
      }
      if (askedAt > 0 && proofMode && stepsOk && stepsSinceAsk >= 20) { clearAsk(); stillMinutes = 0 }
      if (askedAt > 0 && now - askedAt > 60_000) { backup(); return }
      // In proof mode only steps count: scrolling the phone in bed is not being up.
      val awake = if (proofMode && stepsOk) steps >= 6 else (moves >= 12 || steps >= 6 || screenOnMinute)
      stillMinutes = if (awake || now - startedAt < 3 * 60_000) 0 else stillMinutes + 1
      moves = 0; steps = 0
      screenOnMinute = getSystemService(PowerManager::class.java)?.isInteractive == true
      if (stillMinutes >= (if (proofMode) 5 else 4) && askedAt == 0L) ask()
      handler.postDelayed(this, if (askedAt > 0) 15_000 else 60_000)
    }
  }

  private fun clearAsk() {
    askedAt = 0; stepsSinceAsk = 0
    try { getSystemService(NotificationManager::class.java)?.cancel(ASK_ID) } catch (_: Exception) { }
  }

  private fun ask() {
    askedAt = System.currentTimeMillis(); stepsSinceAsk = 0
    if (proofMode && stepsOk) {
      try {
        getSystemService(NotificationManager::class.java)?.notify(ASK_ID, builder(this)
          .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
          .setContentTitle("Back in bed? 👀")
          .setContentText("Walk 20 steps within a minute, or the proof alarm rings now.")
          .setCategory(Notification.CATEGORY_ALARM).setAutoCancel(true)
          .setContentIntent(Proof.openIntent(this)).build())
      } catch (_: Exception) { }
      try { ToneGenerator(AudioManager.STREAM_ALARM, 80).startTone(ToneGenerator.TONE_PROP_BEEP2, 1500) } catch (_: Exception) { }
      return
    }
    val awake = PendingIntent.getService(this, 7712, Intent(this, GuardService::class.java).setAction("AWAKE"),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    try {
      getSystemService(NotificationManager::class.java)?.notify(ASK_ID, builder(this)
        .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
        .setContentTitle("Are you awake? 👀")
        .setContentText("Tap \"I'm awake\" within a minute, or the backup alarm rings.")
        .setCategory(Notification.CATEGORY_ALARM).setAutoCancel(true)
        .addAction(Notification.Action.Builder(null, "I'm awake ✓", awake).build())
        .setContentIntent(awake).build())
    } catch (_: Exception) { }
    try { ToneGenerator(AudioManager.STREAM_ALARM, 80).startTone(ToneGenerator.TONE_PROP_BEEP2, 1500) } catch (_: Exception) { }
  }

  private fun backup() {
    getSystemService(NotificationManager::class.java)?.cancel(ASK_ID)
    if (proofMode) Proof.ringNow(this) else AlarmService.start(this, alarmId, "backup")
    done(passed = false)
  }

  private fun done(passed: Boolean) {
    AlarmStore.addEvent(this, JSONObject().put("type", "guard").put("alarmId", alarmId).put("date", LocalDate.now().toString()).put("passed", passed))
    handler.removeCallbacksAndMessages(null)
    sm?.unregisterListener(this)
    try { unregisterReceiver(screen) } catch (_: Exception) { }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) stopForeground(STOP_FOREGROUND_REMOVE) else @Suppress("DEPRECATION") stopForeground(true)
    stopSelf()
  }

  override fun onSensorChanged(e: SensorEvent) {
    when (e.sensor.type) {
      Sensor.TYPE_STEP_DETECTOR -> { steps++; if (askedAt > 0) stepsSinceAsk++ }
      Sensor.TYPE_ACCELEROMETER -> {
        val m = sqrt(e.values[0] * e.values[0] + e.values[1] * e.values[1] + e.values[2] * e.values[2])
        if (abs(m - SensorManager.GRAVITY_EARTH) > 1.5f) moves++
      }
    }
  }

  override fun onAccuracyChanged(s: Sensor?, a: Int) {}

  override fun onDestroy() {
    handler.removeCallbacksAndMessages(null)
    sm?.unregisterListener(this)
    try { unregisterReceiver(screen) } catch (_: Exception) { }
    super.onDestroy()
  }
}
