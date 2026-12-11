package expo.modules.sakunaalarm

import android.content.Context
import android.content.SharedPreferences
import android.os.UserManager
import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate
import java.util.UUID

/**
 * One alarm. Everything the ringing screen needs is here, on the phone, so alarms ring and challenges work offline
 * and without the app's JavaScript, the server or the AI.
 */
data class Alarm(
  val id: String,
  val hour: Int,
  val minute: Int,
  val days: List<Int>,          // 1 = Monday … 7 = Sunday; empty = once
  val enabled: Boolean,
  val label: String,
  val wake: String,             // standard | sunrise | gentle
  val windowMinutes: Int,       // smart wake window before the time (0 = off)
  val steps: List<String>,      // dismiss steps in order: math, walk, shake, voice, qr, photo, squats, pushups, bath; or ["random"]
  val mathCount: Int,
  val walkSteps: Int,
  val reps: Int,
  val shakes: Int,
  val bathMinutes: Int,
  val snoozeMax: Int,
  val snoozeMinutes: Int,
  val guardMinutes: Int,        // stay-awake guard after dismissing (0 = off)
  val speak: Boolean,           // read the morning message / briefing aloud
  val randomPool: List<String>, // what "random" picks from (empty = everything that is set up)
  val proof: Boolean,           // morning proof: brush / bath / towel by a deadline, or the proof alarm rings
  val proofMinutes: Int,        // that deadline, in minutes after this alarm is turned off
  val proofSteps: List<String>, // brush, bath, towel (in this order)
  val quiet: Boolean,           // shared room (bodim): vibration + screen flash, volume cap, earphones first
  val sound: String = "default",  // default (the phone's alarm tone) | a built-in melody (Melodies.NAMES) | tone (toneUri)
  val toneUri: String = "",       // a ringtone picked from the phone's own alarm tones
  val toneName: String = "",
  val skipDate: String = "",      // yyyy-MM-dd: this one ring is skipped (holiday, day off)
  val resumeOn: String = "",      // yyyy-MM-dd: paused, rings again from this date
) {
  fun toJson(): JSONObject = JSONObject()
    .put("id", id).put("hour", hour).put("minute", minute).put("days", JSONArray(days)).put("enabled", enabled)
    .put("label", label).put("wake", wake).put("windowMinutes", windowMinutes).put("steps", JSONArray(steps))
    .put("mathCount", mathCount).put("walkSteps", walkSteps).put("reps", reps).put("shakes", shakes)
    .put("bathMinutes", bathMinutes).put("snoozeMax", snoozeMax).put("snoozeMinutes", snoozeMinutes)
    .put("guardMinutes", guardMinutes).put("speak", speak)
    .put("randomPool", JSONArray(randomPool)).put("proof", proof).put("proofMinutes", proofMinutes)
    .put("proofSteps", JSONArray(proofSteps)).put("quiet", quiet)
    .put("sound", sound).put("toneUri", toneUri).put("toneName", toneName).put("skipDate", skipDate).put("resumeOn", resumeOn)

  companion object {
    val STEPS = setOf("math", "walk", "shake", "voice", "qr", "photo", "squats", "pushups", "bath", "random")
    val CAMERA_STEPS = setOf("qr", "photo", "squats", "pushups", "bath")
    val POOL = setOf("math", "walk", "shake", "voice", "squats", "pushups", "qr", "photo")
    val PROOF_STEPS = listOf("brush", "bath", "towel")

    private fun strings(o: JSONObject, key: String): List<String> =
      o.optJSONArray(key)?.let { a -> (0 until a.length()).map { a.optString(it) } } ?: emptyList()
    private val WAKES = setOf("standard", "sunrise", "gentle")
    private val DATE = Regex("\\d{4}-\\d{2}-\\d{2}")
    private fun date(o: JSONObject, key: String): String = o.optString(key).takeIf { DATE.matches(it) } ?: ""

    /** Parse + validate (clamps numbers into safe ranges). Returns null with a reason in [error]. */
    fun fromJson(o: JSONObject, error: (String) -> Unit = {}): Alarm? {
      val hour = o.optInt("hour", -1); val minute = o.optInt("minute", -1)
      if (hour !in 0..23 || minute !in 0..59) { error("Pick a valid time."); return null }
      val days = o.optJSONArray("days")?.let { a -> (0 until a.length()).map { a.optInt(it) }.filter { it in 1..7 }.distinct().sorted() } ?: emptyList()
      var steps = o.optJSONArray("steps")?.let { a -> (0 until a.length()).map { a.optString(it) }.filter { it in STEPS } } ?: emptyList()
      if (steps.contains("random")) steps = listOf("random")
      if (steps.isEmpty()) steps = listOf("math")
      return Alarm(
        id = o.optString("id").ifBlank { UUID.randomUUID().toString() }.take(64),
        hour = hour, minute = minute, days = days,
        enabled = o.optBoolean("enabled", true),
        label = o.optString("label").take(60),
        wake = o.optString("wake").takeIf { it in WAKES } ?: "standard",
        windowMinutes = o.optInt("windowMinutes", 0).coerceIn(0, 45),
        steps = steps.take(3),
        mathCount = o.optInt("mathCount", 3).coerceIn(1, 10),
        walkSteps = o.optInt("walkSteps", 30).coerceIn(10, 500),
        reps = o.optInt("reps", 10).coerceIn(3, 50),
        shakes = o.optInt("shakes", 30).coerceIn(10, 200),
        bathMinutes = o.optInt("bathMinutes", 10).coerceIn(3, 40),
        snoozeMax = o.optInt("snoozeMax", 2).coerceIn(0, 5),
        snoozeMinutes = o.optInt("snoozeMinutes", 9).coerceIn(3, 15),
        guardMinutes = o.optInt("guardMinutes", 20).coerceIn(0, 60),
        speak = o.optBoolean("speak", true),
        randomPool = strings(o, "randomPool").filter { it in POOL }.distinct(),
        proof = o.optBoolean("proof", false),
        proofMinutes = o.optInt("proofMinutes", 25).coerceIn(10, 90),
        proofSteps = strings(o, "proofSteps").let { want -> PROOF_STEPS.filter { it in want } }.ifEmpty { PROOF_STEPS },
        quiet = o.optBoolean("quiet", false),
        sound = o.optString("sound").let { s -> if (s == "tone" || s in Melodies.NAMES) s else "default" }
          .let { s -> if (s == "tone" && !o.optString("toneUri").startsWith("content://")) "default" else s },
        toneUri = o.optString("toneUri").takeIf { it.startsWith("content://") }?.take(500) ?: "",
        toneName = o.optString("toneName").take(60),
        skipDate = date(o, "skipDate"),
        resumeOn = date(o, "resumeOn"),
      )
    }
  }
}

