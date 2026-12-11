#!/usr/bin/env bash
# Runs inside the emulator job: install the APK, run the Maestro smoke flow, send a quick-action link (what the widget
# buttons and app-icon shortcuts send) and fail if Sakuna crashed. Everything it produces goes to e2e-out/.
# Problems are also printed as annotations (crash stack, Maestro output) so they show on the run page.
set -u
OUT="$GITHUB_WORKSPACE/e2e-out"; mkdir -p "$OUT"; cd "$OUT"
note() { printf '::%s title=%s::%s\n' "$1" "$2" "$(printf '%s' "$3" | tr '\n' ' ' | cut -c1-3500)"; }
APK=$(ls "$GITHUB_WORKSPACE"/apps/mobile/android/app/build/outputs/apk/release/*.apk | head -1)
echo "Installing $APK"
adb install -r "$APK" || { note error "Install" "adb install failed"; exit 1; }
adb logcat -c
status=0
if ! "$HOME/.maestro/bin/maestro" test "$GITHUB_WORKSPACE/apps/mobile/e2e/smoke.yaml" --format junit --output "$OUT/maestro.xml" > "$OUT/maestro.log" 2>&1; then
  note error "Maestro smoke flow failed" "$(tail -25 "$OUT/maestro.log")"; status=1
  # What was on screen (the run page shows this; screenshots are only in the artifact)
  focus=$(adb shell dumpsys window 2>/dev/null | grep -m1 "mCurrentFocus" | tr -s ' ')
  texts=""
  if adb shell uiautomator dump /sdcard/ui.xml > /dev/null 2>&1 && adb pull /sdcard/ui.xml "$OUT/ui.xml" > /dev/null 2>&1; then
    texts=$(grep -o 'text="[^"]*"' "$OUT/ui.xml" | sed 's/^text="//; s/"$//' | grep -v '^$' | head -40 | tr '\n' '|')
  fi
  note error "Screen when the flow failed" "window: $focus | texts: $texts"
fi
cat "$OUT/maestro.log"
adb shell am start -W -a android.intent.action.VIEW -d "sakuna://quick/open" -n com.sakunaai.app/.MainActivity || status=1
sleep 8
adb shell pidof com.sakunaai.app > /dev/null || { note error "Not running" "Sakuna is not running after the quick-action link"; status=1; }
adb exec-out screencap -p > "$OUT/03-after-quick-link.png" || true
adb logcat -d > "$OUT/logcat.txt"
# Only Sakuna's own crashes count (the emulator's system apps and Maestro's helper sometimes crash on their own).
crash=$(grep -A40 "FATAL EXCEPTION" "$OUT/logcat.txt" | grep -A38 "Process: com\.sakunaai\.app" | head -40)
if [ -n "$crash" ]; then note error "Sakuna crashed" "$crash"; status=1; fi
others=$(grep -A1 "FATAL EXCEPTION" "$OUT/logcat.txt" | grep -o "Process: [a-zA-Z0-9._]*" | grep -v sakunaai | sort -u | tr '\n' ' ')
[ -n "$others" ] && note warning "Other apps crashed (ignored)" "$others"
js=$(grep -E "ReactNativeJS.*(Error|Exception)|E ReactNative" "$OUT/logcat.txt" | head -8)
[ -n "$js" ] && note warning "JS errors in logcat" "$js"

# Direct Boot: restart with a screen lock and do NOT unlock. Sakuna's alarm receiver must run before the first unlock
# (LOCKED_BOOT_COMPLETED) without crashing, so alarms still ring after a night-time restart. Emulator hiccups are
# warnings; a Sakuna crash or a receiver that never ran while locked is an error.
PIN=1357
if adb shell locksettings set-pin "$PIN" > /dev/null 2>&1; then
  adb logcat -c
  adb reboot
  adb wait-for-device
  booted=""
  for _ in $(seq 1 120); do
    [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ] && { booted=1; break; }
    sleep 2
  done
  if [ -z "$booted" ]; then
    note warning "Direct Boot" "The emulator didn't finish restarting; check skipped"
  else
    locked=""; ran=""
    for _ in $(seq 1 30); do
      adb shell dumpsys user 2>/dev/null | grep -q "RUNNING_LOCKED" && locked=1
      adb logcat -d 2>/dev/null | grep -q "SakunaAlarm.*Locked boot" && { ran=1; break; }
      sleep 2
    done
    adb logcat -d > "$OUT/logcat-locked-boot.txt"
    adb exec-out screencap -p > "$OUT/04-locked-after-restart.png" || true
    crash=$(grep -A40 "FATAL EXCEPTION" "$OUT/logcat-locked-boot.txt" | grep -A38 "Process: com\.sakunaai\.app" | head -40)
    if [ -n "$crash" ]; then note error "Sakuna crashed before the first unlock (Direct Boot)" "$crash"; status=1
    elif [ -n "$ran" ]; then echo "Direct Boot: $(grep -m1 -o 'Locked boot: .*' "$OUT/logcat-locked-boot.txt")"
    elif [ -n "$locked" ]; then note error "Direct Boot" "The phone stayed locked but Sakuna's alarm receiver never ran (LOCKED_BOOT_COMPLETED)"; status=1
    else note warning "Direct Boot" "The emulator didn't stay locked after the restart; check skipped"
    fi
    # Unlock with the PIN and remove it
    adb shell input keyevent 82; sleep 1; adb shell input text "$PIN"; adb shell input keyevent 66; sleep 5
    adb shell locksettings clear --old "$PIN" > /dev/null 2>&1 || true
  fi
else
  note warning "Direct Boot" "Couldn't set a test screen lock; check skipped"
fi
[ "$status" -eq 0 ] && echo "Smoke test passed"
exit "$status"
