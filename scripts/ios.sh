#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
[ -n "${BD_LOCKED:-}" ] || exec env BD_LOCKED=1 flock -o /tmp/beast-mobile-ios.lock "$ROOT/scripts/ios.sh" "$@"

case "${1:-}" in
  harness)
    [[ " ${*:2} " != *"  "* && " ${*:2} " != *" harness "* ]] || { echo "Usage: scripts/ios.sh harness <regex on tests/harness/<name>.harness.tsx>… | harness all" >&2; exit 1; }
    ;;
  release|test|archive|upload|js) ;;
  shot) [ -n "${2:-}" ] || { echo "Usage: scripts/ios.sh shot <name>" >&2; exit 1; } ;;
  *)
    echo "Usage: scripts/ios.sh harness|release|test|shot <name>|archive|upload|js" >&2
    exit 1
    ;;
esac

. "$ROOT/scripts/common.sh"
[ -f "$ROOT/scripts/local.conf" ] || { echo "scripts/local.conf with MAC=user@host is missing" >&2; exit 1; }
. "$ROOT/scripts/local.conf"
[ -n "${MAC:-}" ] || { echo "MAC is not set in scripts/local.conf" >&2; exit 1; }

WORKTREE="$(basename "$ROOT")"
WORKTREE="${WORKTREE#beast-dash-mobile}"
WORKTREE="${WORKTREE#-}"
COPIES="beast-dash-mobile-worktrees"
DIR="beast-dash-mobile-main"
[ -z "$WORKTREE" ] || DIR="$COPIES/$WORKTREE"
SIMULATOR="Beast Mobile"

remote() {
  ssh "$MAC" "export PATH=\"\$HOME/.bun/bin:\$PATH\"; $1"
}

simulator() {
  UDID="$(remote "xcrun simctl list devices available" | sed -n "s/^ *$SIMULATOR (\([0-9A-F-]*\)).*/\1/p" | head -1)"
  [ -n "$UDID" ] || UDID="$(remote "xcrun simctl create '$SIMULATOR' com.apple.CoreSimulator.SimDeviceType.iPhone-17")"
  remote "xcrun simctl bootstatus $UDID -b"
}

drop_old_copies() {
  local kept
  kept="$(git -C "$ROOT" worktree list --porcelain | sed -n 's/^worktree .*\///p' | sed 's/^beast-dash-mobile$/main/; s/^beast-dash-mobile-//')"
  [ -n "$kept" ] || return 0
  remote "bash -s -- $COPIES $(printf '%q ' $kept)" <<'JOB'
cd "$HOME/$1" 2>/dev/null || exit 0
shift
for copy in */; do
  copy="${copy%/}"
  [ -d "$copy" ] || continue
  [[ " $* " == *" $copy "* ]] || rm -rf "./$copy"
done
JOB
}

sync() {
  drop_old_copies
  remote "mkdir -p $DIR"
  rsync -a --delete \
    --exclude=.git --exclude=node_modules --exclude=.nitro --exclude=xcuserdata \
    --exclude=/scripts/local.conf --exclude=/android/.gradle --exclude=/android/.kotlin \
    --exclude=build --exclude=.cxx --exclude=nitrogen/generated \
    "$ROOT/" "$MAC:$DIR/"
  remote "cd $DIR && bun install --frozen-lockfile"
}

# The login keychain is locked over ssh, so signing runs as a launch agent in the logged-in session.
sign() {
  [ -n "${TEAM_ID:-}" ] || { echo "TEAM_ID is not set in scripts/local.conf" >&2; exit 1; }
  printf '%s\n' "TEAM_ID=$TEAM_ID" "ASC_KEY_ID=${ASC_KEY_ID:-}" "ASC_ISSUER_ID=${ASC_ISSUER_ID:-}" | remote "umask 077 && cat > $DIR/scripts/local.conf && mkdir -p $DIR/build"
  remote "bash -s -- $DIR $1" <<'JOB'
set -euo pipefail
cd "$HOME/$1"
LABEL="com.milanblaz.${1//\//.}.sign"
DOMAIN="gui/$(id -u)"
OUT="$PWD/build/sign"
rm -f "$OUT.log" "$OUT.exit"
touch "$OUT.log"
launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
cat > "$OUT.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key>
	<string>$LABEL</string>
	<key>ProgramArguments</key>
	<array>
		<string>/bin/bash</string>
		<string>-c</string>
		<string>scripts/ios-sign.sh $2; echo \$? &gt; build/sign.exit</string>
	</array>
	<key>WorkingDirectory</key>
	<string>$PWD</string>
	<key>StandardOutPath</key>
	<string>$OUT.log</string>
	<key>StandardErrorPath</key>
	<string>$OUT.log</string>
	<key>RunAtLoad</key>
	<true/>
</dict>
</plist>
PLIST
launchctl bootstrap "$DOMAIN" "$OUT.plist"
for _ in $(seq 1 600); do
  [ ! -s "$OUT.exit" ] || break
  sleep 3
done
. scripts/local.conf
sed -e "s/$TEAM_ID/TEAM_ID/g" ${ASC_KEY_ID:+-e "s/$ASC_KEY_ID/ASC_KEY_ID/g"} ${ASC_ISSUER_ID:+-e "s/$ASC_ISSUER_ID/ASC_ISSUER_ID/g"} "$OUT.log"
launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
[ -s "$OUT.exit" ] || { echo "No result after 30 minutes" >&2; exit 1; }
exit "$(cat "$OUT.exit")"
JOB
}

