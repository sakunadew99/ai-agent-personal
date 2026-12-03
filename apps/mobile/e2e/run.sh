#!/usr/bin/env bash
# Runs inside the emulator job: install the APK, run the Maestro smoke flow, send a quick-action link (what the widget
# buttons and app-icon shortcuts send) and fail if the app crashed. Everything it produces goes to e2e-out/.
set -u
OUT="$GITHUB_WORKSPACE/e2e-out"; mkdir -p "$OUT"; cd "$OUT"
APK=$(ls "$GITHUB_WORKSPACE"/apps/mobile/android/app/build/outputs/apk/release/*.apk | head -1)
echo "Installing $APK"
adb install -r "$APK" || exit 1
adb logcat -c
status=0
"$HOME/.maestro/bin/maestro" test "$GITHUB_WORKSPACE/apps/mobile/e2e/smoke.yaml" --format junit --output "$OUT/maestro.xml" || status=1
adb shell am start -W -a android.intent.action.VIEW -d "sakuna://quick/open" -n com.sakunaai.app/.MainActivity || status=1
sleep 8
adb shell pidof com.sakunaai.app > /dev/null || { echo "::error::Sakuna is not running after the quick-action link"; status=1; }
adb exec-out screencap -p > "$OUT/02-after-quick-link.png" || true
adb logcat -d > "$OUT/logcat.txt"
if grep -E "FATAL EXCEPTION|Process: com\.sakunaai\.app" "$OUT/logcat.txt" | head -5; then echo "::error::The app crashed (see logcat.txt in the e2e artifact)"; status=1; fi
[ "$status" -eq 0 ] && echo "Smoke test passed"
exit "$status"
