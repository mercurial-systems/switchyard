# Designing with Switchyard Code

Describe who will use the interface and the most important task they need to finish. Mention visual
constraints and point to any local brand assets or design files. For example, try this in a trusted
project with a working static build.

> Build a scheduling dashboard for a small repair shop. A dispatcher needs to spot a blocked job
> and assign another technician from a phone. Use the current type and colors. Keep the selected
> day and crew visible when moving between the board and job details. Test a failed reassignment.

## What the runtime does

Code includes design guidance in the normal request to the selected agent. It uses the current
request, recent user requests for follow-ups, and a bounded inventory of local fonts, art,
components and styles. The host uses file metadata for that inventory. The agent may read relevant
files with its own permissions. No skill installer or online lookup runs when you start a task.

| Requested surface | What Code asks the agent to design |
| --- | --- |
| Product workspace | The main decision, its next action and a return path that preserves context |
| Marketing or editorial page | A distinct first impression, purposeful art direction, evidence and a clear next step |
| Storefront or booking flow | Discovery, comparison, prices, changing availability, error recovery and confirmation |
| Component | Fit with its parent, keyboard behavior, focus, nesting, validation and the full range of interaction states |

Depending on the request, Code also adds specific guidance for charts, large collections, data
entry, motion, collections of artwork, time-based views and long-form reading. The user’s brief and the existing product take priority.
Classification is heuristic. Name the screen or interaction you want to change if a follow-up
could refer to several parts of the project.

## Using Deep build

Select an installed ACP agent in **Code**, choose **Full access** and enable **Deep build this turn**.
Review the project, provider and requested access in the confirmation dialog. The agent can run
commands and access files and the network with your operating system permissions. Use trusted
agents and projects. This setting resets after sending. Project checks can execute local code.

Deep build allows up to three reviews, six token-cutoff continuations and two extra repairs.
After an ACP `max_tokens` response with no pending tool or permission request, a fresh
session receives the original task, steering, recent tracked paths and bounded plan notes.
Switchyard asks it to inspect partial work before proceeding. Two consecutive cutoffs without a tracked
file change or newly completed plan item halt recovery. File metadata and plan reports are
progress signals only. They cannot prove correctness. Cancellation, refusals, transport
failures and provider request limits never trigger this recovery. These additional calls
consume provider quota. Use **Stop** in Code to interrupt the turn. For a smaller change, leave
Deep build off. A token or cost cap, a request to skip checks, or an advice-only request disables
the extra Deep build passes. Standard Code behavior still applies.

### When a single pass is enough

For implementation work, Code asks the agent to batch independent reads and keep the
handoff brief. Explicit requests for explanations, documentation and other deliverables
take precedence. Reviewers receive the names of successful host checks so they can
focus on uncovered behavior. They should repeat checks after edits, when evidence is
uncertain or when asked. Project commands run in order. The fallback syntax checker
can inspect up to three independent files at once.

For a new, narrowly scoped task naming the only JavaScript module in a small project,
Deep build can finish after the first pass. Switchyard checks the visible file inventory
and runs the existing Node test command with coverage enabled. At least three tests must
pass, with none skipped or pending. The report must show 100% line, branch and function
coverage for the changed module. Switchyard checks the inventory again after testing.
The transcript records **Verified focused change** when the extra review is skipped.

This shortcut is conservative. A broader edit, missing coverage, user steering, incomplete
agent plan, specialist request or a flagged risk such as concurrency keeps normal review.
Coverage measures execution and cannot establish that the tests express every requirement.
Ask for an explicit review in the brief to keep that pass.

For web work in Deep build, Code can also inspect up to two small specification files explicitly
named in the request. It recognizes `brief`, `spec`, `specification`, `requirements`, `prd`, `design`
and `acceptance` with a `.md` or `.txt` extension at the project root or inside `docs/`. The host
skips files over 32 KiB and links. The scan selects predefined questions, such as whether undo
preserves an unrelated edit. It does not pass through file text. Your coding agent can still
read files with its own permissions.

1. **Workflow review** asks the agent to trace acceptance criteria and test failure cases. A bounded
   scan of source files supplies leads about common issues such as placeholder controls, lost
   edits, date conversions, failed storage and missing tests. It prioritizes edited files. For web
   work, it also looks for terms related to requested behavior in up to 12 changed JavaScript or
   TypeScript test files. A missing term suggests what to check next. A match cannot establish
   test coverage or a working feature. Code distinguishes navigation-only browser samples from
   tests with both user input and assertions. When a project declares Playwright it suggests
   using an existing local installation and a fresh browser context if permitted.
