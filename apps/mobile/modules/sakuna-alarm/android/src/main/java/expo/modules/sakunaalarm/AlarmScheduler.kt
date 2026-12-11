package expo.modules.sakunaalarm

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZonedDateTime

/**
 * Exact alarms with AlarmManager.setAlarmClock (shown by Android as "next alarm", allowed to start the ringing service).
 * Repeating alarms are scheduled one occurrence ahead and re-armed each time they fire, after reboot and on time changes.
 */
object AlarmScheduler {
  const val ACTION_FIRE = "expo.modules.sakunaalarm.FIRE"
  const val SUNRISE_LEAD_MIN = 10     // sunrise mode starts this many minutes early and is fully bright/loud at the set time

  /**
   * The next time this alarm should ring (the set time; sunrise lead is applied when scheduling). A skipped date and the
   * days before "resume on" are passed over; a paused one-time alarm rings on its resume date.
   */
  fun nextTime(a: Alarm, now: ZonedDateTime = ZonedDateTime.now()): ZonedDateTime? {
    if (!a.enabled) return null
    val resume = Skips.date(a.resumeOn)
    val skip = Skips.date(a.skipDate)
    val start = if (resume != null && resume.isAfter(now.toLocalDate())) resume else now.toLocalDate()
    for (d in 0..14) {                                   // a skipped weekly ring: the one after is up to 13 days away
      val day: LocalDate = start.plusDays(d.toLong())
      if (a.days.isNotEmpty() && day.dayOfWeek.value !in a.days) continue
      if (day == skip) continue
      val t = day.atTime(a.hour, a.minute).atZone(ZoneId.systemDefault())
      if (t.isAfter(now.plusSeconds(5))) return t
    }
    return null
  }

  private fun ringAt(a: Alarm, t: ZonedDateTime): Long =
    (if (a.wake == "sunrise") t.minusMinutes(SUNRISE_LEAD_MIN.toLong()) else t).toInstant().toEpochMilli()

  fun canExact(ctx: Context): Boolean {
    val am = ctx.getSystemService(AlarmManager::class.java) ?: return false
    return Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms()
  }

  private fun code(id: String, kind: String): Int = (id + "#" + kind).hashCode()

  private fun fireIntent(ctx: Context, id: String, kind: String): PendingIntent =
    PendingIntent.getBroadcast(ctx, code(id, kind),
      Intent(ctx, AlarmReceiver::class.java).setAction(ACTION_FIRE).putExtra("kind", kind).putExtra("alarmId", id),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

  /** What Android opens when you tap the "next alarm" icon: Sakuna's alarm screen. */
  private fun showIntent(ctx: Context, id: String): PendingIntent? {
    val launch = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName) ?: return null
    launch.action = Intent.ACTION_VIEW
    launch.data = Uri.parse("sakuna://quick/alarm")
    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    return PendingIntent.getActivity(ctx, code(id, "show"), launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  private fun set(ctx: Context, id: String, kind: String, at: Long, clock: Boolean) {
    val am = ctx.getSystemService(AlarmManager::class.java) ?: return
    val op = fireIntent(ctx, id, kind)
    try {
      if (!canExact(ctx)) am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, op)           // may be a few minutes late
      else if (clock) am.setAlarmClock(AlarmManager.AlarmClockInfo(at, showIntent(ctx, id)), op)
      else am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, op)
    } catch (_: SecurityException) {
      am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, op)
    }
  }

  private fun cancelKind(ctx: Context, id: String, kind: String) {
    ctx.getSystemService(AlarmManager::class.java)?.cancel(fireIntent(ctx, id, kind))
  }

  /** (Re)arm one alarm's next ring and its smart window start. */
  fun schedule(ctx: Context, a: Alarm) {
    cancelKind(ctx, a.id, "ring"); cancelKind(ctx, a.id, "window")
    val t = nextTime(a) ?: return
    set(ctx, a.id, "ring", ringAt(a, t), clock = true)
    if (a.windowMinutes > 0) {
      val start = t.minusMinutes(a.windowMinutes.toLong()).toInstant().toEpochMilli()
      if (start > System.currentTimeMillis() + 10_000) set(ctx, a.id, "window", start, clock = false)
    }
  }

  fun scheduleAll(ctx: Context) { AlarmStore.alarms(ctx).forEach { schedule(ctx, it) } }

  fun cancel(ctx: Context, id: String) {
    for (k in listOf("ring", "window", "snooze", "backup", "bath", "test")) cancelKind(ctx, id, k)
  }

  /** Morning proof: the proof alarm (shown as the next alarm) and the 2-minute warning before the deadline. */
  fun proofRing(ctx: Context, id: String, at: Long) = set(ctx, id, "proof", at, clock = true)
  fun proofWarn(ctx: Context, id: String, at: Long) = set(ctx, id, "proofwarn", at, clock = false)
  fun cancelProof(ctx: Context, id: String) { cancelKind(ctx, id, "proof"); cancelKind(ctx, id, "proofwarn") }

  fun snooze(ctx: Context, id: String, minutes: Int) = set(ctx, id, "snooze", System.currentTimeMillis() + minutes * 60_000L, clock = true)
  fun backup(ctx: Context, id: String, delayMs: Long) = set(ctx, id, "backup", System.currentTimeMillis() + delayMs, clock = true)
  fun bathCheck(ctx: Context, id: String, delayMs: Long) = set(ctx, id, "bath", System.currentTimeMillis() + delayMs, clock = false)
  fun cancelBathCheck(ctx: Context, id: String) = cancelKind(ctx, id, "bath")
  fun test(ctx: Context, id: String, seconds: Int) = set(ctx, id, "test", System.currentTimeMillis() + seconds.coerceIn(5, 600) * 1000L, clock = true)

  /** Earliest upcoming ring (epoch ms), or 0. */
  fun nextAt(ctx: Context): Long =
    AlarmStore.alarms(ctx).mapNotNull { a -> nextTime(a)?.let { ringAt(a, it) } }.minOrNull() ?: 0L
}
