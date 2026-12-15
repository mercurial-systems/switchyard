// The agent bridge: lets the founder's own always-on agent (Hermes Agent, OpenClaw and the other claws, Grok, Claude,
// ChatGPT or any MCP client) run this company from whatever channel that agent lives on: iMessage, WhatsApp, Telegram,
// Discord, Slack, its own app. One tool set, served two ways:
//   - stdio MCP: `switchyard mcp` (the agent starts it on this computer; the folder is the company), and
//   - streamable-HTTP MCP + a plain JSON API, served by the open app (electron/bridge.cjs) behind a bearer token.
// Every tool is the founder's own CLI call (cli/switchyard.mjs run), so the record's rules apply exactly as in the app.
// Approving a review item (payments, personal info, private keys, authority) is off unless the founder allows it for
// that connection. Pure Node: no Electron here.
import { load, ceoItems } from './store.mjs';
import { REVIEW_LABEL } from './review.mjs';

export const BRIDGE_VERSION = '1.0.0';
export const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

const S = (props, required = []) => ({ type: 'object', properties: props, required, additionalProperties: false });
const str = (description) => ({ type: 'string', description });

/** The tools. `argv(args)` is the founder's CLI call; `app` marks one only the open app can answer. */
export const TOOLS = [
  { name: 'switchyard_overview', title: 'Company overview', readOnly: true,
    description: 'The founder\'s brief: goals, every department\'s health and latest report, what is in review, recent approvals. Start here.',
    input: S({ department: str('optional department id for that department\'s brief instead') }),
    argv: (a) => ['brief', ...(a.department ? [a.department] : [])] },
  { name: 'switchyard_needs_me', title: 'What needs the founder', readOnly: true,
    description: 'Only what waits on the founder: review items (payments, personal info, private keys, authority & upgrades), decisions sent to the founder, deliverables awaiting sign-off. Each with its id.',
    input: S({}), local: (_a, ctx) => needsYou(ctx) },
  { name: 'switchyard_updates', title: 'What changed', readOnly: true,
    description: 'What happened since a cursor: work delivered, tasks done, items sent to review, decisions, messages to the founder. Returns a new cursor; pass it next time. Use it on a schedule to tell the founder about anything that needs them.',
    input: S({ since: { type: 'integer', description: 'the cursor from the last call; leave out for the last 20 changes' } }), local: (a, ctx) => updates(ctx, a.since) },
  { name: 'switchyard_team', title: 'The team', readOnly: true, description: 'Departments, executives, managers and agents, and what each is doing right now.',
    input: S({ department: str('optional department id') }), argv: (a) => ['team', ...(a.department ? [a.department] : [])] },
  { name: 'switchyard_tasks', title: 'List tasks', readOnly: true, description: 'Tasks, newest first. Filter by department or status.',
    input: S({ department: str('department id'), status: { type: 'string', enum: ['todo', 'in_progress', 'blocked', 'in_review', 'done', 'cancelled'] }, page: { type: 'integer' } }),
    argv: (a) => ['task', 'list', ...(a.department ? ['--dept', a.department] : []), ...(a.status ? ['--status', a.status] : []), ...(a.page ? ['--page', String(a.page)] : [])] },
  { name: 'switchyard_task', title: 'Show a task', readOnly: true, description: 'One task in full: done criteria, owner, thread, deliverables, review items and decisions.',
    input: S({ id: str('task id, T-xxxxxx') }, ['id']), argv: (a) => ['task', 'show', a.id] },
  { name: 'switchyard_create_task', title: 'Give the company work', description: 'Create a task for a department. Its executive assigns it and the agents start on it (unless Stop is on).',
    input: S({ title: str('short title'), outcome: str('what is true when it is done'), done: { type: 'array', items: { type: 'string' }, description: 'done criteria, one per item' }, department: str('department id (see switchyard_team)'), priority: { type: 'string', enum: ['P0', 'P1', 'P2', 'P3'] } }, ['title', 'outcome', 'department']),
    argv: (a) => ['task', 'create', '--title', a.title, '--outcome', a.outcome, '--dept', a.department, ...(a.done?.length ? a.done : [a.outcome]).flatMap((d) => ['--done', d]), ...(a.priority ? ['--priority', a.priority] : [])] },
  { name: 'switchyard_goal', title: 'Set a company goal', description: 'Create a company goal the departments plan work toward.',
    input: S({ title: str('short title'), outcome: str('the outcome'), criteria: { type: 'array', items: { type: 'string' } } }, ['title', 'outcome']),
    argv: (a) => ['goal', 'create', '--title', a.title, '--outcome', a.outcome, '--level', 'company', ...(a.criteria?.length ? a.criteria : [a.outcome]).flatMap((c) => ['--criteria', c])] },
  { name: 'switchyard_say', title: 'Post a message', description: 'Post as the founder in Town Hall, the Coordination Hub, a department channel or a task thread.',
    input: S({ where: str('townhall, hub, dept:<department id>, or a task id T-xxxxxx'), text: str('the message') }, ['where', 'text']), argv: (a) => ['say', a.where, a.text] },
  { name: 'switchyard_decide', title: 'Make a decision', description: 'Answer a decision sent to the founder (Q-xxxxxx) with the choice and why.',
    input: S({ id: str('decision id, Q-xxxxxx'), choice: str('the option chosen, or your own answer'), why: str('the reason, one or two sentences') }, ['id', 'choice', 'why']),
    argv: (a) => ['decide', a.id, '--choice', a.choice, '--why', a.why] },
  { name: 'switchyard_sign_off', title: 'Sign off delivered work', description: 'Approve a deliverable (D-xxxxxx) or send it back with changes.',
    input: S({ id: str('deliverable id, D-xxxxxx'), verdict: { type: 'string', enum: ['approve', 'changes'] }, note: str('what is good, or what to change') }, ['id', 'verdict', 'note']),
    argv: (a) => ['review', a.id, a.verdict, '--note', a.note] },
  { name: 'switchyard_approve_review', title: 'Approve a review item', approve: true,
    description: 'Approve a review item (B-xxxxxx: payments, personal info, private keys, authority & upgrades); the task goes back into production. Only works when the founder allowed this connection to approve review items.',
    input: S({ id: str('review item id, B-xxxxxx'), note: str('what is approved and any condition') }, ['id', 'note']), argv: (a) => ['approve', a.id, '--note', a.note] },
  { name: 'switchyard_stop', title: 'Stop all work', description: 'The master Stop: no new run starts until resumed. Runs already going finish.',
    input: S({ note: str('why, optional') }), argv: (a) => ['stop', ...(a.note ? ['--note', a.note] : [])] },
  { name: 'switchyard_resume', title: 'Resume work', description: 'Lift the master Stop so the agents start working again.',
    input: S({ note: str('optional') }), argv: (a) => ['resume', ...(a.note ? ['--note', a.note] : [])] },
  { name: 'switchyard_ask', title: 'Ask the Switchyard assistant', readOnly: true, app: true,
    description: 'Ask the founder\'s Switchyard assistant anything about the company in plain words ("how is launch going?", "who is behind?"). It reads the whole record and answers. Needs the Switchyard app open.',
    input: S({ message: str('the question or request') }, ['message']) },
  { name: 'switchyard_log', title: 'Recent activity', readOnly: true, description: 'The last N events in the record.',
    input: S({ n: { type: 'integer', description: 'how many, up to 100 (default 20)' } }), argv: (a) => ['log', String(Math.min(100, Math.max(1, a.n ?? 20)))] },
];

