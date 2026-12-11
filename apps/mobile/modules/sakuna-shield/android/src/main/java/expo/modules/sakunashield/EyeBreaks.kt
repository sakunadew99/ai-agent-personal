package expo.modules.sakunashield

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * 20-20-20 eye breaks: after N minutes (default 20) of continuous screen use, a quiet notification asks you to look at
 * something about 6 m (20 ft) away for 20 seconds. Runs inside the Shield accessibility service (only while you have
 * turned it on), and only checks while the screen is on. A screen off for 20 seconds or more counts as a break.
 * Privacy: stores the setting and a per-day reminder count only.
 */
object EyeBreaks {
  private const val PREFS = "sakuna_eye_breaks"
  private const val CHANNEL = "sakuna_eye_breaks"
  private const val NOTE_ID = 7351
  private const val BREAK_MS = 20_000L
  private val main = Handler(Looper.getMainLooper())
  private var host: Context? = null
  private var receiver: BroadcastReceiver? = null
  private var onSince = 0L
  private var offAt = 0L

  private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
  private fun today() = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())

  fun enabled(ctx: Context) = prefs(ctx).getBoolean("on", false)
  fun minutes(ctx: Context) = prefs(ctx).getInt("minutes", 20).coerceIn(10, 90)

  /** {on, minutes, today: reminders shown today, running: the accessibility service is hosting the timer}. */
  fun statusJson(ctx: Context): String {
    val p = prefs(ctx)
    val count = if (p.getString("day", "") == today()) p.getInt("count", 0) else 0
    return JSONObject().put("on", enabled(ctx)).put("minutes", minutes(ctx)).put("today", count).put("running", host != null).toString()
  }

  fun set(ctx: Context, on: Boolean, minutes: Int): String {
    prefs(ctx).edit().putBoolean("on", on).putInt("minutes", minutes.coerceIn(10, 90)).apply()
    onSince = System.currentTimeMillis()
    main.post { schedule() }
    return statusJson(ctx)
  }

  private val check = object : Runnable {
    override fun run() {
      val ctx = host ?: return
      try {
        val now = System.currentTimeMillis()
        val pm = ctx.getSystemService(PowerManager::class.java)
        if (!enabled(ctx) || pm?.isInteractive != true) return
        if (now - onSince >= minutes(ctx) * 60_000L) { remind(ctx); onSince = now }
      } catch (_: Exception) {
      } finally {
        if (host != null) schedule()
      }
    }
  }

  private fun schedule() {
    main.removeCallbacks(check)
    val ctx = host ?: return
    if (enabled(ctx)) main.postDelayed(check, 60_000L)
  }

  /** Called when the accessibility service starts. */
  fun attach(ctx: Context) {
    try {
      detach(ctx)
      host = ctx
      onSince = System.currentTimeMillis()
      val r = object : BroadcastReceiver() {
        override fun onReceive(c: Context?, i: Intent?) {
          val now = System.currentTimeMillis()
          when (i?.action) {
            Intent.ACTION_SCREEN_OFF -> { offAt = now; main.removeCallbacks(check) }
            Intent.ACTION_SCREEN_ON -> { if (offAt == 0L || now - offAt >= BREAK_MS) onSince = now; schedule() }
          }
        }
      }
      val f = IntentFilter().apply { addAction(Intent.ACTION_SCREEN_ON); addAction(Intent.ACTION_SCREEN_OFF) }
      if (Build.VERSION.SDK_INT >= 33) ctx.registerReceiver(r, f, Context.RECEIVER_NOT_EXPORTED) else ctx.registerReceiver(r, f)
      receiver = r
      schedule()
    } catch (_: Exception) { }
  }

  /** Called when the accessibility service stops. */
  fun detach(ctx: Context) {
    main.removeCallbacks(check)
    receiver?.let { try { ctx.unregisterReceiver(it) } catch (_: Exception) { } }
    receiver = null
    host = null
  }

  private fun remind(ctx: Context) {
    val nm = ctx.getSystemService(NotificationManager::class.java) ?: return
    if (!nm.areNotificationsEnabled()) return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm.getNotificationChannel(CHANNEL) == null) {
      val ch = NotificationChannel(CHANNEL, "Eye breaks (20-20-20)", NotificationManager.IMPORTANCE_HIGH)
      ch.setSound(null, null)
      ch.enableVibration(true)
      ch.vibrationPattern = longArrayOf(0, 120)
      nm.createNotificationChannel(ch)
    }
    val b = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(ctx, CHANNEL) else @Suppress("DEPRECATION") Notification.Builder(ctx)
    b.setSmallIcon(android.R.drawable.ic_menu_view)
      .setContentTitle("👀 Eye break: 20 seconds")
      .setContentText("Look at something about 6 m (20 ft) away and blink slowly a few times.")
      .setAutoCancel(true)
      .setOnlyAlertOnce(false)
      .setUsesChronometer(true)
      .setWhen(System.currentTimeMillis() + BREAK_MS)
      .setCategory(Notification.CATEGORY_REMINDER)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) b.setChronometerCountDown(true)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) b.setTimeoutAfter(60_000L)
    try { nm.notify(NOTE_ID, b.build()) } catch (_: Exception) { return }
    val p = prefs(ctx)
    val day = today()
    val count = if (p.getString("day", "") == day) p.getInt("count", 0) else 0
    p.edit().putString("day", day).putInt("count", count + 1).apply()
  }
}
