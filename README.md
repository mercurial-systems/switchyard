<p align="center">
  <img src="docs/icon.png" width="96" alt="Switchyard">
</p>

<h1 align="center">Switchyard</h1>

<p align="center">
  <b>Every founder needs a team. Here is yours.</b><br>
  A desktop app that staffs your company with AI agents, organized the way a real company is.
</p>

<p align="center">
  <a href="https://github.com/mercurial-systems/switchyard/releases/latest"><b>Download</b></a> ·
  <a href="https://switchyard.verity.dev/">Website</a> ·
  <a href="https://switchyard.verity.dev/assets/film/switchyard.mp4">Watch the film</a> ·
  <a href="#a-look-around">Product tour</a> ·
  <a href="#switchyard-code">Code &amp; Mega Cook</a> ·
  <a href="#build-it-yourself">Build from source</a> ·
  <a href="#license">MIT license</a>
</p>

## What it is

Switchyard gives one person a whole company to run. Tell it what you're building and it drafts departments, leads and roles. You can change the team, assign work and review what comes back. If you just want to write software, open **Code** and start in a local folder.

- **Your company lives on your computer.** Open the folder, back it up or export it as a ZIP.
- **You choose the agents.** Switchyard starts locally without a Switchyard account, wallet, hosted gateway or shared API key. Connect an agent when you're ready to put it to work.
- **You control when work starts.** New companies start paused. Use **Resume** to start department queues and **Stop** to pause them. Code sessions run independently.

<p align="center">
  <img src="docs/screens/home.jpg" width="820" alt="The home screen of a new company">
</p>

## A look around

