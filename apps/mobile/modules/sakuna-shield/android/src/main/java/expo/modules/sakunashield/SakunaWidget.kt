package expo.modules.sakunashield

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.RemoteViews
import org.json.JSONObject

/**
 * Home-screen widget "Sakuna today": the numbers the app saved the last time it was open (no background work, no
 * headless JS), and buttons that open Sakuna with a quick action (sakuna://quick/water, spend, ask).
 */
class SakunaWidget : AppWidgetProvider() {
  override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
    render(context, appWidgetManager, appWidgetIds)
  }

  companion object {
    private const val PREFS = "sakuna_widget"

    /** Called from JS with a small JSON object of display lines; redraws any widgets on the home screen. */
    fun save(ctx: Context, json: String) {
      val clean = try { JSONObject(json).toString() } catch (_: Exception) { return }
      ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("data", clean.take(4000)).apply()
      val mgr = AppWidgetManager.getInstance(ctx)
      val ids = mgr.getAppWidgetIds(ComponentName(ctx, SakunaWidget::class.java))
      if (ids.isNotEmpty()) render(ctx, mgr, ids)
    }

    fun count(ctx: Context): Int =
      AppWidgetManager.getInstance(ctx).getAppWidgetIds(ComponentName(ctx, SakunaWidget::class.java)).size

    /** An explicit intent to our own launcher activity carrying sakuna://quick/<what> (read by React Native's Linking). */
    fun quickIntent(ctx: Context, what: String): Intent? {
      val launch = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName) ?: return null
      launch.action = Intent.ACTION_VIEW
      launch.data = Uri.parse("sakuna://quick/$what")
      launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
      return launch
    }

    private fun pending(ctx: Context, what: String, code: Int): PendingIntent? {
      val i = quickIntent(ctx, what) ?: return null
      return PendingIntent.getActivity(ctx, code, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    fun render(ctx: Context, mgr: AppWidgetManager, ids: IntArray) {
      val d = try { JSONObject(ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("data", null) ?: "{}") } catch (_: Exception) { JSONObject() }
      for (id in ids) {
        val v = RemoteViews(ctx.packageName, R.layout.sakuna_widget)
        v.setTextViewText(R.id.sakuna_widget_title, d.optString("title", "Sakuna today"))
        v.setTextViewText(R.id.sakuna_widget_tasks, d.optString("tasks", "Open Sakuna once to fill this in"))
        v.setTextViewText(R.id.sakuna_widget_water, d.optString("water", ""))
        v.setTextViewText(R.id.sakuna_widget_money, d.optString("money", ""))
        v.setTextViewText(R.id.sakuna_widget_updated, d.optString("updated", ""))
        pending(ctx, "open", 7101)?.let { v.setOnClickPendingIntent(R.id.sakuna_widget_root, it) }
        pending(ctx, "water", 7102)?.let { v.setOnClickPendingIntent(R.id.sakuna_widget_btn_water, it) }
        pending(ctx, "spend", 7103)?.let { v.setOnClickPendingIntent(R.id.sakuna_widget_btn_spend, it) }
        pending(ctx, "ask", 7104)?.let { v.setOnClickPendingIntent(R.id.sakuna_widget_btn_ask, it) }
        mgr.updateAppWidget(id, v)
      }
    }
  }
}