case "$1" in
  archive)
    sync
    sign archive
    ;;
  upload)
    sign upload
    keep_base ios "$MAC:$DIR/build/signed/ota"
    TAG="build-$(version_code)"
    git -C "$ROOT" ls-remote --exit-code --tags origin "refs/tags/$TAG" >/dev/null || git -C "$ROOT" push origin "HEAD:refs/tags/$TAG"
    echo "$TAG: GitHub publishes the release in 15 minutes if nobody did before"
    remote "cd $DIR && set -a && . scripts/local.conf && bun tools/testers.ts \"\$(/usr/libexec/PlistBuddy -c 'Print :ApplicationProperties:CFBundleVersion' build/signed/Beast.xcarchive/Info.plist)\" $(version_code)"
    ;;
  js)
    BASE="$(newest_base ios)"
    sync
    remote "mkdir -p $DIR/build && rm -rf $DIR/build/update"
    rsync -a "$BASE/" "$MAC:$DIR/build/update/base/"
    remote "cd $DIR && bun run nitro-ui bundle-ota --platform ios --base-dir build/update/base --output-dir build/update/ios --release-id $(version_code)"
    mkdir -p "$ROOT/build/update"
    rsync -a --delete "$MAC:$DIR/build/update/ios/" "$ROOT/build/update/ios/"
    ;;
  test)
    sync
    simulator
    remote "cd $DIR && xcodebuild test -quiet -project ios/NitroUI.xcodeproj -scheme NitroUI -destination id=$UDID"
    ;;
  harness)
    sync
    simulator
    remote "xcrun simctl privacy $UDID grant microphone com.milanblaz.beastdash"
    [ "${*:2}" != all ] || set -- harness '^(?!.*/upload)'
    remote "bash -s -- $DIR $UDID" <<'JOB'
set -euo pipefail
cd "$HOME/$1"
bun run nitro-ui prepare
BUILDS="$HOME/Library/Caches/beast-dash-mobile/harness"
BUILT="$BUILDS/ios-$(bun run nitro-ui fingerprint --platform ios | awk 'END { print $NF }')"
APP=.nitro/build/Build/Products/Debug-iphonesimulator/NitroUI.app
if [ -d "$BUILT" ]; then
  echo "Same native code as an earlier build: only the JavaScript is new"
  touch "$BUILT"
  mkdir -p "$(dirname "$APP")"
  rsync -a --delete "$BUILT/NitroUI.app/" "$APP/"
else
  bun run nitro-ui ios --build-only --device "$2"
  rm -rf "$BUILT.new"
  mkdir -p "$BUILT.new"
  rsync -a "$APP" "$BUILT.new/"
  mv "$BUILT.new" "$BUILT"
  ls -dt "$BUILDS"/ios-* | tail -n +4 | while read -r old; do rm -rf "$old"; done
fi
JOB
    remote "cd $DIR && bun run nitro-ui test --platform ios --device $UDID --skip-build $(printf '%q ' "${@:2}")"
    ;;
  release)
    sync
    simulator
    remote "cd $DIR && bun run nitro-ui ios --release --device $UDID"
    ;;
  shot)
    simulator
    OUT="$(free_name "$2" png)"
    remote "xcrun simctl io $UDID screenshot /tmp/beast-dash-mobile-shot.png"
    scp -q "$MAC:/tmp/beast-dash-mobile-shot.png" "$OUT"
    echo "$OUT"
    ;;
esac
