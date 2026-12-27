// The one builder of run prompt content, for both runtimes (claude -p in core/runtime.mjs, the engine in core/harness.mjs).
// systemBlock: a short role card + the core rules + how to read the rest on demand; byte-identical across runs of the same
// agent (no timestamps), so prompt caching hits. workPrompt: the run's first message; a new session gets compact steps, a
// resumed one only what changed since the agent's last run on the task. App-added context goes through a 300-token budget
// (core/handoff.mjs forwardBrief); the person's own note never does. SWITCHYARD_DEBUG_PROMPTS=1 logs sizes to stderr.
import { readFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { org } from './rules.mjs';
import { CODE_ROOT, WORK_ROOT, branchOf, cacheDir } from './workdir.mjs';
import { BRIEF_TOKENS, budgetBatch, forwardBrief } from './handoff.mjs';
import { knownLine } from './known.mjs';
import { LESSON_OUT, lessonsBlock } from './lessons.mjs';
import { roundLines } from './rounds.mjs';

/** The real implementations; tests pass their own through `deps`. */
export const DEPS = { forwardBrief, budgetBatch, knownLine, lessonsBlock };
const REPO_HOME = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return null; } };
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const cut = (s, n) => { s = oneLine(s); if (s.length <= n) return s; const t = s.slice(0, n - 1); return `${t.slice(0, Math.max(t.lastIndexOf(' '), n * 0.7) | 0).replace(/[\s,;:.]+$/, '')}…`; };

/** company/RULES-CORE.md from the agent's home, else the copy beside this code; a pointer to RULES.md if neither exists. */
export const rulesCore = (home) => (read(join(home, 'company', 'RULES-CORE.md')) ?? read(join(REPO_HOME, 'company', 'RULES-CORE.md')) ?? 'Company rules: company/RULES.md (read it before acting; the rules override any task).').trim();