object AlarmStore {
  private const val PREFS = "sakuna_alarm"
  private const val BOOT_PREFS = "sakuna_alarm_boot"
  private const val MAX_ALARMS = 20

  /**
   * False only between a restart and the first unlock (Direct Boot). Normal app storage is still locked then, so alarms
   * ring from a copy of the alarm list kept in device-protected storage ([boot]).
   */
  fun unlocked(ctx: Context): Boolean = ctx.getSystemService(UserManager::class.java)?.isUserUnlocked != false

  /**
   * Device-protected storage: readable before the first unlock after a restart. It only holds what ringing needs: a copy
   * of the alarm list, the ringing session, today's "already woken" marks, and wake events logged before the unlock
   * (moved to normal storage by [syncBoot]). Codes, photos, prints and the morning message stay in normal storage.
   */
  fun boot(ctx: Context): SharedPreferences = ctx.createDeviceProtectedStorageContext().getSharedPreferences(BOOT_PREFS, Context.MODE_PRIVATE)

  fun prefs(ctx: Context): SharedPreferences = if (unlocked(ctx)) ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE) else boot(ctx)

  /**
   * After an unlock: bring back what happened while the phone was locked (wake events, a one-time alarm switched off
   * after ringing), then refresh the locked-storage copy of the alarm list. Safe to call often; does nothing while locked.
   */
  fun syncBoot(ctx: Context) {
    if (!unlocked(ctx)) return
    val b = boot(ctx)
    val main = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val e = main.edit()
    if (b.getBoolean("alarms_changed", false)) b.getString("alarms", null)?.let { e.putString("alarms", it) }
    val locked = try { JSONArray(b.getString("events", "[]")) } catch (_: Exception) { JSONArray() }
    if (locked.length() > 0) {
      val all = try { JSONArray(main.getString("events", "[]")) } catch (_: Exception) { JSONArray() }
      for (i in 0 until locked.length()) all.put(locked.get(i))
      val keep = JSONArray()
      for (i in maxOf(0, all.length() - 200) until all.length()) keep.put(all.get(i))
      e.putString("events", keep.toString())
    }
    e.apply()
    b.edit().remove("alarms_changed").remove("events").putString("alarms", main.getString("alarms", "[]")).apply()
  }

  // ---------------------------------------------------------------- alarms

  fun alarms(ctx: Context): List<Alarm> {
    val arr = try { JSONArray(prefs(ctx).getString("alarms", "[]")) } catch (_: Exception) { JSONArray() }
    return (0 until arr.length()).mapNotNull { arr.optJSONObject(it)?.let { o -> Alarm.fromJson(o) } }
  }

  fun get(ctx: Context, id: String?): Alarm? = alarms(ctx).firstOrNull { it.id == id }

  fun alarmsJson(ctx: Context): String = JSONArray(alarms(ctx).map { it.toJson() }).toString()

  private fun write(ctx: Context, list: List<Alarm>) {
    val json = JSONArray(list.map { it.toJson() }).toString()
    if (unlocked(ctx)) {
      prefs(ctx).edit().putString("alarms", json).apply()
      boot(ctx).edit().putString("alarms", json).apply()                          // the copy that rings before the first unlock
    } else boot(ctx).edit().putString("alarms", json).putBoolean("alarms_changed", true).apply()   // copied back by syncBoot
  }

  private fun update(ctx: Context, id: String, change: (Alarm) -> Alarm) { write(ctx, alarms(ctx).map { if (it.id == id) change(it) else it }) }

  /** Skip the next ring of a repeating alarm (on = true), or undo the skip. Returns the skipped date, or "". */
  fun skipNext(ctx: Context, id: String, on: Boolean): String {
    val a = get(ctx, id) ?: return ""
    if (!on) { update(ctx, id) { it.copy(skipDate = "") }; return "" }
    val day = AlarmScheduler.nextTime(a.copy(skipDate = ""))?.toLocalDate()?.toString() ?: return ""
    update(ctx, id) { it.copy(skipDate = day) }
    return day
  }

  /** Pause until a date (it rings again from that date), or "" to resume now. */
  fun pauseUntil(ctx: Context, id: String, date: String) {
    val d = date.takeIf { Regex("\\d{4}-\\d{2}-\\d{2}").matches(it) } ?: ""
    update(ctx, id) { it.copy(resumeOn = d) }
  }

  /** Add or replace one alarm from JSON. Returns an error message, or null when saved. */
  fun saveJson(ctx: Context, json: String): String? {
    var why: String? = null
    val o = try { JSONObject(json) } catch (_: Exception) { return "That alarm couldn't be read." }
    val alarm = Alarm.fromJson(o) { why = it } ?: return why ?: "That alarm couldn't be read."
    val list = alarms(ctx).filter { it.id != alarm.id }
    if (list.size >= MAX_ALARMS) return "You can have up to $MAX_ALARMS alarms."
    write(ctx, list + alarm)
    return null
  }

  fun setEnabled(ctx: Context, id: String, on: Boolean) = update(ctx, id) { it.copy(enabled = on) }

  fun delete(ctx: Context, id: String) { write(ctx, alarms(ctx).filter { it.id != id }) }

  // ---------------------------------------------------------------- setup: your QR / barcode codes and photo object

  fun setupJson(ctx: Context): String {
    val p = prefs(ctx)
    return JSONObject().put("qr1", p.getString("qr1", "") ?: "").put("qr2", p.getString("qr2", "") ?: "")
      .put("photoLabels", JSONArray((p.getString("photoLabels", "") ?: "").split('|').filter { it.isNotBlank() }))
      .put("photoName", p.getString("photoName", "") ?: "")
      .put("paste", p.getString("paste", "") ?: "").put("soap", p.getString("soap", "") ?: "")
      .put("towel", towelPrint(ctx) != null).put("water", waterPrint(ctx) != null)
      .put("keepPhotos", p.getBoolean("keepPhotos", false)).toString()
  }

  fun qr(ctx: Context, slot: String): String = prefs(ctx).getString(slot, "") ?: ""
  fun photoLabels(ctx: Context): List<String> = (prefs(ctx).getString("photoLabels", "") ?: "").split('|').filter { it.isNotBlank() }
  fun saveQr(ctx: Context, slot: String, value: String) { prefs(ctx).edit().putString(slot, value.take(500)).apply() }
  fun savePhoto(ctx: Context, labels: List<String>, name: String) {
    prefs(ctx).edit().putString("photoLabels", labels.take(5).joinToString("|")).putString("photoName", name.take(60)).apply()
  }
  fun clearSetup(ctx: Context, what: String) {
    val e = prefs(ctx).edit()
    when (what) {
      "qr1", "qr2", "paste", "soap" -> e.remove(what)
      "photo" -> e.remove("photoLabels").remove("photoName")
      "towel" -> e.remove("towelPrint")
      "water" -> e.remove("waterPrint").remove("waterLevel")
    }
    e.apply()
  }

  // Morning proof setup: numbers only (a colour histogram of your towel, the sound shape of your shower), never pictures or audio.
  private fun floats(s: String?): FloatArray? =
    s?.split(',')?.mapNotNull { it.toFloatOrNull() }?.takeIf { it.isNotEmpty() }?.toFloatArray()
  fun towelPrint(ctx: Context): FloatArray? = floats(prefs(ctx).getString("towelPrint", null))
  fun saveTowelPrint(ctx: Context, h: FloatArray) { prefs(ctx).edit().putString("towelPrint", h.joinToString(",")).apply() }
  fun waterPrint(ctx: Context): FloatArray? = floats(prefs(ctx).getString("waterPrint", null))
  fun waterLevel(ctx: Context): Float = prefs(ctx).getFloat("waterLevel", -60f)
  fun saveWaterPrint(ctx: Context, v: FloatArray, levelDb: Float) {
    prefs(ctx).edit().putString("waterPrint", v.joinToString(",")).putFloat("waterLevel", levelDb).apply()
  }
  fun keepPhotos(ctx: Context): Boolean = prefs(ctx).getBoolean("keepPhotos", false)
  fun setKeepPhotos(ctx: Context, on: Boolean) { prefs(ctx).edit().putBoolean("keepPhotos", on).apply() }

  // ---------------------------------------------------------------- today's morning proof (see Proof.kt)

  fun proof(ctx: Context): JSONObject? = prefs(ctx).getString("proof", null)?.let { try { JSONObject(it) } catch (_: Exception) { null } }
  fun saveProof(ctx: Context, s: JSONObject?) {
    if (s == null) prefs(ctx).edit().remove("proof").apply() else prefs(ctx).edit().putString("proof", s.toString()).apply()
  }

  // ---------------------------------------------------------------- the ringing session (survives the app being killed)

  // Kept in device-protected storage, so a ring that starts before the first unlock carries on after you unlock.
  fun session(ctx: Context): JSONObject? = boot(ctx).getString("session", null)?.let { try { JSONObject(it) } catch (_: Exception) { null } }
  fun saveSession(ctx: Context, s: JSONObject?) {
    if (s == null) boot(ctx).edit().remove("session").apply() else boot(ctx).edit().putString("session", s.toString()).apply()
  }

  /** Today (local date) for an alarm that has already been woken up: the smart window must not ring it again. */
  fun markDone(ctx: Context, alarmId: String) { boot(ctx).edit().putString("done_$alarmId", LocalDate.now().toString()).apply() }
  fun doneToday(ctx: Context, alarmId: String): Boolean = boot(ctx).getString("done_$alarmId", "") == LocalDate.now().toString()

  // ---------------------------------------------------------------- wake log (read by the app for streaks and the weekly coach)

  fun addEvent(ctx: Context, e: JSONObject) {
    val arr = try { JSONArray(prefs(ctx).getString("events", "[]")) } catch (_: Exception) { JSONArray() }
    arr.put(e.put("at", System.currentTimeMillis()))
    val keep = JSONArray()
    val from = maxOf(0, arr.length() - 200)
    for (i in from until arr.length()) keep.put(arr.get(i))
    prefs(ctx).edit().putString("events", keep.toString()).apply()
  }

  fun eventsJson(ctx: Context): String { syncBoot(ctx); return prefs(ctx).getString("events", "[]") ?: "[]" }

  // ---------------------------------------------------------------- evening extras: the morning message and briefing for one date

  fun setExtras(ctx: Context, json: String): String? {
    val o = try { JSONObject(json) } catch (_: Exception) { return "Couldn't read the morning message." }
    val date = o.optString("date")
    if (!Regex("\\d{4}-\\d{2}-\\d{2}").matches(date)) return "The morning message needs a date."
    prefs(ctx).edit().putString("extras_$date", o.toString().take(20_000)).apply()
    // keep only the last few days
    val all = prefs(ctx).all.keys.filter { it.startsWith("extras_") }.sorted()
    if (all.size > 4) prefs(ctx).edit().apply { all.dropLast(4).forEach { remove(it) } }.apply()
    return null
  }

  fun extras(ctx: Context, date: LocalDate = LocalDate.now()): JSONObject? =
    prefs(ctx).getString("extras_$date", null)?.let { try { JSONObject(it) } catch (_: Exception) { null } }
}
