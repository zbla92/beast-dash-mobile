# Beast Dash mobile

The Beast Dash phone app ("Beast") for iPhone and Android, built with NitroUI 0.8.0. It is a native client of a Beast
Dash server: an overview with plans, and the chats, with send, queue, stop, side chat, photos and files, dictation,
Allow/Deny, questions, new chat and push. It also shows the server's Downloads folder and saves files from it to the
phone. It connects over Tailscale and HTTPS, paired with a code or a QR code. Everything else stays on the web dashboard.

## Layout

| Path | What is there |
|---|---|
| `src/core/` | plain TypeScript, with the demo in `demo.ts` and `demo/` |
| `src/platform/` | NitroUI and native modules turned into the `Ports` that core asks for |
| `src/ui/` | screens and rows |
| `Modules/` | local native modules |
| `ios/`, `android/` | committed native projects owned by the app |
| `scripts/` | device and release scripts |
| `tests/` | `bun test` tests, device harness tests, end-to-end tests |
| `tools/`, `fixtures/` | fixture server and its data |

The import rules between these are in [CLAUDE.md](CLAUDE.md#module-boundary).

## Setup

- `bun install`.
- For iOS, `scripts/local.conf` with `MAC=user@host` of a Mac you can reach over ssh, and `TEAM_ID` for a signed
  archive. It is ignored by git; see [CLAUDE.md](CLAUDE.md#commands) for the other keys.
- Before SDK work, see [AGENTS.md](AGENTS.md).

## Build and test

| Command | What it does |
|---|---|
| `bun run check` | typecheck and `bun test --parallel tests`. No device. |
| `scripts/android.sh harness <file>…` | harness tests on the emulator |
| `scripts/android.sh release` | release APK, 16 KB page check, install and start on the emulator |
| `scripts/ios.sh harness <file>…` | harness tests on the simulator, on the Mac |
| `scripts/ios.sh release` | release build on the simulator |
| `scripts/ios.sh test` | Swift tests in `ios/Tests` |
| `scripts/android.sh shot <name>`, `scripts/ios.sh shot <name>` | screenshot into `~/Downloads` |
| `bun run gate` | `check`, both harness runs, both release builds |

A harness run compiles the app only when the native code changed. Otherwise it takes the app that an earlier run built, from any worktree, and loads the JavaScript of this one. Name the files to run only those: `scripts/android.sh harness harness/plans`.

The `upload` test needs a person and is not part of `harness all`: `scripts/ios.sh harness upload` runs it.

## Release

The app is in testing only: TestFlight and Google Play testing.

The version stays the same, so users learn about an update from **What's new**. Before an upload raise `versionCode` and
add an entry with the same number at the top of `RELEASES` in `src/core/news.ts` (a test compares them), in words a user
understands. Put the same text into the release notes of Google Play.

`scripts/release.sh` does the steps below in the right order, together with the dashboard next to this folder:

| Command | What it does |
|---|---|
| `scripts/release.sh status` | what is not on the phones yet, and whether JavaScript is enough or the stores are needed |
| `scripts/release.sh ota` | checks, builds, signs and publishes the JavaScript update, then releases the dashboard that names it |
| `scripts/release.sh store` | when native code changed: archive and bundle, TestFlight for every tester group, and the AAB for Google Play |
| `scripts/release.sh stores` | after `store`, once testers can install both: the dashboard release that sends phones to the stores |

Before `ota` and `stores`, write the new version at the top of `docs/guide/whats-new.md` in the dashboard. A server change
the app needs goes out in that same dashboard release. When the dashboard part stops, fix it and run `bin/release.sh` there.

| Platform | Steps |
|---|---|
| iOS | `scripts/ios.sh archive`, then `scripts/ios.sh upload`, which sends that archive to TestFlight |
| Android | `scripts/android.sh bundle` makes the signed AAB; upload it in the Play Console |

The iOS upload then waits until Apple has processed the build, fills in "What to Test" and gives the build to every
TestFlight group, internal and external. If that part stops, run `tools/testers.ts` again on the Mac.

The upload pushes the tag `build-<versionCode>`. When no GitHub release exists for it after 15 minutes, a workflow publishes
one from `news.ts` and announces it in Slack.

Signing keys and `signing.properties` stay outside the repo. Versions, build numbers and the ids that must not change
are in [CLAUDE.md](CLAUDE.md#fixed-ids).

### Update without a store

A change in JavaScript only reaches installed apps through the dashboard: a dashboard release names the update, every
dashboard downloads it, and a paired phone takes it from its own dashboard and starts it at the next cold start. The app
accepts only an update signed with a key from `src/core/updates.ts`, for exactly its native build, and newer than what it
has. An update that does not start is rolled back.

1. Raise `versionCode` and add the entry to `RELEASES` as for an upload, and commit.
2. `scripts/update.sh build` bundles Android here and iOS on the Mac, and signs both into `build/update`. It stops when
   native code, a native package or the static framework changed since the last store build: that needs a store build.
3. `scripts/update.sh publish` puts the file on GitHub as release `js-<versionCode>` with the notes from `news.ts`, and
   GitHub announces it in Slack. With `GH` it uses another `gh`.
4. Copy `build/update/app-update.json` to the root of beast-dashboard, commit it, and release the dashboard.

`app-update.json` also names the newest store build of each platform. A phone with an older one is sent to TestFlight or
Google Play by the screen Settings → Updates. After a store build testers can install, run
`bun tools/ota.ts stores <beast-dashboard>/app-update.json` and release the dashboard.

`scripts/android.sh bundle` and `scripts/ios.sh upload` keep the base files of each store build in
`~/.local/share/beast-dash-mobile/ota`. Back that folder up: without them no update can be made for that build. The signing
key is `~/.config/beast-dash-mobile/ota-signing.pem`; without it apps can only be updated through a store.

## Fixture server

`node tools/fixtures.js [port]` serves made-up chats on `127.0.0.1` (port 8799 by default, pairing code `BEAST234`).
Tests use it, or the throwaway copy of the dashboard that `tools/real-server.ts` starts from `../beast-dashboard`, and
never a live dashboard.

## Demo mode

**Try the demo** on the connect screen opens the app with made-up chats and no server. Notifications are not available
in it. **Leave demo** in Settings goes back.

## Contributing

Fork the repo, make a branch and open a pull request. Small, focused fixes are the easiest to merge. For anything
bigger, open an [issue](https://github.com/zbla92/beast-dash-mobile/issues) first.

You need [Bun](https://bun.sh), and no dashboard: the fixture server and the demo stand in for one. Run `bun run check`
before you open the pull request. For a change on a screen, also run the app with `bun start` and
`bun run android --device <serial>`, or `bun run ios --device <UDID>` on a Mac with Xcode, and add a screenshot. Leave
the version, the build numbers and the ids as they are.

The server is a separate repo: [beast-dashboard](https://github.com/zbla92/beast-dashboard).

## License

[MIT](LICENSE).
