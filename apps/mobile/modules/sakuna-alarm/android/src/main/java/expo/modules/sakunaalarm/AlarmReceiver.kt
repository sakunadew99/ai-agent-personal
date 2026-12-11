package expo.modules.sakunaalarm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log

/** An alarm time arrived: start the ringing service (or the smart window watcher). Re-arms repeating alarms. */
class AlarmReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != AlarmScheduler.ACTION_FIRE) return
    val id = intent.getStringExtra("alarmId") ?: return
    val kind = intent.getStringExtra("kind") ?: "ring"
    val alarm = AlarmStore.get(context, id)
    when (kind) {
      "ring" -> {
        if (alarm == null || !alarm.enabled) return
        if (alarm.days.isNotEmpty()) AlarmScheduler.schedule(context, alarm)     // tomorrow's (or next week's) ring
        if (alarm.windowMinutes > 0 && AlarmStore.doneToday(context, id)) return  // the smart window already woke you
        if (AlarmService.running && AlarmStore.session(context)?.optString("alarmId") == id) return   // already ringing (early)
        AlarmService.start(context, id, "ring")
      }
      "window" -> if (alarm != null && alarm.enabled && !AlarmStore.doneToday(context, id)) WindowService.start(context, id)
      "snooze", "backup", "test" -> if (alarm != null) AlarmService.start(context, id, kind)
      "bath" -> if (alarm != null) AlarmService.start(context, id, "bath")       // bath time over and no second proof yet
      "proof" -> Proof.onRingTime(context, id)                                   // morning proof not done (or back in bed)
      "proofwarn" -> Proof.warn(context)
    }
  }
}

/**
 * Phone restarted, app updated, clock or time zone changed: re-arm every alarm. After a restart this already runs before
 * the first unlock (LOCKED_BOOT_COMPLETED, Direct Boot), from the alarm list's copy in device-protected storage, so the
 * morning alarm rings even if the phone restarted in the night and nobody unlocked it.
 */
class BootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    AlarmStore.syncBoot(context)                                  // after an unlock: bring back what happened while locked
    AlarmScheduler.scheduleAll(context)
    if (AlarmStore.unlocked(context)) Proof.reschedule(context)
    if (intent.action == Intent.ACTION_LOCKED_BOOT_COMPLETED) {
      Log.i("SakunaAlarm", "Locked boot: ${AlarmStore.alarms(context).count { it.enabled }} alarm(s) armed before unlock")
    }
  }
}
