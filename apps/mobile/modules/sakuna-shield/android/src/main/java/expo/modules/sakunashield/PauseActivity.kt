package expo.modules.sakunashield

import android.animation.ObjectAnimator
import android.animation.PropertyValuesHolder
import android.animation.ValueAnimator
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.animation.AccelerateDecelerateInterpolator
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView

/**
 * "Pause before opening": one slow breath (about 5 seconds) over a distracting app, then a choice:
 * "Not now" (home screen) or "Open anyway" (the app is let through for ShieldStore.PASS_MINUTES).
 * A short pause like this cut app openings by 57% in a field study (Grüning et al. 2023, PNAS). Nothing leaves the phone.
 */
class PauseActivity : Activity() {
  private val handler = Handler(Looper.getMainLooper())
  private var pkg = ""
  private var breath: ObjectAnimator? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    pkg = intent.getStringExtra(EXTRA_PKG) ?: run { finish(); return }
    val listName = intent.getStringExtra(EXTRA_LIST) ?: "Pause"
    val label = try {
      packageManager.getApplicationLabel(packageManager.getApplicationInfo(pkg, 0)).toString()
    } catch (_: PackageManager.NameNotFoundException) { "this app" }
    val density = resources.displayMetrics.density
    fun dp(value: Int) = (value * density).toInt()
    val green = Color.parseColor("#39D98A")

    val root = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER
      setBackgroundColor(Color.parseColor("#0D1110"))
      setPadding(dp(32), dp(48), dp(32), dp(48))
    }
    val circleBox = FrameLayout(this).apply { layoutParams = LinearLayout.LayoutParams(dp(200), dp(200)).apply { bottomMargin = dp(28) } }
    val circle = View(this).apply {
      background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(Color.parseColor("#3339D98A")); setStroke(dp(2), green) }
      layoutParams = FrameLayout.LayoutParams(dp(200), dp(200))
      scaleX = 0.55f; scaleY = 0.55f
    }
    val cue = TextView(this).apply {
      text = "Breathe in…"
      textSize = 18f
      typeface = Typeface.DEFAULT_BOLD
      gravity = Gravity.CENTER
      setTextColor(Color.parseColor("#EDF4EF"))
      layoutParams = FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT)
    }
    circleBox.addView(circle)
    circleBox.addView(cue)

    val title = TextView(this).apply {
      text = "One breath first"
      textSize = 26f
      typeface = Typeface.DEFAULT_BOLD
      gravity = Gravity.CENTER
      setTextColor(Color.parseColor("#EDF4EF"))
    }
    val opens = ShieldStore.opensToday(this, pkg)
    val message = TextView(this).apply {
      text = "You're opening $label." + if (opens > 0) "\nOpened $opens× today after a pause." else ""
      textSize = 16f
      gravity = Gravity.CENTER
      setTextColor(Color.parseColor("#AAB8AF"))
      setPadding(0, dp(12), 0, dp(28))
    }
    val notNow = Button(this).apply {
      text = "Not now"
      isAllCaps = false
      textSize = 16f
      setTextColor(Color.parseColor("#082316"))
      background = GradientDrawable().apply { cornerRadius = dp(14).toFloat(); setColor(green) }
      setPadding(dp(24), dp(14), dp(24), dp(14))
      layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(12) }
      setOnClickListener { notNow() }
    }
    val openAnyway = Button(this).apply {
      text = "Open $label anyway (${ShieldStore.PASS_MINUTES} min)"
      isAllCaps = false
      textSize = 15f
      setTextColor(Color.parseColor("#EDF4EF"))
      background = GradientDrawable().apply { cornerRadius = dp(14).toFloat(); setColor(Color.TRANSPARENT); setStroke(dp(1), Color.parseColor("#3A4A42")) }
      setPadding(dp(24), dp(14), dp(24), dp(14))
      layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT)
      visibility = View.INVISIBLE      // appears after the breath, so the pause is real
      setOnClickListener { openAnyway() }
    }
    val from = TextView(this).apply {
      text = "“$listName” · Sakuna Shield"
      textSize = 13f
      gravity = Gravity.CENTER
      setTextColor(green)
      setPadding(0, dp(20), 0, 0)
    }

    root.addView(circleBox)
    root.addView(title)
    root.addView(message)
    root.addView(notNow)
    root.addView(openAnyway)
    root.addView(from)
    setContentView(root)

    // 2.5 s in, 2.5 s out; then the choice
    breath = ObjectAnimator.ofPropertyValuesHolder(circle, PropertyValuesHolder.ofFloat("scaleX", 0.55f, 1f), PropertyValuesHolder.ofFloat("scaleY", 0.55f, 1f)).apply {
      duration = 2500
      repeatCount = 1
      repeatMode = ValueAnimator.REVERSE
      interpolator = AccelerateDecelerateInterpolator()
      start()
    }
    handler.postDelayed({ cue.text = "…and out" }, 2500)
    handler.postDelayed({
      cue.text = "Still want to?"
      title.text = "Do you still want to open $label?"
      openAnyway.visibility = View.VISIBLE
    }, 5000)
  }

  override fun onDestroy() {
    handler.removeCallbacksAndMessages(null)
    breath?.cancel()
    super.onDestroy()
  }

  @Deprecated("Back means not now")
  override fun onBackPressed() {
    notNow()
  }

  private fun notNow() {
    ShieldStore.countPause(this, "skipped")
    startActivity(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    finish()
  }

  private fun openAnyway() {
    ShieldStore.grantPass(this, pkg)
    ShieldStore.countPause(this, "opened", pkg)
    packageManager.getLaunchIntentForPackage(pkg)?.let { startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    finish()
  }

  companion object {
    const val EXTRA_PKG = "pkg"
    const val EXTRA_LIST = "list"
  }
}
