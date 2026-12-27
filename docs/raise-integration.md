# Raise in Switchyard

Open **Raise** from Home, the sidebar, the Founder’s Office or command search. Use the menu on the Raise page to move between tools. The company sidebar, search, agent cursors and Stop controls stay available. You can browse records and edit decks without a model. To run an agent, choose a provider and press **Resume** in the top bar if the startup is stopped.

| Workspace | What you can do |
| --- | --- |
| Company and overview | Review company details, round targets, commitments and metrics. The roster and company guide fill in missing details. Saved founder edits take precedence. After the first visit, the Founder’s Office can show fundraising totals. |
| Chat | Use Switchyard’s model runtime with Raise tools, conversations and approvals. **Stop all** interrupts the active startup’s Raise work and staff runs. |
| Deck | Choose a template, generate or edit slides, review earlier versions, present, share or export PDF and PPTX. |
| Graph and pipeline | Import investor lists, research contacts, plan introductions and track meetings and follow-ups. A new startup has no imported lists. |
| Data room and applications | Manage files, research forms in the browser, prepare uploads and review submissions. |
| Settings | Check provider availability, review permissions, export the audit log and back up the fundraising records. |

## Ask your team

Select **Ask team** from a Raise page and choose a member of the active startup.

**Ask in Switchyard** starts a read-only staff run in the shared Harness using the teammate’s configured provider. The prompt includes your question, the current section, company context and fundraising totals. Raise leaves investor records out of this brief. The teammate can consult role files and read company records. Switchyard blocks company writes, browser actions and calls to connected services through the staff tool during advice runs. Normal staff run limits and Stop controls apply. The question and response are part of the Switchyard run log.

**Work in Raise** prepares an editable prompt in the Raise composer. Choose a provider and review the draft before sending. The separate fundraising conversation includes the member’s role, reporting line, mission and goals. It uses the current Raise permissions. The member’s existing staff conversation stays separate. You can also start a chat without assigning a role.

The Switchyard cursor toggle applies inside Raise. For delegated work the cursor shows which page the teammate is using. Routine tool names, arguments and results stay out of the cursor and Raise chat.

## Company context

Every message refreshes the company brief, including in existing conversations. The selected provider receives the startup’s description, departments, product and pricing excerpts, matching operating records and founder profile edits when available. Review the sources on **Company** before using dated information in a deck or application.

Agents can request more evidence through three read-only tools.

| Tool | Scope |
| --- | --- |
| `switchyard_brief` | Refresh the summary and list repositories linked to current or past work. |
| `switchyard_search` | Search company-wide memory, goals, decisions, tasks, Atlas, the company guide, glossary, knowledge notes and inventory. |
| `switchyard_source` | Search excerpts of tracked local files in repositories linked to non-cancelled tasks in this startup. The tool reads from Switchyard’s work and code roots. It cannot change files, fetch missing repositories or establish what is deployed. |

The brief skips personal memory, chat history and investor records. Source filtering is best effort. Keep secrets out of company documents and source files. Other Raise tools can read fundraising records. A selected provider can receive prompts, retrieved records and tool results. External agent programs also have their own operating system permissions. Enable only programs you trust.

## Approvals and storage

Review requests to send, publish, share or submit under **Approvals**. **Full Access** can approve new requests automatically while enabled. Existing pending requests still need review. Stop a running task before changing its permissions.

Raise stores each startup’s data under `r/<workspace-id>` in Switchyard’s user data directory. The ID uses the first 16 hexadecimal digits of the SHA-256 digest of the startup’s canonical folder path. Moving or renaming the startup changes its ID. **Back up Raise in its own settings before moving a startup.** The Switchyard company ZIP excludes the separate Raise directory. The operating system protects the key for the encrypted database and data room.

Each startup has its own browser session, tool endpoint, local records and IPC handlers. A run already in progress can continue in the background when you switch startups. **Stop all** applies to the startup on screen. Standalone Runway profiles, conversations, decks and permissions stay separate. The build takes no investor list or personal profile as input.

## Development and verification

Follow [Build it yourself](../README.md#build-it-yourself). From `switchyard/`, run `npm run build` and `npm run app`. The same build covers the shell, editor, tools and desktop bridge.

Raise is a route in the main React tree. The shell opens the fundraising tools on demand. Switchyard’s main process keeps one set of records and permissions per startup. Only the research browser needs a web view. Deck exports use an offscreen print route with read-only access to the selected deck.

Run `npm test` for unit tests and type checks. Run `npm run test:raise` after building to exercise the sidebar, in-page navigation, a scripted session, deck exports and Stop. With no startup overrides, `node scripts/raise-isolation.mjs` checks that decks stay separate across two disposable companies. To test an installed copy, set `SWITCHYARD_FRAME_APP` to the [packaged executable](../switchyard/RELEASE.md#checking-the-package).
