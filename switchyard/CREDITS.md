# Switchyard credits

The following notices accompany the desktop app.

- **Electron and Chromium** include `LICENSE.electron.txt` and `LICENSES.chromium.html` beside this file.
- **Be UI** components are covered by the MIT license in `LICENSE.beui.txt`, copyright 2026 Saurabh Chauhan.
- **Raise** includes Presenton templates, Phosphor icons and beUI components. See `NOTICE.fundraising.txt` and `LICENSE.fundraising-beui.txt`.
- **Code terminal** uses xterm.js and its fit addon (see `LICENSE.xterm.txt` and `LICENSE.addon-fit.txt`) and the MIT-licensed @lydell distribution of node-pty.
- **Fonts** include JetBrains Mono (SIL Open Font License 1.1) and the operating system’s UI fonts.

Claude Code, Codex and other external agent programs are installed separately by the user.

## Icons and app marks

- The app's icons are Bridle (bridle.verity.dev), our own set, vendored by `npm run icons`.
- The marks in Connections and Models (src/assets/apps) are each app's own logo, fetched by `npm run app-icons` from the
  app's site icon, or as a vector from the open collections github.com/gilbarbara/logos and simpleicons.org (both CC0
  collections). Every mark stays its owner's trademark and is shown only to name that app.
- The Crow CLI, Devin, Goose, Harn and Kilo marks come from the [ACP registry](https://github.com/agentclientprotocol/registry).
  They identify the respective agents in Models and remain the property of their owners.

## Included coding agents

Packaged builds include Gemini CLI 0.74.1. Its Apache 2.0 license and upstream notices accompany the bundle. Other provider tools retain their own licenses and billing.
