#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
[ -n "${BD_LOCKED:-}" ] || exec env BD_LOCKED=1 flock -o /tmp/beast-mobile-android.lock "$ROOT/scripts/android.sh" "$@"

export ANDROID_HOME="${ANDROID_HOME:-$HOME/Android/Sdk}"
export PATH="$HOME/.bun/bin:$ANDROID_HOME/platform-tools:$PATH"
export PYTHONDONTWRITEBYTECODE=1
APP_ID=com.milanblaz.beastdash
SERIAL=
AVD=medium_phone
BUILD_TOOLS="$ANDROID_HOME/build-tools/36.0.0"
READELF="$ANDROID_HOME/ndk/29.0.14206865/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-readelf"
cd "$ROOT"
. "$ROOT/scripts/common.sh"

check_pages() {
  local apk="$1" libs abis lib align
  "$BUILD_TOOLS/zipalign" -c -P 16 4 "$apk"
  libs="$(mktemp -d)"
  unzip -q "$apk" 'lib/*' -d "$libs"
  abis="$(ls "$libs/lib" | sort | tr '\n' ' ')"
  [ "$abis" = "arm64-v8a x86_64 " ] || { echo "Unexpected ABIs: $abis" >&2; exit 1; }
  for lib in "$libs"/lib/*/*.so; do
    for align in $("$READELF" -lW "$lib" | awk '$1 == "LOAD" { print $NF }'); do
      (( align >= 0x4000 )) || { echo "Not aligned to 16 KB: ${lib#"$libs"/} ($align)" >&2; exit 1; }
    done
  done
  echo "16 KB pages: $(ls "$libs"/lib/*/*.so | wc -l) libraries aligned, ABIs $abis"
  rm -rf "$libs"
}

case "${1:-}" in
  harness)
    [[ " ${*:2} " != *"  "* && " ${*:2} " != *" harness "* ]] || { echo "Usage: scripts/android.sh harness <regex on tests/harness/<name>.harness.tsx>… | harness all" >&2; exit 1; }
    [ "${*:2}" != all ] || set -- harness '^(?!.*/upload)'
    device
    # A release build has the upload key's signature, and the debug build cannot replace it.
    adb -s "$SERIAL" shell run-as "$APP_ID" true 2>/dev/null || adb -s "$SERIAL" uninstall "$APP_ID" >/dev/null || true
    bun run nitro-ui prepare
    BUILDS="$HOME/.cache/beast-dash-mobile/harness"
    BUILT="$BUILDS/android-$(bun run nitro-ui fingerprint --platform android | awk 'END { print $NF }').apk"
    if [ -f "$BUILT" ]; then
      echo "Same native code as an earlier build: only the JavaScript is new"
      touch "$BUILT"
    else
      bun run nitro-ui android --build-only --abi x86_64
      mkdir -p "$BUILDS"
      cp "$(bun -e 'console.log((await Bun.file(".nitro/android/apks/debug.json").json()).elements[0].outputFile)')" "$BUILT.new"
      mv "$BUILT.new" "$BUILT"
      ls -t "$BUILDS"/android-*.apk | tail -n +4 | xargs -r rm
    fi
    mkdir -p .nitro/android/apks
    printf '{"applicationId":"%s","elements":[{"outputFile":"%s","filters":[]}]}' "$APP_ID" "$BUILT" > .nitro/android/apks/debug.json
    adb -s "$SERIAL" install -r -d "$BUILT"
    bun run nitro-ui test --platform android --device "$SERIAL" --skip-build "${@:2}"
    ;;
  release)
    bun run nitro-ui android --build-only --release
    APK="$(bun -e 'console.log((await Bun.file(".nitro/android/apks/release.json").json()).elements[0].outputFile)')"
    check_pages "$APK"
    device
    adb -s "$SERIAL" install -r "$APK" || { adb -s "$SERIAL" uninstall "$APP_ID"; adb -s "$SERIAL" install "$APK"; }
    adb -s "$SERIAL" shell am start -W -S -n "$APP_ID/.MainActivity"
    echo "Release APK: $APK"
    ;;
  bundle)
    bun run nitro-ui prepare
    (cd android && ./gradlew :app:bundleRelease)
    AAB="$ROOT/android/app/build/outputs/bundle/release/app-release.aab"
    jarsigner -verify "$AAB" | grep -q '^jar verified' || { echo "The bundle is not signed" >&2; exit 1; }
    keep_base android "$ROOT/.nitro/android/runtime-build/generated/nitroUI/framework/release/ota"
    rsync -am --include='*/' --include='*.pyc' --exclude='*' node_modules/.bun/nitro-networking@*/node_modules/nitro-networking/ "$OTA_BASES/android-$(version_code)/nitro-networking/"
    echo "Release bundle: $AAB"
    ;;
  js)
    BASE="$(newest_base android)"
    # The build of mbedtls leaves Python caches in the package, and the fingerprint of the store build counts them.
    find node_modules/.bun/nitro-networking@*/node_modules/nitro-networking -name __pycache__ -type d -prune -exec rm -r {} +
    [ ! -d "$BASE/nitro-networking" ] || cp -a "$BASE/nitro-networking/." node_modules/.bun/nitro-networking@*/node_modules/nitro-networking/
    rm -rf "$ROOT/build/update/android"
    bun run nitro-ui bundle-ota --platform android --base-dir "$BASE" --output-dir "$ROOT/build/update/android" --release-id "$(version_code)"
    ;;
  shot)
    [ -n "${2:-}" ] || { echo "Usage: scripts/android.sh shot <name>" >&2; exit 1; }
    device
    OUT="$(free_name "$2" png)"
    adb -s "$SERIAL" exec-out screencap -p > "$OUT"
    echo "$OUT"
    ;;
  *)
    echo "Usage: scripts/android.sh harness|release|bundle|js|shot <name>" >&2
    exit 1
    ;;
esac
