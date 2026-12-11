package expo.modules.sakunashield

import android.app.Notification
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/**
 * Bank alerts -> expenses, kept on this phone until you confirm each one.
 * Runs only after you turn on Notification access for Sakuna, and reads only the apps you picked (your bank's app or
 * your SMS app). A notification is kept only when it mentions an amount (Rs / LKR / USD …); one-time codes are never
 * kept. Nothing is sent anywhere from here: the app shows the list, and an expense is saved only when you tap ✓.
 */
class BankAlertListener : NotificationListenerService() {
  override fun onNotificationPosted(sbn: StatusBarNotification?) {
    val s = sbn ?: return
    try { BankAlerts.capture(applicationContext, s.packageName, s.notification, s.postTime) } catch (_: Exception) { }
  }
}

object BankAlerts {
  private const val PREFS = "sakuna_bank_alerts"
  private const val MAX = 60
  private val PKG = Regex("^[A-Za-z0-9_.]{3,200}$")
  private val MONEY = Regex("(?i)(\\b(?:rs|lkr|usd|inr|eur|gbp|aud)\\.?\\s?[0-9]|\\$\\s?[0-9]|[0-9][0-9,]*(?:\\.[0-9]{1,2})?\\s?(?:lkr|rs)\\b)")
  private val SECRET = Regex("(?i)(\\botp\\b|one[- ]?time|verification code|security code|passcode|\\bcvv\\b|do not share)")

  private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  fun apps(ctx: Context): Set<String> = try {
    val a = JSONArray(prefs(ctx).getString("apps", null) ?: "[]")
    (0 until a.length()).map { a.optString(it) }.filter { PKG.matches(it) }.toSet()
  } catch (_: Exception) { emptySet() }

  /** Which apps to read (package names, max 20). Returns the saved list as JSON. */
  fun setApps(ctx: Context, json: String): String {
    val list = try { JSONArray(json).let { a -> (0 until a.length()).map { a.optString(it) } } } catch (_: Exception) { emptyList() }
    val clean = list.filter { PKG.matches(it) && it != ctx.packageName }.distinct().take(20)
    prefs(ctx).edit().putString("apps", JSONArray(clean).toString()).apply()
    return JSONArray(clean).toString()
  }

  fun enabled(ctx: Context): Boolean {
    val flat = Settings.Secure.getString(ctx.contentResolver, "enabled_notification_listeners") ?: return false
    val me = ComponentName(ctx, BankAlertListener::class.java)
    return flat.split(":").any { ComponentName.unflattenFromString(it) == me }
  }

  fun openSettings(ctx: Context) {
    ctx.startActivity(Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
  }

  private fun read(ctx: Context): JSONArray = try { JSONArray(prefs(ctx).getString("items", null) ?: "[]") } catch (_: Exception) { JSONArray() }

  @Synchronized
  fun capture(ctx: Context, pkg: String, n: Notification?, at: Long) {
    if (n == null || pkg !in apps(ctx)) return
    if (n.flags and Notification.FLAG_GROUP_SUMMARY != 0) return
    val ex = n.extras ?: return
    val title = ex.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()
    val text = (ex.getCharSequence(Notification.EXTRA_BIG_TEXT) ?: ex.getCharSequence(Notification.EXTRA_TEXT))?.toString().orEmpty()
    val body = text.trim()
    if (body.length < 8 || !MONEY.containsMatchIn(body) || SECRET.containsMatchIn(body) || SECRET.containsMatchIn(title)) return
    val items = read(ctx)
    // The same alert is often posted twice (update, or SMS app + bank app): keep one.
    for (i in 0 until items.length()) {
      val o = items.optJSONObject(i) ?: continue
      if (o.optString("text") == body.take(400) && kotlin.math.abs(o.optLong("at") - at) < 30 * 60_000L) return
    }
    val label = try { ctx.packageManager.getApplicationLabel(ctx.packageManager.getApplicationInfo(pkg, 0)).toString() } catch (_: Exception) { pkg }
    items.put(JSONObject().put("id", UUID.randomUUID().toString()).put("pkg", pkg).put("app", label.take(60))
      .put("title", title.take(80)).put("text", body.take(400)).put("at", at))
    val keep = JSONArray()
    for (i in maxOf(0, items.length() - MAX) until items.length()) keep.put(items.get(i))
    prefs(ctx).edit().putString("items", keep.toString()).apply()
  }

  /** Waiting alerts, newest last: [{id, pkg, app, title, text, at}] */
  fun list(ctx: Context): String = read(ctx).toString()

  /** Forget these ids (added as an expense, or ignored). Returns how many are still waiting. */
  @Synchronized
  fun dismiss(ctx: Context, idsJson: String): Int {
    val gone = try { JSONArray(idsJson).let { a -> (0 until a.length()).map { a.optString(it) }.toSet() } } catch (_: Exception) { emptySet() }
    val items = read(ctx)
    val keep = JSONArray()
    for (i in 0 until items.length()) { val o = items.optJSONObject(i) ?: continue; if (o.optString("id") !in gone) keep.put(o) }
    prefs(ctx).edit().putString("items", keep.toString()).apply()
    return keep.length()
  }
}