These screenshots show the original desktop tour. Some controls and provider choices have changed. See [supported agents](#connect-an-agent) for the current list.

| | |
|---|---|
| <img src="docs/screens/company.jpg" alt="Meeting the company"> | <img src="docs/screens/map.jpg" alt="The company map"> |
| **Meet the company.** Departments, leads and hires, drafted from one sentence about what you do. Rename, remove or add anything. | **The company map.** Who reports to whom, who is working, and what they are working on. |
| <img src="docs/screens/models.jpg" alt="Models"> | <img src="docs/screens/connections.jpg" alt="Connections"> |
| **Models.** Use the plans you already have. Decide which model each kind of work gets. | **Connections.** Plug in the tools your company lives in, and choose which departments may use each one. |
| <img src="docs/screens/office.jpg" alt="The Founder's Office"> | <img src="docs/screens/atlas.jpg" alt="The Atlas"> |
| **The Founder's Office.** The decisions, blockers and reviews that need you, and nothing else. | **The Atlas.** See customers, departments and the tools they run on together. |

## What is inside

### Switchyard Code

Open **Code** at the top of the sidebar. Switch between company and coding views with ⌘1 and ⌘2 on macOS or Ctrl+1 and Ctrl+2 on Windows and Linux.

1. Choose **Open folder** and select your repository root. A clean Git checkout makes it easier to review changes.
2. Select an agent and model. Use the version and thinking controls where the provider offers them. Start with **Read only** to explore a project, then grant editing permissions when needed.
3. Use **Files** to bring a file into the conversation, **Changes** to inspect diffs and **Browser** to preview a site. You can steer a running task, open a side chat or start a parallel review.

**Mega Cook** lets you give one prompt to a team you choose. Open **Team**, pick each member's model and thinking level, and enable **Mega Cook**. A planner divides the job into assignments. Workers can edit in isolated checkouts, then Switchyard combines the changes and runs available project checks. Review the result before you publish it. Each participating provider receives task context and uses its own quota.

For longer projects, use the conversation timeline, import an earlier session or search local history. Switchyard selects relevant context for the next turn. The full visible transcript can be larger than the model's context window. If a task stops, review the checkpoint and any pending changes before resuming.

### The company

- **Build the org chart.** Each hire gets a role, charter, manager and desk. Describe a job or choose one from the library to start with a mission and first-month goals.
- **Review work.** Managers can return work with notes. Repeated blockers go to the department lead. The Founder's Office collects decisions that need you.
- **Coordinate across departments.** Use the Review Room for pending reviews, Town Hall for announcements and the Coordination Hub for shared work.
- **See the whole company.** Atlas connects departments, customers and the tools they use. Switch between companies while keeping their workspaces separate.

### Raise

Draft a pitch deck, research investors, track applications and prepare a data room. **Ask team** brings a teammate's perspective into a fundraising conversation. [See how Raise uses company context and stores records](docs/raise-integration.md).

### The harness

Switchyard's runtime schedules work, passes context between agents and records what happened.

- **Planning.** Tasks wait for their dependencies. The scheduler identifies cycles and prioritizes work that unblocks other tasks within your concurrency limits.
- **Accountability.** A company event log records assignments, decisions and reviews. Rules determine who can assign work, approve it and authorize spending.
- **Handoffs.** Agents can look up charters, department documents and company knowledge as needed. Long material can travel by reference to keep prompts smaller.
- **Supervision.** Choose which departments can act autonomously and which need your approval. Set run limits and review the model and permissions before starting.
- **Memory.** Review feedback can become reusable guidance. Agents can propose follow-up work during rounds and wait for approval.

### Safety

Company queues and Code sessions have separate controls. Check both before stepping away. External agents use their own permissions and tools. Only enable programs you trust. Review proposed company changes, imported files and generated commands, especially before granting full access.

### The workplace

Each agent has a desk in the company drive alongside shared files and imports. Follow a session live or step into a browser tab using the agent's separate profile. Export a company to a ZIP and restore it on another computer. Keep a separate backup of project folders outside the company drive.

### Beyond the window

Use optional messaging integrations such as Telegram, Discord or Slack to reach your company. Grant each integration only the permissions it needs. MCP clients can use configured tools with their own access grants. Keep separate chats, pin important conversations and search for earlier decisions. When importing work done elsewhere, review proposed task changes before applying them.

## Get it

[Download the latest release](https://github.com/mercurial-systems/switchyard/releases/latest) for your computer.

| Platform | Package | How to open it |
| --- | --- | --- |
| Apple silicon Mac | DMG | Drag Switchyard into Applications. If another edition is installed, give the new copy a distinct name before moving it. |
| Windows x64 | Portable EXE | Save the executable in a folder you control and open it. |
| Linux x86-64 | AppImage | Give the file execute permission and open it in a desktop session. |

### Opening an unsigned build

The macOS build is ad hoc signed and lacks Apple notarization. The Windows executable is unsigned. Check the download against the SHA-256 digest on the release page. If your system blocks the app, follow your organization's software policy or build from source. Stop if the digest differs.

## Build it yourself

Install Git, Node.js 24 and npm. On Linux, run in a desktop session with the GTK 3 and Chromium runtime libraries installed.

```sh
git clone https://github.com/mercurial-systems/switchyard.git
cd switchyard/switchyard
npm ci
npm start
```

Run `npm test` from the same directory for the unit, type and fundraising checks. See [packaging and configuration](switchyard/RELEASE.md) for platform requirements and optional connectors.

## Connect an agent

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

Workspace files default to `~/Switchyard Community`. The public build keeps its original profile directory so upgrades retain settings and stay separate from managed installations. Keep secrets and runtime data outside the repository. Optional third-party connectors use your own endpoints and credentials. No environment file is required. See [packaging and configuration](switchyard/RELEASE.md).

[Design review](docs/design.md) · [Runtime skills](docs/code-skills.md) · [Raise](docs/raise-integration.md)

## Thanks

Thank you to [Happy](https://github.com/slopus/happy) and its contributors for the work that informed the original Switchyard engine and session interface. The desktop app also builds on Electron, React, libSQL, xterm.js and the projects listed in [credits](switchyard/CREDITS.md). Provider names and logos belong to their respective owners.

## License

Copyright © 2026 Mercurial Systems. Switchyard is available under the [MIT License](LICENSE). Keep the copyright and permission notice with copies or substantial portions of the software. Third-party components and assets retain their own terms. See [credits](switchyard/CREDITS.md) and [notices](switchyard/resources/NOTICE).