/** The tool list as MCP shows it, without approve when the connection may not approve. */
export function toolList({ canApprove = false } = {}) {
  return TOOLS.filter((t) => canApprove || !t.approve).map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.input, annotations: { title: t.title, readOnlyHint: Boolean(t.readOnly), destructiveHint: false, openWorldHint: false } }));
}

function needsYou(ctx) {
  const snap = load(ctx.loc); const c = ceoItems(snap);
  const L = [];
  for (const b of c.blockers) L.push(`REVIEW ${b.id} [${REVIEW_LABEL[b.hardLine] ?? b.hardLine ?? 'review'}] ${b.summary}${b.needs ? ` — needs: ${b.needs}` : ''}${b.taskId ? ` (task ${b.taskId})` : ''}`);
  for (const q of c.decisions) L.push(`DECISION ${q.id} ${q.title}${q.options?.length ? ` — options: ${q.options.join(' | ')}` : ''}${q.recommendation ? ` — recommended: ${q.recommendation}` : ''}`);
  for (const d of c.reviews) L.push(`SIGN-OFF ${d.id} ${d.title}${d.taskId ? ` (task ${d.taskId})` : ''}${d.summary ? ` — ${String(d.summary).slice(0, 200)}` : ''}`);
  const stop = snap.settings?.autonomyPaused ? 'Stop is ON: no agent starts work until you resume.' : 'Work is running.';
  return { text: L.length ? `${L.length} waiting on you:\n${L.join('\n')}\n\n${stop}` : `Nothing needs you right now. ${stop}`, json: { reviews: c.blockers, decisions: c.decisions, signOffs: c.reviews, stopped: Boolean(snap.settings?.autonomyPaused) } };
}

