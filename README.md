<p align="center">
  <img src="docs/icon.png" width="96" alt="Switchyard">
</p>

<h1 align="center">Switchyard</h1>

<p align="center">
  <b>Every founder needs a team. Here is yours.</b><br>
  A desktop app that staffs your company with AI agents, organised the way a real company is.
</p>

<p align="center">
  <a href="https://github.com/mercurial-systems/switchyard/releases/latest"><b>Download</b></a> ·
  <a href="https://switchyard.verity.dev">Website</a> ·
  <a href="#what-is-inside">What is inside</a> ·
  <a href="#build-it-yourself">Build it yourself</a>
</p>

> **Heads up: the apps are not signed yet.** We plan to sign them soon. Until then your computer will ask you to
> approve Switchyard the first time you open it. It takes a minute, and the steps for
> [macOS, Windows and Linux are below](#opening-an-unsigned-build).

https://github.com/user-attachments/assets/e5db196a-56f8-4382-a07c-b03c26570afd

<p align="center"><sub><a href="https://github.com/mercurial-systems/switchyard/releases/latest/download/switchyard-film.mp4">Download the film in full quality</a></sub></p>

## What it is

Switchyard gives one person a whole company to run. You say what you are building. Switchyard drafts the
departments, a lead for each one, and the people they need. Every agent has a role, a manager and a desk to work
from. You set the direction and approve the work.

Three things make it different from a chat window:

- **It is yours.** The company is a folder on your computer. You can open it, back it up, and export the whole thing
  as one file.
- **It runs on what you already pay for.** Sign in to your own Claude, ChatGPT or other plan and Switchyard puts it to
  work. There is no Switchyard subscription and nothing is sent to us.
- **Nothing runs until you say so.** A new company starts stopped. You read the plan, then press Resume. Press Stop
  and every session ends at once, in every department.

<p align="center">
  <img src="docs/screens/home.jpg" width="820" alt="The home screen of a new company">
</p>

## A look around

| | |
|---|---|
| <img src="docs/screens/company.jpg" alt="Meeting the company"> | <img src="docs/screens/map.jpg" alt="The company map"> |
| **Meet the company.** Departments, leads and hires, drafted from one sentence about what you do. Rename, remove or add anything. | **The company map.** Who reports to whom, who is working, and what they are working on. |
| <img src="docs/screens/models.jpg" alt="Models"> | <img src="docs/screens/connections.jpg" alt="Connections"> |
| **Models.** Use the plans you already have. Decide which model each kind of work gets. | **Connections.** Plug in the tools your company lives in, and choose which departments may use each one. |
| <img src="docs/screens/office.jpg" alt="The Founder's Office"> | <img src="docs/screens/atlas.jpg" alt="The Atlas"> |
| **The Founder's Office.** The decisions, blockers and reviews that need you, and nothing else. | **The Atlas.** Your company on one board: customers, departments and the tools they run on. |

## What is inside

Switchyard started as the tool we run our own company on. Along the way we built a fair number of things we had not
seen elsewhere. All of it is in this repository.

### The company

- **A real org chart, kept as data.** Departments, an executive for each, managers, and the people they hire. Every
  agent has a role, a charter, a manager and a desk. Hire a role by describing it in a sentence.
- **Work flows up for review.** Nobody marks their own work done. Each piece goes to the manager above with what was
  checked and how. If it comes back, the note goes with it. After a set number of rounds the loop stops and the
  department's executive gets a blocker instead of another retry.
- **Decisions come to you.** Anything that needs the founder waits in one place, the Founder's Office, with the
  reason it was sent up.
- **The Review Room, Town Hall and Coordination Hub.** One place to read what is waiting on review, one for
  company-wide messages, and one for work that crosses departments.
- **The Atlas.** A single board of your company: customers, departments, tools and how they connect.

### The harness

The harness is the part that decides who works on what, when, and with how much. It is the piece we spent the most
time on.

- **A work plan that is worked out, not guessed.** Before anything starts, Switchyard orders every open task so
  nothing begins before the things it depends on, the tasks that unblock the most go first, and every slot your limits
  allow is used. It finds dependency loops and names them. The same plan is shown to you and used to run the company,
  and it gives the same answer every time.
- **One record of everything.** Every action in the company is one line in an append-only log. The whole state of
  the company is rebuilt from that log, so you can always see who did what and why.
- **Rules that are checked, not hoped for.** Every action passes one rule book before it is recorded: who may assign,
  who may approve, who may spend. An agent cannot talk its way past it.
- **Small handoffs.** What one agent hands another stays inside a budget. Long text is kept once and passed by
  reference, and an agent reads it only if it needs it. A burst of updates shares one budget, so a busy day does not
  blow up anyone's context.
- **Knowledge on demand.** An agent's charter, its department's documents and the company's documents are looked up
  when needed instead of being pasted into every prompt.
- **Supervised or autonomous, per department.** A supervised department asks you. An autonomous one carries on inside
  hard lines you set, and records every privileged step it takes. Departments you lead yourself stay supervised.
- **Limits you set.** How many agents may work at once, how many per department, and how much a run may spend.
- **The right model for the work.** Anything that touches code uses the strongest coding model you have, and a run is
  refused rather than quietly moved to a weaker one.

### Safety

- **Starts stopped.** Stop is one button and it ends every session.
- **Fenced runs.** Each run works inside the folders it was given. Keys, sign-in files and `.env` files are behind a
  read fence, and network access is a list you control.
- **Proposes, you apply.** The assistant can suggest changes to the company. Only you can make them happen.
- **Safe imports.** Bring in files, folders or zips. Nothing in them is ever run, and anything risky is left out with
  the reason.

### The workplace

- **A company drive.** A desk for every agent, a shared space, and a place for what you bring in. It is a normal
  folder you can open.
- **A browser of their own.** Agents browse with their own profile and sign-ins, apart from yours. Watch any tab or
  take it over.
- **Sessions you can open.** Every run is a session you can read, follow live, or step into.
- **Export and restore.** One file holds the whole company. Every file in it is checked before a restore writes
  anything, and it moves between Mac, Windows and Linux.

### Beyond the window

- **Message your company.** Talk to the assistant from Telegram, Discord, Slack, iMessage or Signal. Switchyard stays
  in the menu bar with its window closed, so a question from your phone still gets an answer, and anything it proposes
  waits for your yes.
- **Bring your own agent.** Hermes, OpenClaw, Claude, ChatGPT, Grok or any client that speaks MCP (the common way for
  an agent to use outside tools) can read what changed, ask the assistant and act for you. Each connection has its own
  key, and approving reviews is a permission you grant per connection.
- **Several startups, one app.** Switch between companies in place. The one you leave keeps working unless you stopped
  it.
- **Many chats.** Keep separate conversations with the assistant, name them, pin them and search across all of them.
- **In step with work done elsewhere.** Switchyard reads the sessions you ran in Claude Code, Codex, Cursor and Gemini
  inside the folders you pick, and proposes what that changes: tasks that are now done, tasks that are out of date, new
  tasks and ones that went quiet. Nothing is applied until you tick it.
- **Company memory.** Every review that sends work back becomes a lesson the next agent reads before starting. A
  daily review merges repeats and retires what no longer holds.
- **Hire for a job.** Pick a job from a library, and the new hire starts with a mission, first-month goals and an
  onboarding task.
- **Rounds and proposals.** Agents make a regular round of their area and propose work. A yes turns the proposal into
  the proposer's task.

## Get it

Download the build for your computer from the [latest release](https://github.com/mercurial-systems/switchyard/releases/latest).
The release build is older than the source here: the newest features are in this repository and reach the downloads
with the next release. Until then, [build it yourself](#build-it-yourself).

| Your computer | File |
|---|---|
| Mac with Apple silicon (M1 or later) | `Switchyard-1.0.0-arm64.dmg` |
| Windows 10 or 11, 64-bit | `Switchyard-Setup-1.0.0-x64.exe` |
| Ubuntu, Debian and relatives | `Switchyard-1.0.0-amd64.deb` |
| Other Linux | `Switchyard-1.0.0-x86_64.AppImage` |

`SHA256SUMS.txt` in the release lists a checksum for every file, if you want to check your download.

To put agents to work you need at least one model plan signed in on your computer. Switchyard uses the
[Claude Code](https://claude.com/claude-code) you install yourself, and it comes with Codex for ChatGPT plans. The
app walks you through connecting them on your first day.

### Opening an unsigned build

**These builds are not signed yet. We plan to sign them soon.** Until then, each system asks you to approve the app
once.

**macOS**

1. Open the `.dmg` and drag Switchyard into Applications.
2. Open Switchyard. macOS says it cannot check the app. Click **Done**.
3. Open **System Settings → Privacy & Security**, scroll down to the message about Switchyard, and click
   **Open Anyway**. Confirm with your password or Touch ID.

If macOS says the app is damaged instead, it is not. Run this once in Terminal, then open the app again:

```bash
xattr -dr com.apple.quarantine /Applications/Switchyard.app
```

**Windows**

1. Run `Switchyard-Setup-1.0.0-x64.exe`.
2. Windows shows "Windows protected your PC". Click **More info**, then **Run anyway**.
3. Follow the installer. The first time an agent runs, Windows may ask you to approve setting up its sandbox.

**Linux**

On Ubuntu and Debian, install the `.deb`:

```bash
sudo apt install ./Switchyard-1.0.0-amd64.deb
```

On other systems, make the AppImage runnable and start it:

```bash
chmod +x Switchyard-1.0.0-x86_64.AppImage
```

```bash
./Switchyard-1.0.0-x86_64.AppImage
```

Linux does not ask for an approval, but the AppImage needs FUSE, and on recent Ubuntu it can stop with a sandbox
error. If that happens, use the `.deb`.

## Build it yourself

The repository has three parts:

| Folder | What it is |
|---|---|
| [`switchyard/`](switchyard) | The desktop app: Electron, React and the company core (the record, the rules, the work plan, the queues). |
| [`engine/`](engine) | Verity Harness, the engine that runs agent sessions, their sandbox and their tools. |
| [`workbench/`](workbench) | The session interface you see when you open a run. |

To run the app from source you need Node 24:

```bash
cd switchyard && npm ci && npm run build && npm run app
```

Packaging a full build also needs the engine built on the same platform. The steps for all three platforms are in
[`switchyard/RELEASE.md`](switchyard/RELEASE.md).

Run the tests with `npm test` inside `switchyard/`.

## Thanks

Switchyard stands on other people's work, and we want to say so plainly.

- **[Happy](https://github.com/slopus/happy)** and its contributors. Our engine and our session interface are forks
  of the Happy projects, which are MIT licensed. Happy is the coding harness that made it practical to drive real
  coding agents from another program, and Switchyard would not exist in this shape without it. Thank you.
- **[OpenAI Codex](https://github.com/openai/codex)**, Apache 2.0, which ships inside the app unmodified.
- **[Ghostty](https://ghostty.org)**, libSQL, Electron, React and the many other projects listed in the credits.

Every licence and notice is kept in full in [`engine/CREDITS.md`](engine/CREDITS.md),
[`workbench/CREDITS.md`](workbench/CREDITS.md) and [`switchyard/CREDITS.md`](switchyard/CREDITS.md). The logos shown
for models and connections belong to their owners and are used only to name them.

## Licence

Switchyard is released under the [MIT licence](LICENSE). Use it, change it, build on it.

Made by [Mercurial Systems](https://switchyard.verity.dev).

> **Reminder: the apps are not signed yet, and we plan to sign them soon.** Your computer will ask you to approve
> Switchyard the first time you open it. The steps are in [Opening an unsigned build](#opening-an-unsigned-build).
