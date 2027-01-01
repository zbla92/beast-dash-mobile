#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
KEY="${BEAST_OTA_KEY:-$HOME/.config/beast-dash-mobile/ota-signing.pem}"
OUT="$ROOT/build/update"
export PATH="$HOME/.bun/bin:$PATH"
cd "$ROOT"
. "$ROOT/scripts/common.sh"

case "${1:-}" in
  build|publish) ;;
  *)
    echo "Usage: scripts/update.sh build|publish" >&2
    exit 1
    ;;
esac
TAG="js-$(version_code)"

if [ "$1" = build ]; then
  [ -f "$KEY" ] || { echo "The signing key $KEY is missing" >&2; exit 1; }
  [ -z "$(git status --porcelain)" ] || { echo "Commit first: an update is made from a commit" >&2; exit 1; }
  rm -rf "$OUT"
  mkdir -p "$OUT"
  scripts/android.sh js & ANDROID=$!
  scripts/ios.sh js & IOS=$!
  FAILED=
  wait "$ANDROID" || FAILED=1
  wait "$IOS" || FAILED=1
  [ -z "$FAILED" ] || exit 1
  bun tools/ota.ts "$KEY" "$OUT" "https://github.com/zbla92/beast-dash-mobile/releases/download/$TAG/app-updates.json.gz" "$OUT/android" "$OUT/ios"
  git rev-parse HEAD > "$OUT/commit"
  echo "Ready: $OUT"
else
  [ -f "$OUT/commit" ] || { echo "No update: run scripts/update.sh build first" >&2; exit 1; }
  bun scripts/release-notes.ts "${TAG#js-}" js > "$OUT/notes.md"
  git push origin "$(cat "$OUT/commit"):refs/tags/$TAG"
  "${GH:-gh}" release create "$TAG" --verify-tag --latest=false --title "0.3.0 (${TAG#js-})" --notes-file "$OUT/notes.md" \
    "$OUT/app-updates.json.gz"
  echo "Now commit $OUT/app-update.json to the root of beast-dashboard and release it"
fi
