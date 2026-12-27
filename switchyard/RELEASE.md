# Building Switchyard Community

Run commands from the repository’s `switchyard/` directory with Node.js 24, npm and Git. Run `npm ci` first. Run `npm start` for the desktop or `npm run live` for renderer hot reload. Use `npm test` for the unit, type and fundraising checks. The Linux desktop check runs with `xvfb-run -a node scripts/setup-check.mjs` and uses a disposable home.

## Desktop packages

Build on the target operating system. The packaging scripts download pinned resources, verify the included Gemini CLI and place outputs in `release/`. They do not publish releases or require a Switchyard account.

| System | Command | Requirements |
| --- | --- | --- |
| macOS Apple silicon | `npm run dist:dmg` | Xcode command line tools and Rust with the aarch64-apple-darwin target |
| Windows x64 | `npm run dist:win` | Windows with tar.exe |
| Linux x64 | `npm run dist:linux` | Linux with tar and desktop libraries |

These scripts do not provide Apple notarization or a Windows publisher certificate. For distribution, use your own publisher identity and keep signing material outside this tree.

## Optional connectors

No environment variables are needed for the app or provider CLI sessions. Set variables in your launching environment only for optional integrations. The example file lists names and contains no credentials.

- GitHub device authorization uses your own OAuth application with device flow enabled. Set `SWITCHYARD_GITHUB_CLIENT_ID` to its public client ID.
- Browser-based connector approvals use `SWITCHYARD_CONNECTOR_REDIRECT`. Deploy your own HTTPS callback, register it with the connector and forward the single-use authorization code or error and original state to `dev.verity.switchyard.community://oauth/callback`. Do not log callback queries. The packaged app handles the custom scheme.
- For optional document sharing, review the self-hosted example in [tools/share-service](../tools/share-service). Configure your own service before sharing. Keep any deployment credentials on your server.

Local coding and company setup work without these integrations. Vendor login and use of hosted AI services still require access to those providers.
