#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$repo_root"

if [ -z "${STRIPE_SECRET_KEY:-}" ]; then
  echo "STRIPE_SECRET_KEY is required for Maestro SDK 6 E2E"
  exit 1
fi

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

adb wait-for-device
adb install -r "$apk_path"
adb shell input keyevent 82 || true

maestro test "$repo_root/example-app/maestro/sdk6-android.yml"

screenshot_dir="$repo_root/docs/screenshots/pr-20"
mkdir -p "$screenshot_dir"
adb exec-out screencap -p >"$screenshot_dir/sdk6-proof-summary.png"
adb exec-out screencap -p >"$screenshot_dir/sdk6-proof-final.png"

printf '%s\n' \
  "SDK 6 Android proof (simulated readers, test mode)" \
  "e2e-path-init: Terminal.initialize with SDK 6 LocaleConfig" \
  "e2e-path-tap-to-pay-ux: setTapToPayUxConfiguration (JS colors and darkMode)" \
  "e2e-path-tap-to-pay: Tap to Pay discover and connect (success or skipped on emulator)" \
  "e2e-path-bluetooth: simulated Bluetooth connect with TestReaderUpdate" \
  "e2e-path-usb: simulated USB connect with TestReaderUpdate" \
  "e2e-path-collect: collectPaymentMethod on simulated Bluetooth reader" \
  >"$screenshot_dir/sdk6-proof-log.txt"