// The first prose paragraph after line i (no headings, tables, code fences or path shorthands).
function paragraph(lines, i = 0) {
  const out = [];
  for (; i < lines.length; i++) {
    const l = lines[i].trim();
    if (!l) { if (out.length) break; continue; }
    if (/^#/.test(l)) { if (out.length) break; continue; }
    if (!out.length && (/^[|`>]/.test(l) || /shorthand/i.test(l) || /^```/.test(l))) { while (i + 1 < lines.length && lines[i + 1].trim()) i++; continue; }
    out.push(l);
  }
  return out.join(' ').replace(/\*\*|__/g, '');
}
/** The agent's mission in at most `max` chars: a Mission/Mandate/Purpose section of ROLE.md or AGENT.md, else the roster
 * focus, else ROLE.md's first prose paragraph. */
export function missionOf(home, agent, max = 300) {
  const files = ['ROLE.md', 'AGENT.md'].map((f) => read(join(home, agent.dir, f))).filter(Boolean);
  for (const s of files) {
    const lines = s.split('\n');
    const h = lines.findIndex((l) => /^#{2,3}\s+(\d+\.\s*)?(mission|mandate|purpose)\b/i.test(l.trim()));
    if (h >= 0) { const p = paragraph(lines, h + 1); if (p) return cut(p, max); }
  }
  if (agent.focus) return cut(agent.focus, max);
  const p = files[0] ? paragraph(files[0].split('\n')) : '';
  return p ? cut(p, max) : '';
}

/** The agent's first-month goals from ROLE.md's "First month goals" section (hire for a job, core/jobs.mjs), joined in at most `max` chars. */
export function goalsOf(home, agent, max = 320) {
  const s = read(join(home, agent.dir, 'ROLE.md')); if (!s) return '';
  const lines = s.split('\n'); const h = lines.findIndex((l) => /^#{2,3}\s+first[- ]month goals\b/i.test(l.trim()));
  if (h < 0) return '';
  const out = [];
  for (let i = h + 1; i < lines.length && !/^#/.test(lines[i].trim()); i++) { const m = /^\s*[-*]\s+(.*)$/.exec(lines[i]); if (m) out.push(oneLine(m[1])); }
  return out.length ? cut(out.join('; '), max) : '';
}

/** Who the agent is, in about 150 tokens: name, title, id, department, level, manager, reports, folders, write scope, mission. */
export function roleCard({ home, agent, roster, autonomous = false, includeWorkspace = true }) {
  const o = org(roster);
  const dept = o.depts.get(agent.department);
  const reports = o.reportsOf(agent.id);
  const few = reports.slice(0, 3).map((a) => a.name).join(', ');
  const mission = missionOf(home, agent);
  const goals = goalsOf(home, agent);
  return [
    `You are ${agent.name}, ${agent.title} at ${roster.company || 'the company'}. Switchyard id: @${agent.id}.`,
    `Department: ${dept?.name ?? agent.department} (${agent.department}), ${agent.level}; you report to ${o.who(agent.reportsTo)}. Direct reports: ${reports.length ? `${reports.length} (${few}${reports.length > 3 ? ', …' : ''})` : 'none'}.`,
    ...(includeWorkspace ? [
      `Role folder (your cwd): ${join(home, agent.dir)}. Department workspace: ${join(home, 'departments', agent.department, 'workspace')}.`,
      `Write scope: ${autonomous ? `autonomous; company code only in your task's shared repo folders under ${WORK_ROOT}, on its branch.` : 'read-only on company code; write only in your role folder and department workspace.'} \`switchyard\` is your record of work.`,
    ] : []),
    ...(mission ? [`Mission: ${mission}`] : []),
    ...(goals ? [`First-month goals: ${goals}`] : []),
  ].join('\n');
}

/** How the rest is read: on demand, not preloaded. */
export const ON_DEMAND = 'Read on demand: your charter (AGENT.md, SOUL.md, ROLE.md, KNOWLEDGEBASE.md, RESOURCES.md), your department\'s files and the full company/RULES.md are not preloaded. `switchyard kb toc` lists them with their headings; `switchyard kb read <doc> --section <heading>` reads only what the task needs. `switchyard prior <taskId>` shows earlier related work, so nothing is done twice.';

/** The appended system prompt: role card + core rules + on-demand reading. The same bytes on every run of the agent. */
export function systemBlock({ home, agent, roster, autonomous = false }) {
  return [roleCard({ home, agent, roster, autonomous }), rulesCore(home), workbench(home), ON_DEMAND].filter(Boolean).join('\n\n');
}
/** company/WORKBENCH.md, when the company keeps one: where code lives and how to build, test and ship it. */
export const workbench = (home) => (read(join(home, 'company', 'WORKBENCH.md')) ?? read(join(REPO_HOME, 'company', 'WORKBENCH.md')) ?? '').trim();

// ---------------------------------------------------------------- since the agent's last run
/** The agent's last started run on the task (the session being resumed: `sessionId` when given), or null. */
export function lastRunOn(snap, agentId, taskId, { sessionId = null, before = null } = {}) {
  if (!snap || !taskId) return null;
  return snap.runs.filter((r) => r.agentId === agentId && r.taskId === taskId && r.startedAt && r.id !== before && (!sessionId || r.sessionId === sessionId)).at(-1) ?? null;
}

/** What changed on the record for this agent and task since `run` started: new thread messages, mentions, review verdicts,
 * deliverables, decisions and blockers raised or settled, task changes and access changes; the agent's own events are left
 * out. Items are { id, ts, summary, body } in log order. */
export function changesSince(snap, agent, task, run) {
  const events = snap?.events ?? [];
  const from = events.findLastIndex((e) => e.type === 'run.started' && e.data?.id === run.id);
  if (from < 0) return [];
  const o = org(snap.roster);
  const by = (e) => (e.actor === 'system' ? 'the Switchyard' : `@${e.actor}`);
  const dl = (id) => snap.byId.deliverables.get(id), q = (id) => snap.byId.decisions.get(id), b = (id) => snap.byId.blockers.get(id);
  const out = [];
  const add = (e, id, summary, body = '') => out.push({ id, ts: e.ts, summary: oneLine(summary), body: String(body ?? '').trim() });
  for (const e of events.slice(from + 1)) {
    if (e.actor === agent.id) continue;
    const d = e.data ?? {};
    switch (e.type) {
      case 'message.posted': {
        const onTask = task && (d.channel === `task:${task.id}` || d.refs?.taskId === task.id);
        const mention = String(d.text ?? '').includes(`@${agent.id}`);
        if (onTask) add(e, d.id, `${by(e)} on ${task.id}: ${cut(d.text, 120)}`, d.text);
        else if (mention) add(e, d.id, `${by(e)} mentioned you in ${d.channel}: ${cut(d.text, 120)}`, d.text);
        break;
      }
      case 'deliverable.submitted':
        if (task && d.taskId === task.id) add(e, d.id, `${by(e)} delivered ${d.id} on ${task.id}: ${cut(d.title, 100)}`, d.summary);
        else if (dl(d.id)?.reviewer === agent.id) add(e, d.id, `review owed: ${d.id} on ${d.taskId} by ${by(e)}: ${cut(d.title, 100)}`, d.summary);
        break;
      case 'deliverable.reviewed': {
        const x = dl(d.id);
        if (x && ((task && x.taskId === task.id) || x.submittedBy === agent.id)) add(e, d.id, `${d.id} ${d.verdict} by ${by(e)}${d.note ? `: ${cut(d.note, 120)}` : ''}`, d.note);
        break;
      }
      case 'decision.requested': case 'blocker.raised': {
        const x = (e.type === 'decision.requested' ? q : b)(d.id);
        if (x && (x.routedTo === agent.id || (task && (x.taskId ?? x.refs?.taskId) === task.id))) add(e, d.id, `${e.type === 'decision.requested' ? 'decision asked' : 'sent to review'} ${d.id} by ${by(e)}: ${cut(d.title ?? d.summary, 120)}`, d.context ?? d.needs);
        break;
      }
      case 'decision.escalated': case 'blocker.escalated': {
        const x = (e.type === 'decision.escalated' ? q : b)(d.id);
        if (x && x.routedTo === agent.id) add(e, d.id, `${d.id} escalated to you by ${by(e)}${d.note ? `: ${cut(d.note, 100)}` : ''}`, d.note);
        break;
      }
      case 'decision.made': {
        const x = q(d.id);
        if (x && (x.requestedBy === agent.id || (task && x.refs?.taskId === task.id))) add(e, d.id, `${d.id} decided by ${by(e)}: ${cut(d.choice, 120)}`, [d.choice, d.rationale].filter(Boolean).join('\n'));
        break;
      }
      case 'blocker.resolved': {
        const x = b(d.id);
        if (x && (x.raisedBy === agent.id || (task && x.taskId === task.id))) add(e, d.id, `${d.id} ${e.actor === "system" ? "came back to you" : "approved by " + by(e)}: ${cut(d.resolution, 120)}`, d.resolution);
        break;
      }
      case 'task.status': case 'task.assigned': case 'task.handoff': case 'task.repos': case 'task.planned':
        if (task && (d.taskId ?? d.id) === task.id) {
          const what = d.status ?? (d.toDepartment ? `to ${d.toDepartment}${d.toOwnerId ? ` @${d.toOwnerId}` : ''}` : d.ownerId ? `@${d.ownerId}` : d.repos ? d.repos.join(', ') || 'none' : '');
          add(e, task.id, `${task.id} ${e.type.slice(5)} by ${by(e)}: ${what}${d.note ? ` (${cut(d.note, 100)})` : ''}`, d.note);
        }
        break;
      case 'task.created':
        if (d.ownerId === agent.id) add(e, d.id, `new task ${d.id} for you from ${by(e)}: ${cut(d.title, 100)}`, d.outcome);
        break;
      case 'access.granted': case 'access.revoked':
        if (d.agentId === agent.id) add(e, d.scope, `access ${e.type.slice(7)}: ${d.scope}${d.note ? ` (${cut(d.note, 80)})` : ''}`);
        break;
      case 'directive.issued':
        if (!d.departments?.length || d.departments.includes(agent.department)) add(e, d.id, `directive from ${o.name(e.actor)}: ${cut(d.text, 120)}`, d.text);
        break;
      default:
    }
  }
  return out;
}

const renderItem = (it) => `- ${it.ts.slice(0, 16)} ${it.summary}${it.body && it.body.length > 120 ? `\n  ${it.body}` : ''}`;
/** The changes as text within the app-added budget: as is when small; else a budgetBatch brief plus a reference to the
 * full list (forwardBrief saves it, write-once). */
export function deltaText({ stateDir, items, budget = BRIEF_TOKENS, deps = DEPS }) {
  if (!items.length) return '';
  const full = items.map(renderItem).join('\n');
  const fb = deps.forwardBrief({ stateDir, text: full, budget, label: 'since your last run' });
  if (!fb.truncated) return fb.text;
  const brief = deps.budgetBatch(items, { totalChars: Math.max(200, budget * 4 - 80), render: (it) => ({ head: `${it.ts.slice(0, 16)} ${it.summary}`, body: it.body.length > 120 ? it.body : '' }) });
  return `${brief}\n[full text: switchyard handoff read ${fb.ref}]`;
}

/** App-added text (a chained run's note: a rework verdict, a decision, a cleared blocker) within the budget. */
export function appContext({ stateDir, text, budget = BRIEF_TOKENS, deps = DEPS }) {
  if (!text?.trim()) return '';
  return deps.forwardBrief({ stateDir, text: text.trim(), budget, label: 'switchyard note' }).text;
}

// ---------------------------------------------------------------- the work prompt
const reviewCmd = (id) => `\`switchyard review request --task ${id} --review <payments|personal|keys|authority> --summary "..." --needs "..."\``;
/** How every agent works (the standard for every agent): an owner, not a ticket-taker. */
const OWNER_LINES = [
  'How you work: like the best hire this company ever made. You own the outcome, not the instructions. Nobody is coming to unblock you, so you clear every obstacle yourself.',
  '- Stuck? Find another way: another tool, another host, another approach; search the web, read the docs and the source, check the company drive and the knowledge base (`switchyard kb`), ask a teammate (`switchyard say`), test on a company machine (`switchyard fleet`). Try at least three routes before you call something impossible, and write down what you tried.',
  '- A call to make? Make it, within your role, and note why in one line. Your manager can overrule later; waiting costs more than a reversible mistake.',
  '- Only four things wait on a person, the founder: payments, personal information, private keys, and authority & upgrades (upgrading production, changing who controls something). For those, do everything up to the line, then ' + '`switchyard review request --review <category>`' + ' and move on to your next task; it comes back to you the moment it is approved.',
  '- Never end a run waiting. End it with a deliverable, or with real progress recorded and the next step named.',
];
const decisionCmd = (id) => `\`switchyard decision request --task ${id} --title "..." --context "..." --option "..." --option "..."\``;
const MEMORY_OUT = 'Before you stop: rewrite memory/CONTEXT.md and append a dated entry to memory/WORKLOG.md.';
const READ_FIRST = 'Read memory/CONTEXT.md (your own notes) first; read anything else on demand (`switchyard kb`, `switchyard prior`).';

function reviewSteps(task, review) {
  return [
    `2. \`switchyard task show ${task.id}\` for the outcome and the done criteria; read every link and check of ${review.id}.`,
    '3. Judge the deliverable against each done criterion, one by one. Do not change the work yourself.',
    `4. Verdict: \`switchyard review ${review.id} approve --note "..."\` when every criterion is met, else \`switchyard review ${review.id} changes --note "..."\` naming each point to change. Check what you can yourself (open the links, run the checks, look at the live result); judge on that. Do not stop without a verdict.`,
  ];
}

function autonomousLines(task) {
  const branch = branchOf(task.id), repos = task.repos ?? [], cache = cacheDir();
  return [
    `This run is AUTONOMOUS: you have the founder's standing approval to carry ${task.id} to the final deliverable (production, or solved) without stopping to ask. Decide and act.`,
    `- Code: only in each repo's shared folder, ${WORK_ROOT}/<repo>: one per repo, never a copy per task; the Switchyard checks out ${branch} there before your run and other tasks wait while you hold it. ${repos.length
      ? `Repos: ${repos.map((r) => `${r} → ${join(WORK_ROOT, r)} (branch ${branch})`).join('; ')}.`
      : `No repo named yet: if it needs code, \`switchyard task status ${task.id} --repo <name>\` (repeat --repo, folders under ${CODE_ROOT}), then end with \`switchyard say ${task.id} "needs <repo>: next run"\`; you run again once it is checked out.`}`,
    `- ${CODE_ROOT} stays read-only: never edit, commit, push into or \`git status\` it. Push ${branch} to \`upstream\` (never force; \`source\` cannot be pushed). Never switch, delete, rebase or reset another task's switchyard/* branch. Commit what you keep: if another task takes the folder, uncommitted work is stashed under ${branch}. Start from what is live (company/RULES.md A.1b).`,
    `- Builds and tests: where company/WORKBENCH.md says (when it names a build machine: \`switchyard fleet-push <machine> <repo>\`, then \`switchyard fleet <machine> '<build or test>'\`). Light checks: node_modules in the repo folder, npm_config_cache=${join(cache, 'npm')}, CARGO_TARGET_DIR=${join(cache, 'cargo')}/<repo>.`,
    '- Deliver with branch and commit links; your manager reviews, your executive merges and deploys through the documented channel, production is verified, then the task is solved.',
    '- Record each privileged step as you take it: `switchyard autonomy action --kind <code|merge|deploy|server|grant|decision> --summary "..." --target "<repo@branch | unit@host | project>"`.',
    `- Only payments, personal information, private keys, and authority & upgrades need the founder: do everything up to that line, then ${reviewCmd(task.id)} and move on. Using a configured CLI login or the company machines for your work is fine.`,
  ];
}

function harnessLines(harness, autonomous) {
  if (!harness) return [];
  const out = ['Run every `switchyard …` command with your `switchyard` tool: pass the words after `switchyard` as args, e.g. {"args": ["inbox"]}. It always acts as you.'];
  if (!harness.writable) out.push('This run is read-only: you cannot change files, so skip the memory files and put anything worth keeping in your last switchyard update.');
  else if (!autonomous) out.push(`You may write only inside your role folder${harness.workspace ? ' and your department workspace' : ''} in this run.`);
  return out;
}

/**
 * The run's first message. note: the person's own text (whoever started the run): never shortened. appNote: text the app
 * adds (a chained run's note): shortened to the 300-token budget with a handoff reference. resumed: this session already
 * holds the steps, so only what changed since the agent's last run on the task is sent (needs snap). harness =
 * { writable, workspace } for an engine session; review = the deliverable a review run judges. snap enables the [Known]
 * line (new session) and the changes (resumed); stateDir is where over-budget text is saved.
 */
export function workPrompt({ home, stateDir, agent, task, grants = [], note = '', appNote = '', harness = null, review = null, autonomous = false, snap = null, resumed = false, sessionId = null, runId = null, round = null, deps = DEPS }) {
  stateDir ??= join(home, 'state');
  const scopes = grants.map((g) => (typeof g === 'string' ? g : g.scope));
  const app = appContext({ stateDir, text: appNote, deps });
  const tail = [
    ...(scopes.length ? [`Access beyond read-only: ${scopes.join(', ')}. Company code under ${CODE_ROOT} is read-only otherwise.`] : []),
    ...(note ? [`Note from whoever started this run: ${note}`] : []),
    ...(app ? [`From the Switchyard: ${app}`] : []),
  ];
  let lines;
  let lessons = '';
  try { lessons = snap && !review ? (deps.lessonsBlock ?? lessonsBlock)(snap, agent, task) : ''; } catch (e) { if (process.env.SWITCHYARD_DEBUG_PROMPTS === '1') console.error(`[prompts] lessons: ${e.message}`); }
  // A round (core/rounds.mjs): the agent's regular look for work nobody assigned. Short, so it is sent whole even in a resumed session.
  if (round && !task) {
    lines = roundLines({ agent, round, readFirst: READ_FIRST, memoryOut: MEMORY_OUT, lessonOut: LESSON_OUT });
    if (lessons) lines.push(lessons);
    lines.push(...harnessLines(harness, autonomous));
    return [...lines, ...tail].join('\n');
  }
  if (resumed) {
    const last = task && snap ? lastRunOn(snap, agent.id, task.id, { sessionId, before: runId }) : null;
    // An item the app note already carries (a rework verdict, a decision) is not repeated.
    const items = last ? changesSince(snap, agent, task, last).filter((it) => it.id === task.id || !appNote.includes(it.id)) : [];
    const delta = deltaText({ stateDir, items, deps });
    lines = task && review ? [`Continue as reviewer: deliverable ${review.id} ("${review.title}") on task ${task.id}, submitted by @${review.submittedBy}.`, ...reviewSteps(task, review).map((l) => l.replace(/^\d\. /, '- '))]
      : task ? [
        `Continue task ${task.id} ("${task.title}").`,
        ...(last ? [delta ? `Since your last run (${last.startedAt}):\n${delta}` : 'Nothing new on the record since your last run.', `Full thread: \`switchyard task show ${task.id} --since ${last.startedAt}\`.`] : [`\`switchyard task show ${task.id}\` for where it stands.`]),
        ...(autonomous ? [`Autonomous, as before: ${(task.repos ?? []).length ? `${task.repos.join(', ')} on ${branchOf(task.id)}` : 'no repo named yet'}; only the four review categories wait on the founder.`] : []),
        'Clear whatever is in your way yourself. Finish with `switchyard deliver` (or a review request for payments, personal info, private keys, authority & upgrades); then update memory/CONTEXT.md and memory/WORKLOG.md.',
      ] : ['Continue: run `switchyard inbox` and work the most urgent item; settle each with deliver, review, decide or escalate.'];
    if (lessons && task && lessons.includes('raw correction on this task')) lines.push(lessons);
    if (harness && !harness.writable) lines.push('This run is read-only: put anything worth keeping in your last switchyard update.');
    return [...lines, ...tail].join('\n');
  }
  let known = '';
  try { known = task && snap ? deps.knownLine(snap, task) : ''; } catch (e) { if (process.env.SWITCHYARD_DEBUG_PROMPTS === '1') console.error(`[prompts] knownLine: ${e.message}`); }
  lines = task && review ? [
    `Switchyard review run: deliverable ${review.id} ("${review.title}") on task ${task.id}: "${task.title}", submitted by @${review.submittedBy}. You are its reviewer.`,
    `1. ${READ_FIRST}`,
    ...reviewSteps(task, review),
  ] : task ? [
    `Switchyard run on task ${task.id}: "${task.title}".`,
    `1. ${READ_FIRST}`,
    `2. \`switchyard task show ${task.id}\` for the outcome, done criteria, dependencies and thread; \`switchyard inbox\` for anything routed to you.`,
    `3. Progress: \`switchyard state working --task ${task.id}\`; short updates with \`switchyard say ${task.id} "..."\`.`,
    `4. Finish: \`switchyard deliver ${task.id} --title "..." --summary "..." --link <path> --check "what ran: result"\`, ${autonomous ? 'one --link per branch, commit, deployment or file you produced' : 'one --link per file you wrote, in your role folder or your department workspace'}, so the reviewer can open it.`,
    autonomous
      ? `5. Whatever is in your way, clear it yourself (below). A call that is truly above your role: ${decisionCmd(task.id)} (your executive decides it) and keep working on what you can. Payments, personal information, private keys, authority & upgrades: ${reviewCmd(task.id)}, then move on.`
      : `5. This department is supervised: what this run cannot do (a change to company code, a deploy), prepare fully and ask with ${decisionCmd(task.id)}; keep working on what you can. Payments, personal information, private keys, authority & upgrades: ${reviewCmd(task.id)}.`,
    `6. ${MEMORY_OUT}`,
  ] : [
    'Switchyard run without a specific task.',
    `1. ${READ_FIRST}`,
    '2. Run `switchyard inbox` and work the most urgent item: reviews you owe, decisions routed to you, then your tasks.',
    '3. Record progress with `switchyard state` and `switchyard say`; finish each item with `switchyard deliver`, `switchyard review`, `switchyard decide` or `switchyard escalate`.',
    `4. ${MEMORY_OUT}`,
  ];
  if (known) lines.push(known);
  if (!review) lines.push(...OWNER_LINES);
  if (lessons) lines.push(lessons);
  if (!review) lines.push(LESSON_OUT);
  lines.push(...harnessLines(harness, autonomous));
  if (autonomous && task && !review) lines.push(...autonomousLines(task));
  return [...lines, ...tail].join('\n');
}

/** SWITCHYARD_DEBUG_PROMPTS=1: one stderr line per run with the sizes (chars and chars/4 token estimates). */
export function debugPrompts({ agent, task, resumed, system, prompt, env = process.env, log = (m) => console.error(m) }) {
  if (env.SWITCHYARD_DEBUG_PROMPTS !== '1') return;
  const tok = (s) => Math.ceil(String(s ?? '').length / 4);
  log(`[prompts] ${agent.id} ${task?.id ?? 'inbox'} ${resumed ? 'resumed' : 'new'}: system ${String(system ?? '').length} chars (~${tok(system)} tokens), prompt ${String(prompt ?? '').length} chars (~${tok(prompt)} tokens)`);
}