2. **Visual review** uses available measurements and, with separate permission, rendered images.
   It asks the agent to check what attracts attention, how the important action works and how
   each screen adapts to a smaller display. Turn off **Review websites** to skip local renders and
   the visual pass.
3. **Final verification** checks the last edits or unresolved findings against the request. Code
   can skip this pass when there is no further change or outstanding check. The runtime bounds
   its automatic verification to six rounds, including the initial build. Two extra repair
   requests are reserved for distinct failing check reports following additional edits. If the last browser
   inspection was unavailable or flagged issues, the handoff notes this separately.

**Consult specialists this turn** separately permits two parallel ACP sessions with selected project
excerpts. In Deep build they get different, bounded, line-referenced samples. They can use more quota.
Only the primary agent receives approved previews. Stop requests prevent further sharing once
processed. They cannot recall content already sent to a provider.

## How visual checks work

For an edited static site or a fresh static build, the host renders the local entry in temporary,
offline Chromium views with no app preload. Desktop and phone images appear in the transcript.
**Share previews this turn** allows a compatible ACP provider to receive up to two images for visual
review. Leave this off to send the host's text observations without those images. Screenshots can
contain private project content.

| Deep build viewport | What the host samples |
| --- | --- |
| 1280 × 800 | Desktop layout, screenshot and up to eight Tab stops after capture |
| 820 × 1024 | Intermediate breakpoints and control reachability |
| 390 × 844 | Phone layout and screenshot |
| 320 × 640 | Narrow reflow and long motion effects with reduced motion enabled |

The inspector checks for missing assets, errors, overflow, covered controls, clipping, stretched
images, overlapping text, cut-off SVG labels, heading levels, likely missing labels, small
targets, visual consistency and low estimated contrast on
simple backgrounds. It reports aggregate findings. It checks layouts without entering data by default.
The loaded page can react to focus. Remote assets are blocked, so compare the real site as well
when remote content is essential. A missing entry, failed build or unavailable inspector can
prevent visual verification. These samples cannot certify accessibility, usability or visual quality.

A row of similar numeric controls near the top of the page can prompt a design question about
where users should act. This observation is advisory and does not fail the page. Separately, Code
can spot several differently labeled summary controls pointing at the same unfiltered route.
Verify that selecting a metric reveals exactly the records contributing to its value.

## Trying forms offline

With Deep build and Review websites enabled, choose **Try forms offline** for one turn to sample
creation flows. After capturing the untouched views, the inspector uses separate disposable
desktop views for the home screen and up to four recognized navigation paths. It looks for
simple English buttons such as **New project**, opens a form, fills supported inputs with
synthetic values and tries the matching add, create or save action. Each attempt can trigger page
scripts. The inspector blocks external requests, permissions, downloads and normal form navigation.
The ACP agent itself retains Full access.

The check skips unsupported controls, password fields, explicit form destinations and ambiguous
actions. It sends no post-interaction screenshots. Only counts and fixed observations about a
limited set of record types go into its report. The inspector can fill simple required dates and
choices. It flags missing field labels, dialogs that leave focus behind, disabled save actions
and visible validation errors. An exception or a dialog remaining open is a
lead for investigation. A synthetic submission is an attempt. Test actual persistence, validation,
editing, deletion and recovery separately. Turning the option off leaves normal visual checks available.

## Design references

Switchyard implements its own guidance and checks. The following public resources informed it.

- [Anthropic Frontend Design](https://github.com/anthropics/skills/blob/main/skills/frontend-design/SKILL.md) and [Taste Skill](https://github.com/Leonxlnx/taste-skill) informed visual direction, typography and checking the result in a browser.
- [Impeccable](https://github.com/pbakaus/impeccable/blob/main/skill/SKILL.src.md) informed how refinements preserve the existing product and how critique leads to targeted changes.
- [UI UX Pro Max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) informed matching design choices to product type.
- [Vercel Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines/blob/main/command.md) and [WAI-ARIA patterns](https://www.w3.org/WAI/ARIA/apg/patterns/) informed control behavior, forms, labels and focus checks.
- W3C guidance on [reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html) and [target size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) informed narrow layouts and hit area checks. These checks flag items for inspection because legitimate exceptions exist.
