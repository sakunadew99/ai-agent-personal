package expo.modules.sakunaalarm

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/**
 * Morning proof ("alarm 2"). After you turn off alarm 1 you have [Alarm.proofMinutes] to brush, bathe and show the towel.
 * Done in time: the proof alarm never rings. Not done (or back in bed): the proof alarm rings and only stops when you start
 * the proof; a step left half-way rings again. Rings last 3 minutes and repeat every 5, never for more than an hour.
 * "Bathroom busy" waits 10 minutes (twice), "I'm sick" ends it for today. All plain rules on the phone, no server or AI.
 *
 * States: open (waiting for you), ringing, doing (a step is in progress), busy (bathroom queue), and the final ones:
 * done, missed, sick, replaced (did the harder replacement task).
 */
object Proof {
  const val CHANNEL = "sakuna_alarm_proof_v1"            // the 2-minute warning
  const val CHANNEL_INFO = "sakuna_alarm_proof_info_v1"  // the quiet "Proof by 06:25" card
  const val NOTIF_ID = 77021
  const val WARN_ID = 77022
  const val RING_MAX_MS = 3 * 60_000L
  const val REPEAT_MS = 5 * 60_000L
  const val LIMIT_MS = 60 * 60_000L
  const val BUSY_MAX = 2
  const val BUSY_MS = 10 * 60_000L
  const val NEXT_STEP_MS = 6 * 60_000L        // time to start the next step after finishing one
  const val GIVE_UP_AFTER_MS = 15 * 60_000L   // "Can't do it" appears 15 min after the proof alarm first rang
  private val FINAL = setOf("done", "missed", "sick", "replaced")

  fun session(ctx: Context): JSONObject? =
    AlarmStore.proof(ctx)?.takeIf { it.optString("date") == LocalDate.now().toString() }

  fun isFinal(state: String?): Boolean = state in FINAL
  fun active(ctx: Context): JSONObject? = session(ctx)?.takeIf { !isFinal(it.optString("state")) }

  fun steps(s: JSONObject): List<String> = strings(s.optJSONArray("steps"))
  fun done(s: JSONObject): List<String> = strings(s.optJSONArray("done"))
  private fun strings(a: JSONArray?): List<String> = a?.let { arr -> (0 until arr.length()).map { arr.optString(it) } } ?: emptyList()

