package expo.modules.sakunaalarm

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import kotlin.math.abs
import kotlin.math.sqrt

/**
 * Smart wake window: from (alarm time - window) the phone on your bed watches for stirring (light sleep usually comes with
 * movement). Enough movement in 2 minutes rings the alarm early; otherwise the normal alarm rings at the set time.
 * Readings stay in memory only.
 */
class WindowService : Service(), SensorEventListener {
  companion object {
    const val NOTIF_ID = 77021

    fun start(ctx: Context, alarmId: String) {
      val i = Intent(ctx, WindowService::class.java).putExtra("alarmId", alarmId)
      try { if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ctx.startForegroundService(i) else ctx.startService(i) } catch (_: Exception) { }
    }
  }

  private val handler = Handler(Looper.getMainLooper())
  private var sm: SensorManager? = null
  private var alarmId = ""
  private var endsAt = 0L
  private val moves = ArrayDeque<Long>()
  private var lastMove = 0L

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    alarmId = intent?.getStringExtra("alarmId") ?: ""
    val a = AlarmStore.get(this, alarmId)
    val end = a?.let { AlarmScheduler.nextTime(it) }?.toInstant()?.toEpochMilli()
    if (a == null || end == null) { stopSelf(); return START_NOT_STICKY }
    endsAt = end
    GuardService.channel(this)
    val n = GuardService.builder(this).setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
      .setContentTitle("🌙 Smart wake window")
      .setContentText(String.format("Waking you when you stir, by %02d:%02d at the latest", a.hour, a.minute))
      .setOngoing(true).build()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
    else startForeground(NOTIF_ID, n)
    sm = getSystemService(SensorManager::class.java)
    sm?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)?.let { sm?.registerListener(this, it, SensorManager.SENSOR_DELAY_NORMAL) }
    handler.postDelayed({ stop() }, maxOf(1_000L, endsAt - System.currentTimeMillis()))
    return START_NOT_STICKY
  }

  override fun onSensorChanged(e: SensorEvent) {
    val m = sqrt(e.values[0] * e.values[0] + e.values[1] * e.values[1] + e.values[2] * e.values[2])
    val now = System.currentTimeMillis()
    if (abs(m - SensorManager.GRAVITY_EARTH) > 0.8f && now - lastMove > 1_000) {
      lastMove = now
      moves.addLast(now)
      while (moves.isNotEmpty() && now - moves.first() > 120_000) moves.removeFirst()
      if (moves.size >= 8 && !AlarmStore.doneToday(this, alarmId)) {     // stirring: ring now (the set-time alarm then stays quiet)
        AlarmService.start(this, alarmId, "ring")
        stop()
      }
    }
  }

  override fun onAccuracyChanged(s: Sensor?, a: Int) {}

  private fun stop() {
    handler.removeCallbacksAndMessages(null)
    sm?.unregisterListener(this)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) stopForeground(STOP_FOREGROUND_REMOVE) else @Suppress("DEPRECATION") stopForeground(true)
    stopSelf()
  }

  override fun onDestroy() { handler.removeCallbacksAndMessages(null); sm?.unregisterListener(this); super.onDestroy() }
}
