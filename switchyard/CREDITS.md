# Switchyard: credits

Switchyard ships third-party software. Their notices are kept with them; this file lists where.

- **Verity Harness engine** (`Contents/Resources/harness/verity-harness`): built from a fork of MIT-licensed
  projects. Every notice and licence text, including the Apache License 2.0 in full, is in
  `Contents/Resources/harness/CREDITS.md`.
- **OpenAI Codex 0.160.1** (`Contents/Resources/harness/codex/`): the official release binaries (`codex`,
  `codex-code-mode-host`, the bundled `rg` and zsh), unmodified. Copyright 2025 OpenAI, Apache License 2.0
  (text and NOTICE in `harness/CREDITS.md`).
- **Workbench** (inside `app.asar`, `dist-workbench/CREDITS.md`): the session interface, from a fork of an
  MIT-licensed project, with its font, icon and dependency licences.
- **Electron and Chromium**: `LICENSE.electron.txt` and `LICENSES.chromium.html` beside this file.
- **Fonts**: Inter and JetBrains Mono, SIL Open Font License 1.1.

Claude Code is not shipped: the Switchyard uses the copy each person installs.

## Icons and app marks

- The app's icons are Bridle (bridle.verity.dev), our own set, vendored by `npm run icons`.
- The marks in Connections and Models (src/assets/apps) are each app's own logo, fetched by `npm run app-icons` from the
  app's site icon, or as a vector from the open collections github.com/gilbarbara/logos and simpleicons.org (both CC0
  collections). Every mark stays its owner's trademark and is shown only to name that app.
