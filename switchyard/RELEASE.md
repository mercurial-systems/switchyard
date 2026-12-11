# Releasing Switchyard

Switchyard ships for macOS on Apple silicon, Windows x64 and Linux x64. Each build bundles the engine and Codex for its own platform, so each is made on its own platform. There is no Intel Mac build yet.

## Builds

| Command | What it makes | Signed |
|---|---|---|
| `npm run dist:app` | `release/mac-arm64/Switchyard.app` for local installs | No |
| `npm run dist:dmg` | `release/Switchyard-<version>-arm64.dmg` and a `.zip` | No |
| `npm run dist:release` | The same DMG and zip, signed and notarized | Yes |
| `npm run dist:linux` | `release/Switchyard-<version>-x86_64.AppImage` and `Switchyard-<version>-amd64.deb` (run on Linux x64) | No |
| `npm run dist:win` | `release/Switchyard-Setup-<version>-x64.exe` (run on Windows x64) | No |

Run `npm test` before any release build.

An unsigned DMG opens on other Macs only after the person right-clicks the app and chooses Open, or allows it in System Settings > Privacy & Security. The README lists the steps for each platform.

## Linux and Windows builds

The app's own code is the same on every platform; what differs is the engine binary in `../engine`, which has native parts and is not cross-compiled. Build it on the target first, then package there.

**Linux x64** (Ubuntu 24.04 used). Needs Node 24, pnpm 10.28.1, Rust 1.95.0 and 1.96.0, CMake, gcc and make.

```bash
cd ../engine
pnpm install --frozen-lockfile
pnpm --filter @verity-harness/daemon build:native:libsql
pnpm --filter @verity-harness/modules rebuild @parcel/watcher
pnpm build:bun                       # packages/verity-harness/dist/bin/verity-harness-linux-x64
cd ../switchyard && npm ci && node node_modules/electron/install.js && npm run dist:linux
```

**Windows x64** (Windows 11 used). Needs Node 24, pnpm 10.28.1, Git for Windows (its `usr/bin` on PATH), the `1.95.0-x86_64-pc-windows-gnu` Rust toolchain, MinGW-w64 gcc with `mingw32-make`, CMake, Python 3 and Visual Studio's C++ tools (the file watcher builds with node-gyp). The steps are in `../engine/packages/verity-harness/scripts/README.md`, with three differences found on the first build:

- Run the workspace packages' `build` one by one instead of `pnpm build`: the root script also compiles the Unix supervisor, which does not build on Windows.
- After `build:native:windows`, put the three `.exe` files from `packages/verity-harness-supervisor/native/target/release` and `native/windows/{LICENSE,NOTICE}.codex` into `packages/verity-harness-compute/node_modules/@verity-harness/supervisor-win32-x64/vendor/x86_64-pc-windows-gnu/bin`, with a small `package.json` beside `vendor`.
- The engine's `.exe` icon is read from `packages/verity-harness-modules/sources/menuBar/native/windows/verity.ico`, which is not in the repository. Supply one (the Switchyard icon was used).

Then `npm ci`, `node node_modules\electron\install.js` and `npm run dist:win` in `switchyard`.

Neither build is signed. Windows shows a SmartScreen warning for an unsigned installer; a code-signing certificate removes it.

## Signing and notarizing (needs a paid Apple Developer account)

1. In Xcode or the developer site, create a **Developer ID Application** certificate and install it in the login keychain.
2. Create an app-specific password for your Apple ID at appleid.apple.com.
3. Export these in the shell that runs the build:

   ```bash
   export APPLE_SIGNING_IDENTITY="Developer ID Application: <Name> (<TEAMID>)"
   export APPLE_ID="<apple id email>"
   export APPLE_APP_SPECIFIC_PASSWORD="<app-specific password>"
   export APPLE_TEAM_ID="<TEAMID>"
   ```

4. `npm run dist:release`

The hardened runtime and its entitlements (`build/entitlements.mac.plist`) are already set in `package.json`. The bundled engine and Codex binaries under `Contents/Resources/harness` are signed by the same pass.

## Sign-in with Google or GitHub (optional)

The account page can offer "Continue with Google" and "Continue with GitHub". Both are off unless the build has an
`electron/oauth.json`, which is not in the repository. Copy `electron/oauth.example.json`, fill in your own Firebase
web config and GitHub OAuth app client id, and build. Without the file the app works the same and offers the other
ways to sign in.

## Not done yet

- **Signing.** The published builds are unsigned.
- **Updates.** There is no in-app updater. `electron-updater` needs signed builds.
- **Intel Macs.** There is no x64 macOS build.

## What a new user needs

- macOS 12 or later on Apple silicon, Windows 10 or 11 on x64, or a current x64 Linux desktop (built and checked on Ubuntu 24.04).
- On Windows, Claude Code's own install (`claude.exe`) and Git for Windows, which Claude Code needs there.
- A model source of their own: a Claude, ChatGPT or other plan signed in through that vendor's own program, an API key, or a local model. Models in the sidebar shows what is ready.
