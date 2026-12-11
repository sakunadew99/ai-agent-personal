package expo.modules.sakunaalarm

import android.Manifest
import android.app.NotificationManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.hardware.Sensor
import android.hardware.SensorManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.speech.SpeechRecognizer
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** JS bridge for the smart wake alarm: alarms, setup (codes / photo object / proof kit), phone settings checklist, wake log,
 *  extras, and today's morning proof (state, open the proof screen, optional proof photos). */
class SakunaAlarmModule : Module() {
  private val ctx: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private fun fail(message: String?) {
    if (message != null) throw CodedException("ERR_ALARM", message, null)
  }

  override fun definition() = ModuleDefinition {
    Name("SakunaAlarm")

    Function("getAlarms") { AlarmStore.syncBoot(ctx); AlarmStore.alarmsJson(ctx) }
    Function("saveAlarm") { json: String -> fail(AlarmStore.saveJson(ctx, json)); AlarmScheduler.scheduleAll(ctx); AlarmStore.alarmsJson(ctx) }
    Function("setEnabled") { id: String, on: Boolean ->
      AlarmStore.setEnabled(ctx, id, on)
      if (on) AlarmStore.get(ctx, id)?.let { AlarmScheduler.schedule(ctx, it) } else AlarmScheduler.cancel(ctx, id)
      AlarmStore.alarmsJson(ctx)
    }
    Function("deleteAlarm") { id: String -> AlarmScheduler.cancel(ctx, id); AlarmStore.delete(ctx, id); AlarmStore.alarmsJson(ctx) }
    Function("testAlarm") { id: String, seconds: Int ->
      if (AlarmStore.get(ctx, id) == null) fail("Save the alarm first.")
      AlarmScheduler.test(ctx, id, seconds); true
    }
    Function("getStatus") { status() }

    // Skip the next ring (holiday, day off) or pause until a date; sounds: the phone's alarm tones and a short preview
    Function("skipNext") { id: String, on: Boolean ->
      if (AlarmStore.get(ctx, id) == null) fail("Save the alarm first.")
      AlarmStore.skipNext(ctx, id, on); AlarmStore.get(ctx, id)?.let { AlarmScheduler.schedule(ctx, it) }; AlarmStore.alarmsJson(ctx)
    }
    Function("pauseUntil") { id: String, date: String ->
      if (AlarmStore.get(ctx, id) == null) fail("Save the alarm first.")
      AlarmStore.pauseUntil(ctx, id, date); AlarmStore.get(ctx, id)?.let { AlarmScheduler.schedule(ctx, it) }; AlarmStore.alarmsJson(ctx)
    }
    Function("nextRing") { id: String -> AlarmStore.get(ctx, id)?.let { AlarmScheduler.nextTime(it)?.toLocalDateTime()?.toString() } ?: "" }
    Function("alarmTones") { Tones.alarmTonesJson(ctx) }
    Function("previewSound") { sound: String, uri: String -> Tones.preview(ctx, sound, uri); true }
    Function("stopPreview") { Tones.stop(); true }

    Function("getSetup") { AlarmStore.setupJson(ctx) }
    Function("startSetup") { kind: String ->
      if (kind !in setOf("qr1", "qr2", "photo", "paste", "soap", "towel", "water")) fail("Unknown setup.")
      val i = Intent(ctx, AlarmSetupActivity::class.java).putExtra("kind", kind)
      val act = appContext.currentActivity
      if (act != null) act.startActivity(i) else ctx.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      true
    }
    Function("clearSetup") { kind: String -> AlarmStore.clearSetup(ctx, kind); AlarmStore.setupJson(ctx) }

    Function("getEvents") { AlarmStore.eventsJson(ctx) }

    // Morning proof
    Function("getProof") { Proof.session(ctx)?.toString() ?: "" }
    Function("openProof") {
      val i = Intent(ctx, ProofActivity::class.java)
      val act = appContext.currentActivity
      if (act != null) act.startActivity(i) else ctx.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      true
    }
    // Off also deletes the photos already kept: "off" means none on the phone.
    Function("setKeepPhotos") { on: Boolean -> AlarmStore.setKeepPhotos(ctx, on); if (!on) ProofPhotos.deleteAll(ctx); AlarmStore.setupJson(ctx) }
    Function("proofPhotos") { ProofPhotos.listJson(ctx) }
    Function("deleteProofPhotos") { ProofPhotos.deleteAll(ctx); true }
    Function("setExtras") { json: String -> fail(AlarmStore.setExtras(ctx, json)); true }

    // Eye and body checks (blink rate, screen distance, eyes-closed sit, finger pulse): numbers only, on the phone
    Function("openCheck") { json: String -> fail(Checks.open(ctx, appContext.currentActivity, json)); true }
    Function("checkResult") { Checks.result(ctx) }
    Function("clearCheckResult") { Checks.clear(ctx); true }
    Function("checkCalibration") { Checks.calibrationJson(ctx) }
    Function("clearCalibration") { Checks.clearCalibration(ctx); Checks.calibrationJson(ctx) }
    Function("openSettings") { which: String -> open(which) }
  }

