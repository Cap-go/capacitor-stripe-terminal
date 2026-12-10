#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$repo_root"

export PATH="${HOME}/.maestro/bin:${PATH}"

apk_path="$repo_root/example-app/android/app/build/outputs/apk/debug/app-debug.apk"
if [ ! -f "$apk_path" ]; then
  echo "Missing debug APK at $apk_path (build it before starting the emulator)"
  exit 1
fi

node "$repo_root/example-app/scripts/stripe-e2e-api-server.mjs" &
server_pid=$!
trap 'kill "$server_pid" 2>/dev/null || true' EXIT

for _ in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:${E2E_API_PORT:-8787}/health" >/dev/null; then
    break
  fi
  sleep 1
done

curl -fsS "http://127.0.0.1:${E2E_API_PORT:-8787}/health" | tee /tmp/e2e-health.json

adb wait-for-device
adb reverse tcp:${E2E_API_PORT:-8787} tcp:${E2E_API_PORT:-8787}
adb install -r "$apk_path"

pkg=app.capgo.stripe.terminal
adb shell pm grant "$pkg" android.permission.ACCESS_FINE_LOCATION 2>/dev/null || true
adb shell pm grant "$pkg" android.permission.ACCESS_COARSE_LOCATION 2>/dev/null || true
adb shell pm grant "$pkg" android.permission.BLUETOOTH_CONNECT 2>/dev/null || true
adb shell pm grant "$pkg" android.permission.BLUETOOTH_SCAN 2>/dev/null || true

adb shell input keyevent 82 || true

screenshot_dir="$repo_root/docs/screenshots/pr-20"
mkdir -p "$screenshot_dir"

capture_proof_png() {
  local dest="$1"
  adb shell input keyevent KEYCODE_WAKEUP 2>/dev/null || true
  adb shell wm dismiss-keyguard 2>/dev/null || true
  adb shell am start -n "${pkg}/app.capgo.stripe.terminal.MainActivity" >/dev/null 2>&1 || true
  sleep 2
  adb shell input swipe 180 500 180 200 400 2>/dev/null || true
  sleep 1
  adb shell screencap -p /sdcard/sdk6_capture.png
  adb pull /sdcard/sdk6_capture.png "$dest" >/dev/null
}

copy_maestro_screenshots() {
  local dest_summary=$1
  local dest_final=$2
  local maestro_dir
  maestro_dir=$(ls -td "${HOME}/.maestro/tests/"*/ 2>/dev/null | head -1 || true)
  if [ -z "${maestro_dir}" ]; then
    return 1
  fi
  mapfile -t shots < <(find "${maestro_dir}" -type f -name '*.png' | sort)
  if [ "${#shots[@]}" -lt 1 ]; then
    return 1
  fi
  cp "${shots[0]}" "$dest_summary"
  cp "${shots[-1]}" "$dest_final"
  return 0
}

maestro_exit=0
maestro test "$repo_root/example-app/maestro/sdk6-android.yml" || maestro_exit=$?

if ! copy_maestro_screenshots "$screenshot_dir/sdk6-proof-summary.png" "$screenshot_dir/sdk6-proof-final.png"; then
  capture_proof_png "$screenshot_dir/sdk6-proof-summary.png"
  sleep 1
  capture_proof_png "$screenshot_dir/sdk6-proof-final.png"
fi

{
  echo "SDK 6 Android proof (simulated readers, test mode, no repository secrets)"
  echo "E2E API health: $(tr -d '\n' < /tmp/e2e-health.json)"
  echo ""
  adb shell uiautomator dump /sdcard/window_dump.xml >/dev/null 2>&1 || true
  adb pull /sdcard/window_dump.xml /tmp/window_dump.xml >/dev/null 2>&1 || true
  if [ -f /tmp/window_dump.xml ]; then
    grep -oE 'text="[^"]*e2e-path[^"]*"' /tmp/window_dump.xml | sed 's/^text="//;s/"$//' | sort -u || true
    grep -oE 'text="[^"]*e2e-runner[^"]*"' /tmp/window_dump.xml | sed 's/^text="//;s/"$//' | sort -u || true
    grep -oE 'text="[^"]*e2e-error[^"]*"' /tmp/window_dump.xml | sed 's/^text="//;s/"$//' | sort -u || true
  fi
  echo ""
  echo "--- logcat (Stripe Terminal, last 200 lines) ---"
  adb logcat -d | grep -iE 'StripeTerminal|TokenProvider|stripeterminal|CapgoStripeTerminal|discoverReaders|ConnectionToken' | tail -200 || true
} >"$screenshot_dir/sdk6-proof-log.txt"

exit "$maestro_exit"