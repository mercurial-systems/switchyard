# Switchyard Community

Build software with an agent installed on your computer, or choose a team and let Mega Cook plan assignments, work in isolated checkouts, and verify the combined result. Switchyard Community starts locally without a Switchyard account, wallet, hosted gateway or shared API key.

## Build it yourself

Install Git, Node.js 24 and npm. On Linux, run in a desktop session with the GTK 3 and Chromium runtime libraries installed.

```sh
git clone https://github.com/mercurial-systems/switchyard.git
cd switchyard/switchyard
npm ci
npm start
```

Choose **Start coding** to create a local workspace and open Models. Choose **Set up my company** instead for guided onboarding. Staff queues start paused. In Code, open a folder, select your agent and model, and start with a read-only review. Start with a clean Git checkout before enabling multi-agent edits.

| Supported agent | Local command |
| --- | --- |
| Codex | `codex` |
| Claude Code | `claude` |
| Gemini CLI | `gemini` |
| Grok | `grok` |
| Devin | `devin` |

In **Models**, connect an installed agent or use Install where offered for your platform. Each provider handles its own sign-in, permissions, usage limits and billing. Starting Switchyard requires no model request. Sending a prompt can transmit project content to your chosen provider and use its quota. Website review can send screenshots. Review agent permissions before granting file or command access.

## Local data and optional services

Workspace files default to `~/Switchyard Community`. App preferences use the separate Switchyard Community profile. Keep secrets and runtime data outside the repository. Optional third-party connectors use your own endpoints and credentials. No environment file is required. See [packaging and configuration](switchyard/RELEASE.md).

[Design review](docs/design.md) · [Runtime skills](docs/code-skills.md) · [Raise](docs/raise-integration.md)

## License

Copyright © 2026 Mercurial Systems. Switchyard Community is available under the [MIT License](LICENSE). Keep the copyright and permission notice with copies or substantial portions of the software. Third-party components and assets retain their own terms. See [credits](switchyard/CREDITS.md) and [notices](switchyard/resources/NOTICE).