const WORTH = new Set(['deliverable.submitted', 'deliverable.reviewed', 'blocker.raised', 'blocker.resolved', 'decision.requested', 'decision.made', 'task.created', 'goal.created', 'autonomy.paused', 'autonomy.resumed', 'message.posted']);
/** Changes since a cursor (the event count). A message counts only when it names the founder or is a department report. */
export function updates(ctx, since) {
  const snap = load(ctx.loc); const evs = snap.events; const end = evs.length;
  const from = Number.isInteger(since) && since >= 0 && since <= end ? since : Math.max(0, end - 20);
  const ci = ceoItems(snap); const open = new Set([...ci.blockers, ...ci.decisions, ...ci.reviews].map((x) => x.id));
  const toFounder = new RegExp(`@?(${String(snap.founderId).replace(/[^a-z0-9-]/gi, '')}|founder)\\b`, 'i');
  const name = (id) => (id === 'system' ? 'Switchyard' : snap.roster.agents.find((a) => a.id === id)?.name ?? (id === snap.founderId ? snap.roster.ceo?.name ?? 'the founder' : id));
  const out = [];
  for (let i = from; i < end; i++) {
    const e = evs[i]; if (!WORTH.has(e.type)) continue;
    const d = e.data ?? {};
    if (e.type === 'message.posted' && !(d.kind === 'report' || toFounder.test(d.text ?? ''))) continue;
    const what = {
      'deliverable.submitted': () => `${name(e.actor)} delivered ${d.id}: ${d.title}${open.has(d.id) ? ' — waiting for your sign-off' : ''}`,
      'deliverable.reviewed': () => `${d.id} ${d.verdict === 'approve' ? 'approved' : 'sent back for changes'} by ${name(e.actor)}`,
      'blocker.raised': () => `${name(e.actor)} sent ${d.taskId ?? 'work'} to review (${REVIEW_LABEL[d.hardLine] ?? 'review'}) as ${d.id}: ${d.summary}${open.has(d.id) ? ' — waiting for you' : ''}`,
      'blocker.resolved': () => `${d.id} ${e.actor === 'system' ? 'handed back' : `approved by ${name(e.actor)}`}`,
      'decision.requested': () => `${name(e.actor)} asks: ${d.title} (${d.id})${open.has(d.id) ? ' — your decision' : ''}`,
      'decision.made': () => `${name(e.actor)} decided ${d.id}: ${d.choice}`,
      'task.created': () => `New task ${d.id} in ${d.department}: ${d.title}`,
      'goal.created': () => `New goal ${d.id}: ${d.title}`,
      'autonomy.paused': () => 'Stop is on: no new work starts',
      'autonomy.resumed': () => 'Work resumed',
      'message.posted': () => `${name(e.actor)}${d.kind === 'report' ? ' (report)' : ''}: ${String(d.text ?? '').split('\n')[0].slice(0, 220)}`,
    }[e.type]();
    out.push({ seq: i + 1, ts: e.ts, type: e.type, text: what, needsYou: open.has(d.id) });
  }
  const shown = out.slice(-60);
  return { text: `${shown.length ? shown.map((x) => `${x.needsYou ? '• NEEDS YOU ' : '• '}${x.text}`).join('\n') : 'Nothing new.'}\n\ncursor: ${end} (pass since=${end} next time)`, json: { cursor: end, items: shown } };
}

/** Run one tool as the founder. ctx: { loc, run(argv) -> {text,json}, canApprove, ask(message) -> Promise<string> } */
export async function callTool(name, args, ctx) {
  const t = TOOLS.find((x) => x.name === name);
  if (!t) return { isError: true, text: `unknown tool "${name}"` };
  if (t.approve && !ctx.canApprove) return { isError: true, text: 'This connection may not approve review items (payments, personal info, private keys, authority). Approve it in the Switchyard app, or let this agent approve review items in Switchyard > Your agents.' };
  const a = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
  for (const k of t.input.required ?? []) if (a[k] === undefined || a[k] === null || a[k] === '') return { isError: true, text: `${k} is required` };
  try {
    if (t.app) { if (!ctx.ask) return { isError: true, text: 'The Switchyard assistant answers only while the Switchyard app is open on this computer.' }; return { text: await ctx.ask(String(a.message)) }; }
    const r = t.local ? t.local(a, ctx) : ctx.run(t.argv(a));
    return { text: String(r.text ?? ''), json: r.json };
  } catch (e) { return { isError: true, text: String(e?.message ?? e).replace(/^switchyard: /, '') }; }
}

