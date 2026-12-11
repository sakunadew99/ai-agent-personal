package expo.modules.sakunashield

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.RemoteViews
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/**
 * Home-screen widget "Sakuna today": the numbers the app saved the last time it was open (no background work, no
 * headless JS), and two rows of buttons:
 *  - one-tap ticks (💧 +250 ml, ⚡ exercise snack, 🧪 today's experiment) that are saved right here without opening the
 *    app; the app sends them to the server (each with its own id and time) the next time it opens;
 *  - buttons that open Sakuna with a quick action (sakuna://quick/spend, sounds, sos, ask, experiment).
 */
class SakunaWidget : AppWidgetProvider() {
  override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
    render(context, appWidgetManager, appWidgetIds)
  }

  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action == ACTION_TICK) {
      val what = intent.getStringExtra("what") ?: return
      if (what !in TICKS) return
      val n = addTick(context, what)
      val text = when (what) { "water" -> "💧 +250 ml saved"; "snack" -> "⚡ Exercise snack saved"; else -> "🧪 Experiment ticked" }
      Toast.makeText(context, if (n > 0) "$text · syncs when you open Sakuna" else "Too many taps waiting: open Sakuna once", Toast.LENGTH_SHORT).show()
      redraw(context)
      return
    }
    super.onReceive(context, intent)
  }

  companion object {
    private const val PREFS = "sakuna_widget"
    private const val ACTION_TICK = "expo.modules.sakunashield.WIDGET_TICK"
    private val TICKS = setOf("water", "snack", "experiment")
    private const val MAX_TICKS = 100

    /** Called from JS with a small JSON object of display lines; redraws any widgets on the home screen. */
    fun save(ctx: Context, json: String) {
      val clean = try { JSONObject(json).toString() } catch (_: Exception) { return }
      ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("data", clean.take(4000)).apply()
      redraw(ctx)
    }

    fun count(ctx: Context): Int =
      AppWidgetManager.getInstance(ctx).getAppWidgetIds(ComponentName(ctx, SakunaWidget::class.java)).size

    private fun redraw(ctx: Context) {
      val mgr = AppWidgetManager.getInstance(ctx)
      val ids = mgr.getAppWidgetIds(ComponentName(ctx, SakunaWidget::class.java))
      if (ids.isNotEmpty()) render(ctx, mgr, ids)
    }

    // ------------------------------------------------------------------ taps waiting to be sent
    private fun readTicks(ctx: Context): JSONArray =
      try { JSONArray(ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("ticks", null) ?: "[]") } catch (_: Exception) { JSONArray() }

    /** Saves one tap; returns how many are waiting, or 0 when the queue is full (the tap is not saved). */
    @Synchronized
    fun addTick(ctx: Context, what: String): Int {
      val arr = readTicks(ctx)
      if (arr.length() >= MAX_TICKS) return 0
      arr.put(JSONObject().put("id", UUID.randomUUID().toString()).put("what", what).put("at", System.currentTimeMillis()))
      ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("ticks", arr.toString()).apply()
      return arr.length()
    }

    /** JSON array of [{id, what, at}] for the app to send. */
    fun ticks(ctx: Context): String = readTicks(ctx).toString()

    /** The server took these ids (or they were too old): forget them and redraw. Returns how many are still waiting. */
    @Synchronized
    fun ack(ctx: Context, idsJson: String): Int {
      val gone = try { JSONArray(idsJson).let { a -> (0 until a.length()).map { a.optString(it) }.toSet() } } catch (_: Exception) { emptySet() }
      val arr = readTicks(ctx)
      val keep = JSONArray()
      for (i in 0 until arr.length()) { val t = arr.optJSONObject(i) ?: continue; if (t.optString("id") !in gone) keep.put(t) }
      ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("ticks", keep.toString()).apply()
      redraw(ctx)
      return keep.length()
    }

    private fun waiting(ctx: Context): Map<String, Int> {
      val arr = readTicks(ctx)
      val out = HashMap<String, Int>()
      for (i in 0 until arr.length()) { val w = arr.optJSONObject(i)?.optString("what") ?: continue; out[w] = (out[w] ?: 0) + 1 }
      return out
    }

    // ------------------------------------------------------------------ buttons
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

    private fun tickIntent(ctx: Context, what: String, code: Int): PendingIntent {
      val i = Intent(ctx, SakunaWidget::class.java).setAction(ACTION_TICK).putExtra("what", what)
      return PendingIntent.getBroadcast(ctx, code, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    private fun num(n: Int): String = String.format(java.util.Locale.US, "%,d", n)

    fun render(ctx: Context, mgr: AppWidgetManager, ids: IntArray) {
      val d = try { JSONObject(ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("data", null) ?: "{}") } catch (_: Exception) { JSONObject() }
      val w = waiting(ctx)
      val pend = w.values.sum()
      // Numbers include taps that haven't reached the server yet, so a tap shows at once.
      val waterLine = if (d.has("water_ml") && d.has("water_target"))
        "💧 ${num(d.optInt("water_ml") + 250 * (w["water"] ?: 0))} / ${num(d.optInt("water_target"))} ml" else d.optString("water", "")
      val snacks = d.optInt("snacks", -1)
      val snackLine = if (snacks >= 0) "  ·  ⚡ ${snacks + (w["snack"] ?: 0)}/${d.optInt("snack_target", 3)}" else ""
      val exp = d.optString("exp", "")
      val expDone = d.optBoolean("exp_done", false) || (w["experiment"] ?: 0) > 0
      for (id in ids) {
        val v = RemoteViews(ctx.packageName, R.layout.sakuna_widget)
        v.setTextViewText(R.id.sakuna_widget_title, d.optString("title", "Sakuna today"))
        v.setTextViewText(R.id.sakuna_widget_tasks, d.optString("tasks", "Open Sakuna once to fill this in"))
        v.setTextViewText(R.id.sakuna_widget_water, waterLine + snackLine)
        v.setTextViewText(R.id.sakuna_widget_money, d.optString("money", ""))
        v.setTextViewText(R.id.sakuna_widget_updated,
          if (pend > 0) "⏳ $pend tap${if (pend == 1) "" else "s"} saved · syncs when you open Sakuna" else d.optString("updated", ""))
        v.setTextViewText(R.id.sakuna_widget_btn_exp, if (exp.isEmpty()) "🧪 Start" else if (expDone) "🧪 ✓" else "🧪 Tick")
        pending(ctx, "open", 7101)?.let { v.setOnClickPendingIntent(R.id.sakuna_widget_root, it) }
        v.setOnClickPendingIntent(R.id.sakuna_widget_btn_water, tickIntent(ctx, "water", 7111))
        v.setOnClickPendingIntent(R.id.sakuna_widget_btn_snack, tickIntent(ctx, "snack", 7112))
        if (exp.isEmpty()) pending(ctx, "experiment", 7105)?.let { v.setOnClickPendingIntent(R.id.sakuna_widget_btn_exp, it) }
        else v.setOnClickPendingIntent(R.id.sakuna_widget_btn_exp, tickIntent(ctx, "experiment", 7113))
        pending(ctx, "spend", 7103)?.let { v.setOnClickPendingIntent(R.id.sakuna_widget_btn_spend, it) }
        pending(ctx, "sounds", 7106)?.let { v.setOnClickPendingIntent(R.id.sakuna_widget_btn_sounds, it) }
        pending(ctx, "sos", 7107)?.let { v.setOnClickPendingIntent(R.id.sakuna_widget_btn_sos, it) }
        pending(ctx, "ask", 7104)?.let { v.setOnClickPendingIntent(R.id.sakuna_widget_btn_ask, it) }
        mgr.updateAppWidget(id, v)
      }
    }
  }
}