  private fun hhmm(ms: Long): String = Instant.ofEpochMilli(ms).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("HH:mm"))

  /** Alarm 1 was turned off: open today's proof window. */
  fun begin(ctx: Context, a: Alarm, test: Boolean) {
    val now = System.currentTimeMillis()
    val deadline = now + a.proofMinutes * 60_000L
    val s = JSONObject().put("alarmId", a.id).put("date", LocalDate.now().toString()).put("set", String.format("%02d:%02d", a.hour, a.minute))
      .put("startedAt", now).put("deadline", deadline).put("state", "open").put("steps", JSONArray(a.proofSteps))
      .put("done", JSONArray()).put("skipped", JSONArray()).put("busy", 0).put("rings", 0).put("firstRingAt", 0L)
      .put("nextRingAt", deadline).put("test", test).put("quiet", a.quiet)
    AlarmStore.saveProof(ctx, s)
    AlarmScheduler.proofRing(ctx, a.id, deadline)
    if (deadline - 2 * 60_000L > now + 60_000L) AlarmScheduler.proofWarn(ctx, a.id, deadline - 2 * 60_000L)
    notifyWindow(ctx, s)
    GuardService.start(ctx, a.id, a.proofMinutes, proof = true)
  }

  /** The proof alarm's time came (deadline, a re-ring, the end of a busy pause, or the back-to-bed check). */
  fun onRingTime(ctx: Context, alarmId: String) {
    val s = active(ctx) ?: return
    if (s.optString("alarmId") != alarmId) return
    val now = System.currentTimeMillis()
    val first = s.optLong("firstRingAt")
    if (first > 0 && now - first > LIMIT_MS) { finish(ctx, "missed"); return }
    if (s.optString("state") == "doing" && now < s.optLong("stepDeadline") - 5_000) return     // stale: you're on it
    if (first == 0L) s.put("firstRingAt", now)
    s.put("rings", s.optInt("rings") + 1).put("state", "ringing")
    AlarmStore.saveProof(ctx, s)
    ctx.getSystemService(NotificationManager::class.java)?.cancel(WARN_ID)
    AlarmService.start(ctx, alarmId, "proof")
  }

  /** Back-to-bed check failed: ring now instead of waiting for the deadline. */
  fun ringNow(ctx: Context) {
    val s = active(ctx) ?: return
    AlarmScheduler.cancelProof(ctx, s.optString("alarmId"))
    onRingTime(ctx, s.optString("alarmId"))
  }

  /** A ring went unanswered for 3 minutes: quiet, and again in 5 (the service stops itself). */
  fun ringTimeout(ctx: Context) {
    val s = active(ctx) ?: return
    val at = System.currentTimeMillis() + REPEAT_MS
    s.put("state", "open").put("nextRingAt", at)
    AlarmStore.saveProof(ctx, s)
    AlarmScheduler.proofRing(ctx, s.optString("alarmId"), at)
    notifyWindow(ctx, s)
  }

  /** You started a step (scanned your toothpaste / soap code). The alarm goes quiet; it rings again if the step isn't done by then. */
  fun started(ctx: Context, step: String, limitMs: Long) {
    val s = active(ctx) ?: return
    val until = System.currentTimeMillis() + limitMs
    s.put("state", "doing").put("current", step).put("stepDeadline", until).put("nextRingAt", until)
    AlarmStore.saveProof(ctx, s)
    val id = s.optString("alarmId")
    AlarmScheduler.cancelProof(ctx, id)
    AlarmScheduler.proofRing(ctx, id, until)
    ctx.getSystemService(NotificationManager::class.java)?.cancel(WARN_ID)
    AlarmService.send(ctx, "PROOF_QUIET")
    notifyWindow(ctx, s)
  }

  /** Extra facts from a step (foam seen, wet hair…) kept for the day's log. */
  fun note(ctx: Context, key: String, value: Any) {
    val s = session(ctx) ?: return
    s.put(key, value); AlarmStore.saveProof(ctx, s)
  }

  fun skipped(ctx: Context, what: String) {
    val s = session(ctx) ?: return
    val arr = s.optJSONArray("skipped") ?: JSONArray()
    arr.put(what); s.put("skipped", arr); AlarmStore.saveProof(ctx, s)
  }

  /** One step finished. All finished: done (and the points are on time if the proof alarm never had to ring). */
  fun stepDone(ctx: Context, step: String) {
    val s = active(ctx) ?: return
    val d = done(s).toMutableList()
    if (step !in d) d += step
    s.put("done", JSONArray(d)).remove("current")
    if (steps(s).all { it in d }) {
      AlarmStore.saveProof(ctx, s)
      finish(ctx, "done")
      return
    }
    if (step == "before") { AlarmStore.saveProof(ctx, s); notifyWindow(ctx, s); return }   // a selfie doesn't change the timing
    val now = System.currentTimeMillis()
    val until = maxOf(now + NEXT_STEP_MS, if (s.optLong("firstRingAt") == 0L) s.optLong("deadline") else 0L)
    s.put("state", "doing").put("stepDeadline", until).put("nextRingAt", until)
    AlarmStore.saveProof(ctx, s)
    AlarmScheduler.cancelProof(ctx, s.optString("alarmId"))
    AlarmScheduler.proofRing(ctx, s.optString("alarmId"), until)
    notifyWindow(ctx, s)
  }

  /** Someone is in the bathroom: wait 10 minutes (up to twice). Returns false when no waits are left. */
  fun busy(ctx: Context): Boolean {
    val s = active(ctx) ?: return false
    val used = s.optInt("busy")
    if (used >= BUSY_MAX) return false
    val at = System.currentTimeMillis() + BUSY_MS
    s.put("busy", used + 1).put("state", "busy").put("nextRingAt", at).put("stepDeadline", at)
    AlarmStore.saveProof(ctx, s)
    val id = s.optString("alarmId")
    AlarmScheduler.cancelProof(ctx, id)
    AlarmScheduler.proofRing(ctx, id, at)
    AlarmService.send(ctx, "PROOF_QUIET")
    notifyWindow(ctx, s)
    return true
  }

  /** Ends today's proof: done, missed (an hour of ringing), sick (streak paused) or replaced (harder task done). */
  fun finish(ctx: Context, result: String) {
    val s = session(ctx) ?: return
    if (isFinal(s.optString("state"))) return
    val now = System.currentTimeMillis()
    val rings = s.optInt("rings")
    val outcome = when (result) { "done" -> if (rings == 0) "ontime" else "late"; else -> result }
    s.put("state", result).put("finishedAt", now).put("result", outcome)
    AlarmStore.saveProof(ctx, s)
    val id = s.optString("alarmId")
    AlarmScheduler.cancelProof(ctx, id)
    val nm = ctx.getSystemService(NotificationManager::class.java)
    nm?.cancel(NOTIF_ID); nm?.cancel(WARN_ID)
    AlarmService.send(ctx, "PROOF_QUIET")
    GuardService.stop(ctx)
    if (!s.optBoolean("test")) {
      AlarmStore.addEvent(ctx, JSONObject().put("type", "proof").put("alarmId", id).put("date", s.optString("date"))
        .put("set", s.optString("set")).put("result", outcome).put("rings", rings).put("busy", s.optInt("busy"))
        .put("steps", JSONArray(done(s).filter { it != "before" }.take(3)))
        .put("minutes", (now - s.optLong("startedAt", now)) / 60_000L)
        .put("foam", s.optBoolean("foam")).put("wetHair", s.optBoolean("wetHair")).put("skipped", s.optJSONArray("skipped") ?: JSONArray()))
    }
  }

  /** After a reboot the scheduled proof ring is gone: put it back. */
  fun reschedule(ctx: Context) {
    val s = active(ctx) ?: return
    val at = maxOf(System.currentTimeMillis() + 60_000L, s.optLong("nextRingAt"))
    AlarmScheduler.proofRing(ctx, s.optString("alarmId"), at)
    notifyWindow(ctx, s)
  }

  // ---------------------------------------------------------------- notifications

  fun channel(ctx: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val nm = ctx.getSystemService(NotificationManager::class.java) ?: return
    if (nm.getNotificationChannel(CHANNEL) == null)
      nm.createNotificationChannel(NotificationChannel(CHANNEL, ctx.getString(R.string.sakuna_alarm_channel_proof), NotificationManager.IMPORTANCE_HIGH))
    if (nm.getNotificationChannel(CHANNEL_INFO) == null)
      nm.createNotificationChannel(NotificationChannel(CHANNEL_INFO, ctx.getString(R.string.sakuna_alarm_channel_proof_info), NotificationManager.IMPORTANCE_LOW))
  }

  private fun builder(ctx: Context, ch: String = CHANNEL): Notification.Builder =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(ctx, ch) else @Suppress("DEPRECATION") Notification.Builder(ctx)

  fun openIntent(ctx: Context): PendingIntent = PendingIntent.getActivity(ctx, 7721,
    Intent(ctx, ProofActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

  fun checklist(s: JSONObject): String {
    val d = done(s)
    return steps(s).joinToString(" · ") { st ->
      val icon = when (st) { "brush" -> "🪥 Brush"; "bath" -> "🚿 Bath"; else -> "🧍 Towel" }
      if (st in d) "$icon ✓" else icon
    }
  }

  /** The ongoing "Proof by 06:25" card (silent; only the proof alarm itself makes noise). */
  fun notifyWindow(ctx: Context, s: JSONObject) {
    channel(ctx)
    val title = when (s.optString("state")) {
      "busy" -> "🚿 Bathroom busy · proof alarm at ${hhmm(s.optLong("nextRingAt"))}"
      "doing" -> "🪥🚿 Keep going · next check ${hhmm(s.optLong("stepDeadline"))}"
      else -> if (s.optLong("firstRingAt") > 0) "⏰ Proof alarm again at ${hhmm(s.optLong("nextRingAt"))}"
              else "🪥🚿 Morning proof by ${hhmm(s.optLong("deadline"))}"
    }
    try {
      ctx.getSystemService(NotificationManager::class.java)?.notify(NOTIF_ID, builder(ctx, CHANNEL_INFO)
        .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
        .setContentTitle(title)
        .setContentText("${checklist(s)} · tap to continue")
        .setOngoing(true).setOnlyAlertOnce(true)
        .setContentIntent(openIntent(ctx)).build())
    } catch (_: Exception) { }
  }

  /** Two minutes before the deadline (only if you haven't started). */
  fun warn(ctx: Context) {
    val s = active(ctx) ?: return
    if (s.optString("state") != "open" || s.optLong("firstRingAt") > 0) return
    channel(ctx)
    try {
      ctx.getSystemService(NotificationManager::class.java)?.notify(WARN_ID, builder(ctx)
        .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
        .setContentTitle("⏰ Proof alarm in 2 minutes")
        .setContentText("Start brushing now: scan your toothpaste to stop it ringing")
        .setCategory(Notification.CATEGORY_REMINDER).setAutoCancel(true)
        .setContentIntent(openIntent(ctx)).build())
    } catch (_: Exception) { }
  }
}