const INSTRUCTIONS = 'Switchyard runs a company of AI agents for the founder. You speak for the founder. Start with switchyard_needs_me or switchyard_overview. Give work with switchyard_create_task, answer decisions with switchyard_decide, sign off deliverables with switchyard_sign_off. Agents clear their own obstacles; only payments, personal info, private keys and authority & upgrades come to the founder as review items. Check switchyard_updates on a schedule and tell the founder only about items marked NEEDS YOU and finished work. Never approve a review item without the founder\'s explicit yes in this conversation.';

/** One JSON-RPC message in, the reply out (null for a notification). */
export async function handleRpc(msg, ctx) {
  const reply = (result) => ({ jsonrpc: '2.0', id: msg.id, result });
  const error = (code, message) => ({ jsonrpc: '2.0', id: msg.id ?? null, error: { code, message } });
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return error(-32600, 'invalid request');
  const isNote = msg.id === undefined || msg.id === null;
  switch (msg.method) {
    case 'initialize': {
      const want = msg.params?.protocolVersion; const v = PROTOCOL_VERSIONS.includes(want) ? want : PROTOCOL_VERSIONS[0];
      return reply({ protocolVersion: v, capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'switchyard', title: ctx.company ? `Switchyard · ${ctx.company}` : 'Switchyard', version: BRIDGE_VERSION }, instructions: INSTRUCTIONS });
    }
    case 'ping': return reply({});
    case 'tools/list': return reply({ tools: toolList(ctx) });
    case 'tools/call': {
      const r = await callTool(msg.params?.name, msg.params?.arguments ?? {}, ctx);
      return reply({ content: [{ type: 'text', text: r.text }], isError: Boolean(r.isError) });
    }
    case 'resources/list': return reply({ resources: [] });
    case 'prompts/list': return reply({ prompts: [] });
    default: return isNote ? null : error(-32601, `method not found: ${msg.method}`);
  }
}

/** stdio MCP: newline-delimited JSON-RPC on stdin/stdout (the agent starts `switchyard mcp`). */
export function serveStdio(ctx, { input = process.stdin, output = process.stdout } = {}) {
  let buf = '';
  input.setEncoding('utf8');
  input.on('data', (d) => {
    buf += d; let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue;
      let msg; try { msg = JSON.parse(line); } catch { output.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }) + '\n'); continue; }
      const many = Array.isArray(msg) ? msg : [msg];
      void Promise.all(many.map((m) => handleRpc(m, ctx).catch((e) => ({ jsonrpc: '2.0', id: m?.id ?? null, error: { code: -32603, message: String(e?.message ?? e) } }))))
        .then((rs) => { const out = rs.filter(Boolean); if (out.length) output.write(JSON.stringify(Array.isArray(msg) ? out : out[0]) + '\n'); });
    }
  });
  return new Promise((resolve) => input.on('end', resolve));
}

/** The skill file an agent installs (Hermes, OpenClaw and every agentskills.io-style agent read SKILL.md). */
export function skillMarkdown({ company = 'your company', http = null } = {}) {
  return `---
name: switchyard
description: Run ${company} through Switchyard, the founder's company of AI agents. Use when the founder asks about the company, its departments, tasks, goals, reviews or decisions, wants to give the company work, approve or sign off something, or stop/resume the agents.
version: ${BRIDGE_VERSION}
metadata:
  openclaw:
    emoji: "🛤️"
    homepage: https://github.com/mercurial-systems/switchyard
---

# Switchyard

Switchyard runs ${company} with a team of AI agents organized into departments. You talk to it for the founder through
the \`switchyard\` MCP server${http ? ` (or its HTTP endpoint ${http})` : ''}.

## What to do
- "What's going on?" → \`switchyard_needs_me\` first, then \`switchyard_overview\` if they want more.
- Work for the company → \`switchyard_create_task\` (pick the department from \`switchyard_team\`).
- A decision sent to the founder (Q-…) → ask the founder, then \`switchyard_decide\` with their choice and reason.
- Finished work waiting for sign-off (D-…) → summarize it, then \`switchyard_sign_off\`.
- Review items (B-…) are payments, personal information, private keys and authority & upgrades. Read the item to the
  founder in full and approve only on their explicit yes in this conversation, never on your own.
- Anything about the company in plain words → \`switchyard_ask\`.
- "Stop everything" → \`switchyard_stop\`; "go" → \`switchyard_resume\`.

## Staying on top of it
Every 15 minutes (a cron job / scheduled task), call \`switchyard_updates\` with the last cursor you saved and message
the founder on their usual channel only about lines marked NEEDS YOU and finished work. Keep it short: one line each,
with the id, so they can answer "approve D-ab12cd" or "go with option 2 on Q-…".
`;
}