  private fun granted(p: String) = ctx.checkSelfPermission(p) == android.content.pm.PackageManager.PERMISSION_GRANTED

  private fun status(): Map<String, Any?> {
    val nm = ctx.getSystemService(NotificationManager::class.java)
    val pm = ctx.getSystemService(PowerManager::class.java)
    val sm = ctx.getSystemService(SensorManager::class.java)
    return mapOf(
      "exact" to AlarmScheduler.canExact(ctx),
      "fullScreen" to (Build.VERSION.SDK_INT < 34 || nm?.canUseFullScreenIntent() == true),
      "notifications" to (nm?.areNotificationsEnabled() == true),
      "battery" to (pm?.isIgnoringBatteryOptimizations(ctx.packageName) == true),
      "overlay" to Settings.canDrawOverlays(ctx),
      "camera" to granted(Manifest.permission.CAMERA),
      "activity" to (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || granted(Manifest.permission.ACTIVITY_RECOGNITION)),
      "mic" to granted(Manifest.permission.RECORD_AUDIO),
      "stepSensor" to (sm?.getDefaultSensor(Sensor.TYPE_STEP_DETECTOR) != null),
      "speech" to SpeechRecognizer.isRecognitionAvailable(ctx),
      "nextAt" to AlarmScheduler.nextAt(ctx).toDouble(),
      "ringing" to AlarmService.running,
      "sdk" to Build.VERSION.SDK_INT,
      "maker" to Build.MANUFACTURER,
    )
  }

  private fun start(i: Intent): Boolean = try { ctx.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); true } catch (_: Exception) { false }

  private fun open(which: String): Boolean {
    val pkg = Uri.parse("package:${ctx.packageName}")
    val details = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkg)
    return when (which) {
      "exact" -> (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && start(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, pkg))) || start(details)
      "fullscreen" -> (Build.VERSION.SDK_INT >= 34 && start(Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, pkg))) || start(details)
      "battery" -> start(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, pkg)) || start(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) || start(details)
      "overlay" -> start(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, pkg)) || start(details)
      "notifications" -> start(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName)) || start(details)
      // ColorOS / OPPO "Auto launch" lists (names differ by version), else the app's settings page
      "autostart" -> listOf(
        ComponentName("com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity"),
        ComponentName("com.coloros.safecenter", "com.coloros.safecenter.startupapp.StartupAppListActivity"),
        ComponentName("com.oplus.safecenter", "com.oplus.safecenter.permission.startup.StartupAppListActivity"),
        ComponentName("com.oppo.safe", "com.oppo.safe.permission.startup.StartupAppListActivity"),
      ).any { start(Intent().setComponent(it)) } || start(details)
      else -> start(details)
    }
  }
}
