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
adb shell pm grant "$pkg" android.permission.BLUETOOTH_ADVERTISE 2>/dev/null || true

adb shell input keyevent 82 || true

screenshot_dir="${SDK6_PROOF_DIR:-$repo_root/maestro-proof-run}"
rm -rf "$screenshot_dir"
mkdir -p "$screenshot_dir"

png_unique_colors() {
  local path="$1"
  python3 - "$path" <<'PY'
import struct
import sys
import zlib

path = sys.argv[1]


def paeth(a: int, b: int, c: int) -> int:
    p = a + b - c
    pa = abs(p - a)
    pb = abs(p - b)
    pc = abs(p - c)
    if pa <= pb and pa <= pc:
        return a
    if pb <= pc:
        return b
    return c


def decode_scanlines(
    raw: bytes, width: int, height: int, color_type: int, bit_depth: int
) -> list[bytes]:
    if bit_depth != 8:
        return []
    if color_type == 0:
        bpp = 1
    elif color_type == 2:
        bpp = 3
    elif color_type == 3:
        bpp = 1
    elif color_type == 4:
        bpp = 2
    elif color_type == 6:
        bpp = 4
    else:
        return []

    row_bytes = width * bpp
    if row_bytes == 0 or height == 0:
        return []

    offset = 0
    prior = bytes(row_bytes)
    rows: list[bytes] = []
    for _ in range(height):
        if offset >= len(raw):
            break
        filt = raw[offset]
        offset += 1
        scan = raw[offset : offset + row_bytes]
        offset += row_bytes
        if len(scan) < row_bytes:
            break
        recon = bytearray(row_bytes)
        for index in range(row_bytes):
            raw_x = scan[index]
            left = recon[index - bpp] if index >= bpp else 0
            up = prior[index]
            up_left = prior[index - bpp] if index >= bpp else 0
            if filt == 0:
                val = raw_x
            elif filt == 1:
                val = (raw_x + left) & 0xFF
            elif filt == 2:
                val = (raw_x + up) & 0xFF
            elif filt == 3:
                val = (raw_x + ((left + up) // 2)) & 0xFF
            elif filt == 4:
                val = (raw_x + paeth(left, up, up_left)) & 0xFF
            else:
                val = raw_x
            recon[index] = val
        rows.append(bytes(recon))
        prior = bytes(recon)
    return rows


def rows_to_rgb_colors(rows: list[bytes], color_type: int, palette: bytes) -> set[tuple[int, int, int]]:
    colors: set[tuple[int, int, int]] = set()
    for row in rows:
        if color_type == 2:
            for index in range(0, len(row), 3):
                colors.add((row[index], row[index + 1], row[index + 2]))
        elif color_type == 6:
            for index in range(0, len(row), 4):
                colors.add((row[index], row[index + 1], row[index + 2]))
        elif color_type == 0:
            for value in row:
                colors.add((value, value, value))
        elif color_type == 3:
            for value in row:
                base = value * 3
                if base + 2 < len(palette):
                    colors.add((palette[base], palette[base + 1], palette[base + 2]))
        elif color_type == 4:
            for index in range(0, len(row), 2):
                gray = row[index]
                colors.add((gray, gray, gray))
    return colors


with open(path, "rb") as handle:
    if handle.read(8) != b"\x89PNG\r\n\x1a\n":
        print(0)
        sys.exit(0)
    width = height = None
    color_type = bit_depth = None
    palette = b""
    idat = b""
    while True:
        header = handle.read(8)
        if len(header) < 8:
            break
        length, chunk_type = struct.unpack(">I4s", header)
        chunk = handle.read(length)
        handle.read(4)
        if chunk_type == b"IHDR" and len(chunk) >= 10:
            width, height = struct.unpack(">II", chunk[:8])
            bit_depth = chunk[8]
            color_type = chunk[9]
        elif chunk_type == b"PLTE":
            palette = chunk
        elif chunk_type == b"IDAT":
            idat += chunk

if width is None or height is None or color_type is None or bit_depth is None or not idat:
    print(0)
    sys.exit(0)

try:
    raw = zlib.decompress(idat)
except zlib.error:
    print(0)
    sys.exit(0)

rows = decode_scanlines(raw, width, height, color_type, bit_depth)
print(len(rows_to_rgb_colors(rows, color_type, palette)))
PY
}

png_is_usable_proof() {
  local path="$1"
  if [ ! -f "$path" ]; then
    return 1
  fi
  local size
  size=$(stat -c%s "$path")
  if [ "$size" -lt 8000 ]; then
    return 1
  fi
  local colors
  colors=$(png_unique_colors "$path")
  if [ "${colors:-0}" -lt 2 ]; then
    return 1
  fi
  return 0
}

capture_proof_png() {
  local dest="$1"
  adb shell input keyevent KEYCODE_WAKEUP 2>/dev/null || true
  adb shell wm dismiss-keyguard 2>/dev/null || true
  adb shell am start -n "${pkg}/app.capgo.stripe.terminal.MainActivity" >/dev/null 2>&1 || true
  sleep 2
  adb shell input swipe 180 500 180 200 400 2>/dev/null || true
  sleep 1
  adb exec-out screencap -p >"$dest"
}

copy_maestro_screenshots() {
  local dest_summary=$1
  local dest_final=$2
  local maestro_dir
  maestro_dir=$(ls -td "${maestro_output_dir}"/*/ "${maestro_output_dir}" 2>/dev/null | head -1 || true)
  if [ -z "${maestro_dir}" ] || [ -z "$(find "${maestro_output_dir}" -type f -name '*.png' -print -quit 2>/dev/null)" ]; then
    return 1
  fi
  local named_final="${maestro_dir}/sdk6-proof-final.png"
  local named_summary="${maestro_dir}/sdk6-proof-summary.png"
  if [ -f "$named_final" ]; then
    cp "$named_final" "$dest_final"
    if [ -f "$named_summary" ]; then
      cp "$named_summary" "$dest_summary"
    else
      cp "$named_final" "$dest_summary"
    fi
    png_is_usable_proof "$dest_final" && png_is_usable_proof "$dest_summary"
    return $?
  fi
  mapfile -t shots < <(find "${maestro_dir}" -type f -name '*.png' | sort)
  if [ "${#shots[@]}" -lt 1 ]; then
    return 1
  fi
  cp "${shots[0]}" "$dest_summary"
  cp "${shots[-1]}" "$dest_final"
  png_is_usable_proof "$dest_final" && png_is_usable_proof "$dest_summary"
}

maestro_output_dir=$(mktemp -d "${RUNNER_TEMP:-/tmp}/maestro-sdk6-XXXXXX")
maestro_exit=0
(cd "$maestro_output_dir" && maestro test --test-output-dir "$maestro_output_dir" "$repo_root/example-app/maestro/sdk6-android.yml") || maestro_exit=$?

if ! copy_maestro_screenshots "$screenshot_dir/sdk6-proof-summary.png" "$screenshot_dir/sdk6-proof-final.png"; then
  capture_proof_png "$screenshot_dir/sdk6-proof-summary.png" || echo "Fallback summary screencap failed"
  sleep 1
  capture_proof_png "$screenshot_dir/sdk6-proof-final.png" || echo "Fallback final screencap failed"
fi

if ! png_is_usable_proof "$screenshot_dir/sdk6-proof-final.png" || ! png_is_usable_proof "$screenshot_dir/sdk6-proof-summary.png"; then
  echo "Proof PNG still looks flat/black; retrying screencap after UI settle"
  sleep 2
  capture_proof_png "$screenshot_dir/sdk6-proof-final.png" || echo "Retry final screencap failed"
  capture_proof_png "$screenshot_dir/sdk6-proof-summary.png" || echo "Retry summary screencap failed"
fi

unusable_proof_pngs=()
for shot in "$screenshot_dir/sdk6-proof-summary.png" "$screenshot_dir/sdk6-proof-final.png"; do
  if [ ! -s "$shot" ] || ! png_is_usable_proof "$shot"; then
    unusable_proof_pngs+=("$(basename "$shot")")
  fi
done

{
  echo "SDK 6 Android proof (simulated readers, test mode, no repository secrets)"
  echo "E2E API health: $(tr -d '\n' < /tmp/e2e-health.json)"
  echo ""
  echo "--- device (NFC / ABI) ---"
  adb shell getprop ro.product.cpu.abi 2>/dev/null || true
  adb shell pm list features 2>/dev/null | grep -i nfc || true
  echo ""
  adb shell uiautomator dump /sdcard/window_dump.xml >/dev/null 2>&1 || true
  adb pull /sdcard/window_dump.xml /tmp/window_dump.xml >/dev/null 2>&1 || true
  if [ -f /tmp/window_dump.xml ]; then
    grep -oE 'text="[^"]*e2e-path[^"]*"' /tmp/window_dump.xml | sed 's/^text="//;s/"$//' | sort -u || true
    grep -oE 'text="[^"]*e2e-runner[^"]*"' /tmp/window_dump.xml | sed 's/^text="//;s/"$//' | sort -u || true
    grep -oE 'text="[^"]*e2e-error[^"]*"' /tmp/window_dump.xml | sed 's/^text="//;s/"$//' | sort -u || true
  fi
  echo ""
  echo "--- screenshot color counts ---"
  for shot in "$screenshot_dir/sdk6-proof-summary.png" "$screenshot_dir/sdk6-proof-final.png"; do
  if [ -f "$shot" ]; then
      echo "$(basename "$shot"): $(png_unique_colors "$shot") unique RGB colors, $(stat -c%s "$shot") bytes"
    fi
  done
  if [ "${#unusable_proof_pngs[@]}" -gt 0 ]; then
    echo "unusable proof PNG: ${unusable_proof_pngs[*]}"
  else
    echo "proof PNG validation: both usable"
  fi
  echo ""
  echo "--- logcat (Stripe Terminal, last 200 lines) ---"
  adb logcat -d | grep -iE 'StripeTerminal|TokenProvider|stripeterminal|CapgoStripeTerminal|discoverReaders|ConnectionToken|NFC|TtpAdapter' \
    | sed -E 's/("(token|secret|clientSecret|paymentIntent)" *: *")[^"]*"/\1[REDACTED]"/g; s/\b(pst|pi|seti|sk|rk)_(test|live)_[A-Za-z0-9_]+/\1_\2_[REDACTED]/g' \
    | tail -200 || true
} >"$screenshot_dir/sdk6-proof-log.txt"

if [ "$maestro_exit" -ne 0 ]; then
  exit "$maestro_exit"
fi
if [ "${#unusable_proof_pngs[@]}" -gt 0 ]; then
  echo "Unusable proof PNG after retries: ${unusable_proof_pngs[*]}" >&2
  exit 1
fi
exit 0