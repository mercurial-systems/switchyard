// Rounds and proposals: agents that find their own work. An agent on rounds gets a regular run with no task (every hour,
// day or week), checks what it watches against its mission and goals, and proposes the work that matters most. A proposal
// is a decision request ("Do it" / "Not now") routed like any other: to the agent's manager, its executive in an autonomous
// department, or the founder. A yes becomes the agent's task by itself. Nothing here starts while the master STOP is on.
// The same file holds connection asks: an agent refused by a connection it is not allowed to use asks the founder instead of
// failing silently; a yes opens that connection to the agent's department (electron/connections.cjs applies it).
// Node built-ins only.

export const ROUND_EVERY = { off: 0, hour: 3_600_000, day: 86_400_000, week: 7 * 86_400_000 };
export const PROPOSAL_YES = 'Do it';
export const PROPOSAL_NO = 'Not now';
export const ASK_YES = 'Allow';
export const ASK_NO = 'Not now';
/** The first round of a newly set schedule waits at most this long (so a new hire's onboarding task comes first). */
export const FIRST_ROUND_MS = 20 * 60_000;

const str = (v) => typeof v === 'string' && v.trim() !== '';
const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** The rules for round.set: who may put an agent on rounds (the founder, the agent's managers, its executive). */
export function roundRules({ fail, oneOf }) {
  return {
    'round.set'(c) {
      const { d, o, actor } = c;
      const agentId = c.agent(d.agentId);
      const every = oneOf(d.every ?? 'day', Object.keys(ROUND_EVERY), 'every');
      if (c.isAgent && !(o.chain(agentId).includes(actor) || o.execOf(o.deptOf(agentId)) === actor)) fail(`${o.who(agentId)}'s rounds are set by the founder or their managers`);
      if (!(c.isFounder || c.isAgent)) fail('rounds are set by the founder or a manager');
      const watches = (Array.isArray(d.watches) ? d.watches : d.watches == null ? null : [d.watches]);
      const list = watches == null ? null : [...new Set(watches.map((w) => clip(w, 120)).filter(Boolean))].slice(0, 12);
      return { agentId, every, watches: list };
    },
  };
}

/** Fold round.set into snap.rounds: { [agentId]: { every, watches, setBy, setAt } }. */
export function foldRound(rounds, e) {
  if (e.type !== 'round.set') return false;
  const d = e.data ?? {}; const was = rounds[d.agentId];
  rounds[d.agentId] = { every: d.every, watches: d.watches ?? was?.watches ?? [], setBy: e.actor, setAt: e.ts };
  return true;
}

const ts = (x) => (x ? Date.parse(x) : NaN);
/** When the agent's next round is due (ms since epoch), or null when it is off. */
export function nextRoundAt(snap, agentId) {
  const r = snap.rounds?.[agentId]; const every = ROUND_EVERY[r?.every] ?? 0;
  if (!every) return null;
  const last = snap.runs.filter((x) => x.agentId === agentId && x.kind === 'round').at(-1);
  const from = last ? ts(last.requestedAt ?? last.startedAt) : ts(r.setAt);
  return last ? from + every : from + Math.min(every, FIRST_ROUND_MS);
}

/** The round runs due now (run.requested as the Switchyard), none while the STOP is on or one is already open. */
export function roundEvents(snap, now = Date.now()) {
  if (snap.settings?.autonomyPaused) return [];
  const out = [];
  for (const [agentId, r] of Object.entries(snap.rounds ?? {})) {
    if (!ROUND_EVERY[r.every] || !snap.byId.agents.has(agentId)) continue;
    const open = snap.runs.some((x) => x.agentId === agentId && x.kind === 'round' && ['requested', 'running'].includes(x.status) && (x.status !== 'running' || x.live));
    if (open) continue;
    const due = nextRoundAt(snap, agentId);
    if (due != null && now >= due) out.push({ actor: 'system', type: 'run.requested', data: { agentId, kind: 'round', prompt: '' } });
  }
  return out;
}

/** The steps of a round run (core/promptBlocks.mjs workPrompt). */
export function roundLines({ agent, round, readFirst, memoryOut, lessonOut }) {
  const watches = (round?.watches ?? []).filter(Boolean);
  return [
    'Switchyard round: nobody assigned this run. It is your regular check on your job, the way a good colleague notices what needs doing without being asked.',
    `1. ${readFirst} Re-read the Mission and First month goals in your ROLE.md.`,
    `2. Look at what you watch: ${watches.length ? watches.join('; ') : 'what your mission depends on'}. Connected apps: \`switchyard connections\`, then \`switchyard use <app> <tool> '{...}'\`; the web: \`switchyard browser\`; files: \`switchyard drive\`. If an app refuses you, the founder is asked for you; never work around access.`,
    `3. See what is already in hand so you never duplicate it: \`switchyard inbox\`, \`switchyard task list --dept ${agent.department}\`, \`switchyard prior --query "..."\`.`,
    '4. Pick at most two things that matter most for your mission that nobody has asked for. Propose each: `switchyard propose --title "..." --why "..." --outcome "..." --done "..."`. Your manager or the founder says yes or no; a yes becomes your task. Something small, safe and inside your write scope: just do it and report it with `switchyard say`.',
    '5. Found nothing worth doing? Stop there. Never invent work to look busy.',
    `6. ${memoryOut} ${lessonOut}`,
  ];
}

// ---------------------------------------------------------------- proposals
/** The decision.requested data for a proposal (the CLI's `switchyard propose`). */
export function proposalRequest(snap, agentId, { title, why, outcome, done = [], priority = 'P2' }) {
  if (!str(title)) throw new Error('a proposal needs a title (--title)');
  if (!str(why)) throw new Error('say why it matters (--why)');
  const doneCriteria = (Array.isArray(done) ? done : [done]).map((x) => clip(x, 300)).filter(Boolean);
  const agent = snap.byId.agents.get(agentId);
  if (!agent) throw new Error('only an agent proposes work (switchyard propose runs as you)');
  const proposal = { title: clip(title, 140), outcome: clip(outcome || title, 400), doneCriteria: doneCriteria.length ? doneCriteria : [clip(outcome || title, 300)], department: agent.department, ownerId: agentId, priority };
  const context = clip(why, 600).split(/(?<=[.!?])\s+/).reduce((lines, s) => { if (lines.length < 5) lines.push(s); return lines; }, []).join('\n');
  return { title: `Proposal: ${proposal.title}`, context, options: [PROPOSAL_YES, PROPOSAL_NO], recommendation: PROPOSAL_YES, ifNoDecision: 'Nothing starts.', source: 'proposal', proposal };
}

/** Proposals said yes to that have no task yet: each becomes the proposer's task (task.created as the Switchyard). */
export function proposalEvents(snap) {
  const made = new Set(snap.tasks.map((t) => t.fromProposal).filter(Boolean));
  const out = [];
  for (const q of snap.decisions) {
    if (q.source !== 'proposal' || q.status !== 'decided' || made.has(q.id) || !q.proposal) continue;
    if (!/^(do it|yes|approve)/i.test(String(q.choice ?? ''))) continue;
    const p = q.proposal; const owner = snap.byId.agents.get(p.ownerId);
    const ownerId = owner && owner.department === p.department ? owner.id : null;
    out.push({ actor: 'system', type: 'task.created', data: { title: p.title, outcome: p.outcome, doneCriteria: p.doneCriteria, department: p.department, ownerId, priority: p.priority ?? 'P2', fromProposal: q.id } });
  }
  return out;
}

// ---------------------------------------------------------------- connection asks
/** The decision.requested data for an agent asking to use a connection it was refused (null when one is already open). */
export function connectionAsk(snap, { agentId, connection, name, tool, changes, department }) {
  const agent = snap.byId.agents.get(agentId);
  if (!agent) return null;
  const open = snap.decisions.some((q) => q.source === 'connection' && q.status === 'open' && q.ask?.connection === connection && q.ask?.department === agent.department && Boolean(q.ask?.changes) === Boolean(changes));
  if (open) return null;
  const dept = snap.byId.departments.get(agent.department)?.name ?? agent.department;
  const what = changes ? `let ${dept} make changes with ${name} (it can only read now)` : `open ${name} to ${dept}`;
  return {
    routedTo: snap.founderId, source: 'connection', severity: 'S3',
    title: `${agent.name} asks to use ${name}`,
    context: `${agent.name} (${agent.title}) tried ${name}${tool ? `: ${tool}` : ''} and was refused.\nAllow will ${what}. You can change it any time in Connections.`,
    options: [ASK_YES, ASK_NO], recommendation: null, ifNoDecision: 'Nothing changes.',
    ask: { connection, department: agent.department, changes: Boolean(changes), agentId, tool: tool ?? null },
  };
}

/** The connection changes the founder's answers call for: [{ connection, department, changes }] not applied yet. */
export function connectionGrants(snap, items) {
  const out = [];
  for (const q of snap.decisions) {
    if (q.source !== 'connection' || q.status !== 'decided' || !q.ask || !/^allow/i.test(String(q.choice ?? ''))) continue;
    const conn = items[q.ask.connection]; if (!conn) continue;
    const deptOk = conn.departments == null || conn.departments.includes(q.ask.department);
    const changeOk = !q.ask.changes || conn.changes;
    if (deptOk && changeOk) continue;
    out.push({ connection: conn.id, department: deptOk ? null : q.ask.department, changes: q.ask.changes && !conn.changes, decision: q.id });
  }
  return out;
}
