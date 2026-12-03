package expo.modules.sakunashield

import android.content.Context
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.drawable.Icon
import org.json.JSONArray

/** Long-press the app icon: quick actions (dynamic shortcuts) that open Sakuna with sakuna://quick/<id>. */
object Shortcuts {
  private val ID = Regex("[a-z_]{2,20}")

  /** json = [{"id":"water","label":"💧 +250 ml water"}, …]; returns how many were set. */
  fun set(ctx: Context, json: String): Int {
    val sm = ctx.getSystemService(ShortcutManager::class.java) ?: return 0
    val arr = try { JSONArray(json) } catch (_: Exception) { return 0 }
    val max = minOf(4, sm.maxShortcutCountPerActivity)
    val out = ArrayList<ShortcutInfo>()
    for (k in 0 until arr.length()) {
      if (out.size >= max) break
      val o = arr.optJSONObject(k) ?: continue
      val id = o.optString("id"); val label = o.optString("label").trim()
      if (!ID.matches(id) || label.isEmpty()) continue
      val intent = SakunaWidget.quickIntent(ctx, id) ?: continue
      out.add(ShortcutInfo.Builder(ctx, "sakuna_$id")
        .setShortLabel(label.take(25)).setLongLabel(label.take(45))
        .setIcon(Icon.createWithResource(ctx, ctx.applicationInfo.icon))
        .setIntent(intent).setRank(k).build())
    }
    sm.dynamicShortcuts = out
    return out.size
  }
}
