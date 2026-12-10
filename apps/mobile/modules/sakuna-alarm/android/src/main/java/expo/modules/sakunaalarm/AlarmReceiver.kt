package expo.modules.sakunaalarm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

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

/** Phone restarted, app updated, clock or time zone changed: re-arm every alarm. */
class BootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    AlarmScheduler.scheduleAll(context)
    Proof.reschedule(context)
  }
}
