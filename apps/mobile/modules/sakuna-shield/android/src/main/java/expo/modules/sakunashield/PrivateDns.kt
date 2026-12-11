package expo.modules.sakunashield

import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.provider.Settings
import org.json.JSONObject
import java.time.LocalDate

/**
 * The adult-site filter on the whole phone: Android's Private DNS with a family-filter host. Apps can read which host is in
 * use (LinkProperties, Android 9+) but can't change it, so Sakuna shows whether the filter is on and, while Strict Mode
 * is on, reminds you (at most every 30 minutes) when it has been switched off. Nothing leaves the phone.
 */
object PrivateDns {
  /** Known filtering hosts (adult content blocked). Others (plain DNS, ad blockers, custom NextDNS…) count as "not a filter". */
  val FILTERS = mapOf(
    "family-filter-dns.cleanbrowsing.org" to "CleanBrowsing Family",
    "adult-filter-dns.cleanbrowsing.org" to "CleanBrowsing Adult",
    "family.adguard-dns.com" to "AdGuard Family",
    "family.cloudflare-dns.com" to "Cloudflare for Families",
  )
  private const val PREFS = "sakuna_filter"
  private const val CHECK_MS = 60_000L
  private const val REMIND_MS = 30 * 60_000L
  private var lastCheckAt = 0L

  data class Status(val online: Boolean, val active: Boolean, val host: String, val filter: String?)

  fun status(ctx: Context): Status {
    val cm = ctx.getSystemService(ConnectivityManager::class.java)
    val net = try { cm?.activeNetwork } catch (_: Exception) { null }
    val lp = try { net?.let { cm?.getLinkProperties(it) } } catch (_: Exception) { null }
    var host = (lp?.privateDnsServerName ?: "").lowercase().trimEnd('.')
    if (host.isEmpty() && lp == null) {
      // Offline: the setting itself (readable on most phones; empty if not)
      host = try {
        if (Settings.Global.getString(ctx.contentResolver, "private_dns_mode") == "hostname")
          Settings.Global.getString(ctx.contentResolver, "private_dns_specifier")?.lowercase()?.trimEnd('.') ?: "" else ""
      } catch (_: Exception) { "" }
    }
    return Status(online = lp != null, active = lp?.isPrivateDnsActive == true || host.isNotEmpty(), host = host, filter = FILTERS[host])
  }

  fun statusJson(ctx: Context): String {
    val s = status(ctx)
    val p = prefs(ctx)
    return JSONObject().put("online", s.online).put("active", s.active).put("host", s.host).put("filter", s.filter ?: "")
      .put("on", s.filter != null).put("watch", p.getBoolean("watch", false))
      .put("offToday", if (p.getString("offDay", "") == LocalDate.now().toString()) p.getInt("offCount", 0) else 0).toString()
  }

  fun setWatch(ctx: Context, on: Boolean): String { prefs(ctx).edit().putBoolean("watch", on).apply(); return statusJson(ctx) }

  /**
   * Called by the Shield service as you switch apps. During Strict Mode with "remind me" on: if the phone is online and the
   * filter is off, show a reminder screen (at most every 30 minutes) and count it for today. Plain code, checked once a minute.
   */
  fun checkStrict(ctx: Context, now: Long) {
    if (now - lastCheckAt < CHECK_MS) return
    lastCheckAt = now
    val p = prefs(ctx)
    if (!p.getBoolean("watch", false) || !ShieldStore.strictActive(ctx, now)) return
    val s = status(ctx)
    if (!s.online || s.filter != null || now - p.getLong("lastWarnAt", 0L) < REMIND_MS) return
    val today = LocalDate.now().toString()
    val count = if (p.getString("offDay", "") == today) p.getInt("offCount", 0) else 0
    p.edit().putLong("lastWarnAt", now).putString("offDay", today).putInt("offCount", count + 1).apply()
    try {
      ctx.startActivity(Intent(ctx, BlockActivity::class.java)
        .putExtra(BlockActivity.EXTRA_REASON, "Your adult-site filter (Private DNS) is off. Strict Mode asks you to turn it back on: " +
          "Settings → Network & internet → Private DNS → ${if (s.host.isNotEmpty()) "pick a family filter host" else "Private DNS provider hostname"}.")
        .putExtra(BlockActivity.EXTRA_DNS, true)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP))
    } catch (_: Exception) { }
  }

  private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
}
