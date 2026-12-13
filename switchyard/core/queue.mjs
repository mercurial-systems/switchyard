// Department work queues ("Start fixing") and the review chain: pure functions over a snapshot, so store.mjs (fold),
// rules.mjs (validation) and runtime.mjs (the pump) all use the same verdicts. The one write: a run's starting note
// keeps someone's long text (a review note, a resolution, a decision) by reference, saved once in state/handoffs
// (core/handoff.mjs forwardBrief), and several settled items in one note share one budget (budgetBatch).
//
// A queue (queue.started, the founder) is a batch of one department's eligible tasks, worked one run at a time per department
// (settings.maxRunsPerDepartment). Each task moves: work run -> deliverable -> review run by the reviewer (when an
// agent) -> approved (done) or changes -> rework run with the note -> review again; after MAX_CHANGE_ROUNDS reworks the
// loop stops with a blocker for the department executive. Reviews routed to the founder stay in the Founder's Office.

import { BATCH_CHARS, BRIEF_TOKENS, budgetBatch, forwardBrief } from './handoff.mjs';
import { founderOf } from './setup.mjs';
import { REVIEW_LABEL, returnNote, reviewOf } from './review.mjs';

/** Reworks allowed per task per queue; the next "changes requested" raises a blocker instead. */
export const MAX_CHANGE_ROUNDS = 2;
/** run.finished data.stopped when the app quit under a live run: that run is resumed when the queue resumes. */
export const QUIT_REASON = 'the Switchyard app quit';
/** run.finished data.stopped when the founder's master STOP (Stop all sessions) stopped a live run: a queue runs it again once
 * autonomy resumes. The older wording is still read as the same reason. */
export const PAUSE_REASON = 'stopped by the founder (Stop all sessions)';
const PAUSED = [PAUSE_REASON, 'autonomy paused by the founder'];
/** Why nothing starts while the master STOP is on (settings.autonomyPaused): the queue note, Start work and Start fixing. */
export const STOPPED = 'Stopped — press Resume in the top bar';
/** Automatic decide/unblock runs per decision or blocker; after that it stays with its holder (their inbox). */
export const MAX_AUTONOMY_RUNS = 2;
/** run.requested data.via: the founder's Start work click and queue runs; Switchyard's own chained runs (review chain +
 * the autonomous executive runs that decide a decision or clear a blocker without the founder). */
export const FOUNDER_VIA = ['start-work', 'queue'];
export const SYSTEM_VIA = ['review', 'rework', 'resume', 'decide', 'unblock'];

// ---------------------------------------------------------------- authority (autonomous departments)
/** A department's authority: autonomous | supervised. The founder's company-wide default (authority.default, autonomous)
 * applies to every department, including one the founder leads: everything is hands-off except the four review
 * categories (core/review.mjs). A department the founder set to supervised stays so. */
export function authorityOf(settings, deptId) {
  return settings?.authority?.[deptId] ?? settings?.authority?.default ?? 'autonomous';
}
export const isAutonomousDept = (settings, deptId) => authorityOf(settings, deptId) === 'autonomous';
/** The review category an item carries (payments, personal, keys, authority; core/review.mjs), or null. A review item
 * always goes to the founder, in every department; nothing else does. (Named for the hard lines it replaced.) */
export function hardLineHit(_settings, item) {
  return reviewOf(item);
}
/** A run that happens without the founder clicking Start work: a queue run, a chained run (review/rework/resume/decide/unblock),
 * or a plain request in a department that is autonomous or on automatic (such a plain request starts on its own). The
 * master STOP holds every run, this kind or not. */
export function isAutonomousRun(snap, run) {
  if (run.via === 'start-work') return false;
  if (run.batchId || SYSTEM_VIA.includes(run.via)) return true;
  const dept = snap.roster.agents.find((a) => a.id === run.agentId)?.department;
  return isAutonomousDept(snap.settings, dept) || snap.settings?.autonomy?.[dept] === 'auto';
}
const PRI = { P0: 0, P1: 1, P2: 2, P3: 3 };
const OPEN = ['todo', 'in_progress'];
const clip = (s, n = 160) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
/** Someone's text in a starting note (a review note, a resolution, a decision): as is within BRIEF_TOKENS, else its
 * start plus `switchyard handoff read <ref>` for the whole (saved once in <stateDir>/handoffs). Clipped when the
 * snapshot has no state folder (a bare fold). */
const fwd = (snap, text, label) => {
  text = String(text ?? '').trim();
  return snap.stateDir ? forwardBrief({ stateDir: snap.stateDir, text, label }).text : clip(text, BRIEF_TOKENS * 4);
};

/** Why a task cannot be worked by Start work or a queue now, or null when it can. */
export function whyNotWorkable(snap, t) {
  if (!OPEN.includes(t.status) && t.status !== 'blocked') return `${t.id} is ${t.status.replace('_', ' ')}`;
  if (!t.ownerId) return `${t.id} has no owner`;
  if (t.ownerId === founderOf(snap.roster)) return `The founder owns ${t.id}`;
  const b = snap.blockers.find((x) => x.taskId === t.id && x.status === 'open');
  if (b) return `${t.id} is blocked by ${b.id}`;
  if (t.status === 'blocked') return `${t.id} is blocked`;
  const open = t.dependsOn.filter((d) => snap.tasks.find((x) => x.id === d)?.status !== 'done');
  if (open.length) return `${t.id} waits on ${open.join(', ')}`;
  if (snap.runs.some((r) => r.taskId === t.id && (r.status === 'requested' || r.live))) return `a run is already queued or running for ${t.id}`;
  return null;
}

/** The tasks Start fixing takes: open (todo, in progress, changes requested), with an agent owner, not blocked, every
 * dependency done, no run queued or running; P0 first, then oldest first. */
export function eligibleTasks(snap, deptId) {
  return snap.tasks.filter((t) => t.department === deptId && !whyNotWorkable(snap, t))
    .sort((a, b) => (PRI[a.priority] ?? 9) - (PRI[b.priority] ?? 9) || a.createdAt.localeCompare(b.createdAt));
}

const interrupted = (r) => r.status === 'lost' || r.stopped === QUIT_REASON || PAUSED.includes(r.stopped);

// ---------------------------------------------------------------- shared repo folders (core/workdir.mjs)
const NOT_CODE = ['review', 'decide', 'unblock'];
/** A code run: task work (not a review, decide or unblock run) by an agent of an autonomous department, the runs that
 * may change company code (a supervised run never does). The disk guard holds these. */
export function isCodeRun(snap, r) {
  if (!r?.taskId || NOT_CODE.includes(r.via)) return false;
  return isAutonomousDept(snap.settings, snap.roster.agents.find((a) => a.id === r.agentId)?.department);
}
/** The repos a code run changes in the shared work folders (its task's repos); [] for any other run. */
export const codeRepos = (snap, r) => (isCodeRun(snap, r) ? snap.tasks.find((t) => t.id === r.taskId)?.repos ?? [] : []);
/** The live run holding a repo's shared folder (one task at a time per repo), or null. */
export const repoHolder = (snap, repo, exceptTaskId = null) => snap.runs.find((r) => r.live && r.taskId !== exceptTaskId && codeRepos(snap, r).includes(repo)) ?? null;
/** The owner declared repos on the task during their last run (switchyard task status <id> --repo …): the Switchyard checks
 * them out, then the owner continues. */
const reposAdded = (t, last) => t.reposSeq != null && t.reposBy === t.ownerId && t.repos.length > 0 && last && t.reposSeq > last.seq;
function ended(r) {
  if (r.status === 'cancelled') return 'its run was cancelled';
  if (r.cap) return `stopped (${r.cap})`;
  if (r.exitCode === 130) return 'its run was stopped';
  if (r.exitCode === 0) return 'the run ended without a deliverable';
  return `the run failed${r.summary ? `: ${clip(r.summary)}` : ''}`;
}

/**
 * One task's place in its queue: { taskId, state, runId, note, action }.
 * state: done | cancelled | running | queued | review (waiting on a reviewer who is not run here) | blocked |
 *   attention (nothing more happens without someone: the run failed, was stopped, ended silently, the loop limit) |
 *   skipped (the queue was stopped, or a newer queue took the task).
 * action (running queues only): what the pump appends next: { type: review | rework | resume | blocker, ... }.
 * runs: this queue's runs for the task, in log order.
 */
export function queueItem(snap, q, t, runs, { moved = false } = {}) {
  const item = (state, run = null, note = null, action = null) => ({ taskId: t?.id ?? null, state, runId: run?.id ?? null, note, action });
  if (!t) return item('attention', null, 'the task is not in the record');
  if (t.status === 'done') return item('done');
  if (t.status === 'cancelled') return item('cancelled');
  const live = runs.find((r) => r.live);
  if (live) return item('running', live, live.via === 'review' ? `review by @${live.agentId}` : null);
  const req = runs.find((r) => r.status === 'requested');
  if (req) return item('queued', req, req.via === 'review' ? `review by @${req.agentId}` : req.via === 'rework' ? 'rework' : null);
  if (moved) return item('skipped', null, 'a newer queue has it');
  if (t.status === 'blocked') return item('blocked', null, snap.blockers.find((b) => b.taskId === t.id && b.status === 'open')?.summary ?? null);
  const dls = snap.deliverables.filter((d) => d.taskId === t.id); const dl = dls.at(-1);
  if (q.status === 'stopped') return t.status === 'in_review' ? item('review', null, `in review with @${dl?.reviewer}`) : item('skipped', null, 'the queue was stopped');
  // Paused: the next step shows as queued and is appended when the queue resumes.
  const next = (action, note) => item('queued', null, note, q.status === 'running' ? action : null);
  const agentOwner = t.ownerId && t.ownerId !== founderOf(snap.roster);

  if (t.status === 'in_review') {
    if (dl?.status !== 'submitted') return item('review', null, 'in review');
    if (!snap.roster.agents.some((a) => a.id === dl.reviewer)) return item('review', null, "waiting on the founder in the Founder's Office");
    const rr = runs.filter((r) => r.via === 'review' && r.deliverableId === dl.id).at(-1);
    if (!rr || interrupted(rr)) return next({ type: 'review', agentId: dl.reviewer, deliverableId: dl.id }, `review by @${dl.reviewer} next`);
    return item('attention', rr, `the review run ended without a verdict${rr.summary ? `: ${clip(rr.summary)}` : ''}`);
  }

  // Open (todo / in progress): changes requested in this queue -> rework, up to MAX_CHANGE_ROUNDS, then a blocker.
  const work = runs.filter((r) => r.via !== 'review');
  if (dl?.status === 'changes_requested' && dl.reviewSeq > q.seq && !work.some((r) => r.seq > dl.reviewSeq)) {
    const rounds = dls.filter((d) => d.status === 'changes_requested' && d.reviewSeq > q.seq).length;
    if (rounds <= MAX_CHANGE_ROUNDS) {
      if (!agentOwner) return item('attention', null, `changes requested on ${dl.id}, and the task has no agent owner`);
      return next({ type: 'rework', agentId: t.ownerId, deliverableId: dl.id }, `changes requested by @${dl.reviewedBy}: rework next`);
    }
    // Past the limit the department's executive makes the call (rescope, reassign or accept); nothing waits on a person.
    const source = `queue ${q.id}: ${dl.id}`;
    if (snap.decisions.some((x) => x.source === source) || snap.blockers.some((b) => b.source === source)) return item('attention', null, `after ${MAX_CHANGE_ROUNDS} change rounds the executive decides how it ends`);
    return item('queued', null, `after ${MAX_CHANGE_ROUNDS} change rounds the executive makes the call`, q.status === 'running' ? { type: 'decision', deliverableId: dl.id, source } : null);
  }
  const last = work.at(-1);
  if (!last || interrupted(last)) {
    if (!agentOwner) return item('attention', last, 'the task has no agent owner');
    return next({ type: 'resume', agentId: t.ownerId, why: last ? 'interrupted' : 'missing' }, last ? 'interrupted: it runs again' : null);
  }
  // A blocker raised during the last run and resolved since: the owner continues.
  const b = snap.blockers.filter((x) => x.taskId === t.id && x.status === 'resolved' && x.seq > last.seq && x.resolveSeq > last.seq).at(-1);
  if (b && agentOwner) return next({ type: 'resume', agentId: t.ownerId, why: 'resolved', blockerId: b.id }, `${b.id} resolved: it runs again`);
  // Likewise a decision raised during the last run and decided since (in an autonomous department, by the executive's
  // decide run): the owner continues with the answer.
  const dd = snap.decisions.filter((x) => x.refs?.taskId === t.id && x.status === 'decided' && x.seq > last.seq && x.decideSeq > last.seq).at(-1);
  if (dd && agentOwner) return next({ type: 'resume', agentId: t.ownerId, why: 'decided', decisionId: dd.id }, `${dd.id} decided: it runs again`);
  if (agentOwner && reposAdded(t, last)) return next({ type: 'resume', agentId: t.ownerId, why: 'repos' }, `repos added (${t.repos.join(', ')}): it runs again`);
  const qd = snap.decisions.find((x) => x.status === 'open' && x.refs?.taskId === t.id);
  if (qd) return item('attention', last, `waiting on decision ${qd.id}`);
  return item('attention', last, ended(last));
}

/**
 * A queue's progress, from its batch runs: { items[], progress: {total, done, running, queued, review, blocked,
 * attention, skipped, cancelled}, finished }. finished: nothing runs or waits to run (it wakes up again if a reviewer
 * asks for changes or a blocker is resolved). `newer`: taskId -> id of the newest open queue holding it.
 */
export function queueProgress(snap, q, newer = new Map()) {
  const tasks = new Map(snap.tasks.map((t) => [t.id, t]));
  const runs = snap.runs.filter((r) => r.batchId === q.id);
  const items = q.taskIds.map((id) => queueItem(snap, q, tasks.get(id), runs.filter((r) => r.taskId === id), { moved: (newer.get(id) ?? q.id) !== q.id }));
  const progress = { total: items.length };
  for (const k of ['done', 'running', 'queued', 'review', 'blocked', 'attention', 'skipped', 'cancelled']) progress[k] = items.filter((i) => i.state === k).length;
  return { items, progress, finished: q.status === 'stopped' || (!progress.running && !progress.queued) };
}

/** taskId -> the newest queue (not stopped) that holds it. */
export function newestQueueOf(queues) {
  const m = new Map();
  for (const q of queues) if (q.status !== 'stopped') for (const id of q.taskIds) m.set(id, q.id);
  return m;
}

/** The department's open queue (running or paused, not finished), or null. */
export const activeQueue = (snap, deptId) => (snap.queues ?? []).filter((q) => q.department === deptId && !q.finished).at(-1) ?? null;

const reposNote = (t) => `The Switchyard checked out ${t.repos.join(', ')} for ${t.id} (the shared folders, on branch switchyard/${t.id}). Continue ${t.id} there.`;
const decidedNote = (snap, q, name, t) => `Your decision request ${q.id} was decided by ${name(q.decidedBy)}: ${fwd(snap, `${q.choice}${q.rationale ? ` (${q.rationale})` : ''}`, `decision ${q.id}`)} Continue ${t.id} with it.`;

/** The prompt of a chained run (the work prompt's note). */
function chainPrompt(snap, t, a) {
  const name = (id) => snap.roster.agents.find((x) => x.id === id)?.name ?? (id === founderOf(snap.roster) ? 'The founder' : id);
  const dl = a.deliverableId ? snap.deliverables.find((d) => d.id === a.deliverableId) : null;
  if (a.type === 'review') return ''; // the review prompt itself is workPrompt's review mode
  if (a.type === 'rework') {
    const l = (snap.lessons ?? []).find((x) => x.status === 'active' && x.sources?.some((src) => src?.deliverableId === dl.id));
    const keep = l ? ` Saved as lesson ${l.id}${l.needsRewrite ? `; once fixed, make it a general rule: \`switchyard lesson rewrite ${l.id} "..."\`` : ''}.` : '';
    return `${name(dl.reviewedBy)} requested changes on ${dl.id}: ${fwd(snap, dl.note, `review note on ${dl.id}`)} Address every point, then deliver ${t.id} again.${keep}`;
  }
  if (a.why === 'resolved') { const b = snap.blockers.find((x) => x.id === a.blockerId); return `Your blocker ${b.id} was resolved by ${name(b.resolvedBy)}: ${fwd(snap, b.resolution, `resolution of ${b.id}`)} Continue ${t.id}.`; }
  if (a.why === 'decided') { const q = snap.decisions.find((x) => x.id === a.decisionId); return decidedNote(snap, q, name, t); }
  if (a.why === 'repos') return reposNote(t);
  if (a.why === 'interrupted') return `Your previous run on ${t.id} was interrupted (${QUIT_REASON}, the founder paused autonomy and has resumed it, or it was lost). Continue where you left off: check switchyard task show and your memory/CONTEXT.md first.`;
  return '';
}

/** Why a queued Start work / queue / chained run has gone stale (its task closed, the deliverable it would review was
 * reviewed meanwhile, the decision it would decide was decided, the blocker it would clear was resolved), or null. The
 * switchyard cancels those before it starts anything. */
export function staleReason(snap, r) {
  if (r.status !== 'requested') return null;
  if (!r.via) return doubleWork(snap, r);
  if (r.via === 'decide') { const q = snap.decisions.find((x) => x.id === r.decisionId); if (!q || q.status !== 'open') return `${r.decisionId} is decided`; if (q.routedTo !== r.agentId) return `${r.decisionId} moved to @${q.routedTo}`; return null; }
  if (r.via === 'unblock') { const b = snap.blockers.find((x) => x.id === r.blockerId); if (!b || b.status !== 'open') return `${r.blockerId} is resolved`; if (b.routedTo !== r.agentId) return `${r.blockerId} moved to @${b.routedTo}`; return null; }
  if (!r.taskId) return null;
  const t = snap.tasks.find((x) => x.id === r.taskId);
  if (t && (t.status === 'done' || t.status === 'cancelled')) return `${t.id} is ${t.status}`;
  const dl = r.via === 'review' ? snap.deliverables.find((d) => d.id === r.deliverableId) : null;
  if (dl?.status === 'superseded') return `${dl.id} was superseded by ${dl.supersededBy}`;
  if (r.via === 'review' && dl?.status !== 'submitted') return `${r.deliverableId} was reviewed meanwhile`;
  return null;
}

/** No double work for a plain request that starts on its own (a department on automatic or autonomous; the founder starts the
 * others by hand): stale when its task was approved after it was asked for (the approved deliverable covers it), or when
 * the same request (agent, task, note) is already queued or running. A request made after the approval is new work. */
function doubleWork(snap, r) {
  if (!isAutonomousRun(snap, r)) return null;
  const t = r.taskId ? snap.tasks.find((x) => x.id === r.taskId) : null;
  const ok = t?.status === 'done' && snap.deliverables.filter((d) => d.taskId === t.id && d.status === 'approved' && d.reviewSeq > r.seq).at(-1);
  if (ok) return `${t.id} is done: ${ok.id} was approved after this was asked for`;
  const same = snap.runs.find((x) => x.id !== r.id && x.seq < r.seq && !x.via && (x.status === 'requested' || x.live)
    && x.agentId === r.agentId && x.taskId === r.taskId && (x.prompt ?? '') === (r.prompt ?? ''));
  return same ? `the same request is already ${same.live ? 'running' : 'queued'} (${same.id})` : null;
}

/** The events the pump appends next (actor system): stale queued runs cancelled, then for the running queues the
 * chained runs and the loop-limit blocker. Nothing at all while the master STOP is on: nothing settles on its own. */
export function chainEvents(snap) {
  const out = [];
  if (snap.settings?.autonomyPaused) return out;
  for (const r of snap.runs) { const why = staleReason(snap, r); if (why) out.push({ actor: 'system', type: 'run.cancelled', data: { id: r.id, note: `stale: ${why}` } }); }
  for (const q of snap.queues ?? []) {
    if (q.status !== 'running') continue;
    for (const it of q.items ?? []) {
      const a = it.action; if (!a) continue;
      const t = snap.tasks.find((x) => x.id === it.taskId);
      if (a.type === 'decision') {
        const dl = snap.deliverables.find((d) => d.id === a.deliverableId);
        out.push({ actor: 'system', type: 'decision.requested', data: {
          title: `${t.id} after ${MAX_CHANGE_ROUNDS} change rounds: how does it end?`,
          context: `"${clip(t.title, 120)}": ${dl?.reviewedBy ?? 'the reviewer'} asked for changes ${MAX_CHANGE_ROUNDS + 1} times on ${a.deliverableId}.\nLatest note: ${clip(dl?.reviewNote ?? dl?.note ?? '', 240)}`,
          options: ['Rescope: narrow the done criteria to what is proven and split the rest into a new task', 'Reassign it to someone better placed', 'Accept it as it is and close the loop'],
          severity: 'S3', refs: { taskId: t.id }, department: t.department, routedTo: loopHolder(snap, t, dl), source: a.source,
        } });
        continue;
      }
      out.push({ actor: 'system', type: 'run.requested', data: {
        agentId: a.agentId, taskId: t.id, batchId: q.id, via: a.type, ...(a.type === 'review' ? { deliverableId: a.deliverableId } : {}), prompt: chainPrompt(snap, t, a),
      } });
    }
  }
  return out;
}

/** The pump's order: chained runs first (finish what is started), then the founder's Start work clicks, queue runs, and the
 * requests of departments on automatic; log order within each. */
export const runRank = (r) => (SYSTEM_VIA.includes(r.via) ? 0 : r.via === 'start-work' ? 1 : r.batchId ? 2 : 3);

// ---------------------------------------------------------------- the autonomous governance pass
/** Who decides how a task ends after the change-round limit: its department's executive (an agent), else the reviewer,
 * else the owner's manager, else the owner. Never the founder: it is not a review item. */
function loopHolder(snap, t, dl) {
  const agents = new Map(snap.roster.agents.map((a) => [a.id, a])), isAgent = (id) => id && id !== founderOf(snap.roster) && agents.has(id);
  const exec = snap.roster.departments.find((d) => d.id === t.department)?.executive;
  return [exec, dl?.reviewedBy !== t.ownerId ? dl?.reviewedBy : null, agents.get(t.ownerId)?.reportsTo, t.ownerId].find(isAgent) ?? t.ownerId;
}

const decidePrompt = (q) => `A decision is routed to you and needs your call now (your department runs autonomously): ${q.id} "${clip(q.title, 120)}". Run \`switchyard inbox\`, read it with the task thread, then decide it with \`switchyard decide ${q.id} --choice "..." --why "..."\`. Decide it yourself: you are the right person, and production waits on you. Only payments, the founder's personal information, private keys or chain authority go to the founder (\`switchyard escalate ${q.id} --note "..."\`).`;
/**
 * The system events the autonomous pass appends (actor system), on top of the review chain. There are no blockers in the
 * work loop (core/review.mjs): (a) an open item that is not a review item (payments, personal, keys, authority) goes
 * straight back to its owner to clear, in every department; (b) a decision routed to an executive (an agent) of an
 * autonomous department gets an automatic run for that executive to decide it ('decide'); (c) a task whose item came
 * back, was approved or was decided continues with its owner; (d) an owner whose task went to review moves on to its
 * next ready task meanwhile. Review items route to the founder (core/rules.mjs route()). Nothing is appended while the
 * master STOP (autonomyPaused) is on.
 */
export function autonomyEvents(snap) {
  const out = [];
  const settings = snap.settings;
  if (settings?.autonomyPaused) return out;
  const agents = new Map(snap.roster.agents.map((a) => [a.id, a]));
  const deptOf = (id) => agents.get(id)?.department ?? null;
  // One automatic run at a time per item, and at most MAX_AUTONOMY_RUNS that ended without settling it (an interrupted
  // one is not counted): a run that neither decides nor escalates leaves the item with its holder, never in a loop.
  const pending = (key, val) => snap.runs.some((r) => r[key] === val && (r.status === 'requested' || r.live));
  const spent = (key, val) => snap.runs.filter((r) => r[key] === val && (r.status === 'finished' || r.status === 'lost') && !interrupted(r)).length >= MAX_AUTONOMY_RUNS;
  // (a) Not a review item: back to its owner. The founder's own holds stay with the founder.
  // (The owner's continuation follows on the next pass, in (c), once the item reads resolved.)
  for (const b of snap.blockers) {
    if (b.status !== 'open' || reviewOf(b) || b.raisedBy === founderOf(snap.roster)) continue;
    out.push({ actor: 'system', type: 'blocker.resolved', data: { id: b.id, resolution: returnNote(b) } });
  }
  // (a2) A task marked blocked with nothing in review (an agent's old status change) goes back into production with its
  // owner. The founder's own holds are items too, so they keep their task.
  for (const t of snap.tasks) {
    if (t.status !== 'blocked' || snap.blockers.some((b) => b.taskId === t.id && b.status === 'open')) continue;
    out.push({ actor: 'system', type: 'task.status', data: { id: t.id, status: 'in_progress', note: 'Nothing is in review: back in production (there are no blockers).' } });
    if (!agents.has(t.ownerId) || !isAutonomousDept(settings, t.department)) continue;
    if (snap.runs.some((r) => r.taskId === t.id && (r.status === 'requested' || r.live))) continue;
    out.push({ actor: 'system', type: 'run.requested', data: { agentId: t.ownerId, taskId: t.id,
      prompt: `${t.id} was marked blocked, but nothing is in review, so it is back in production. There are no blockers: whatever stood in the way, clear it yourself (another route, tool or host, the web, a teammate, your own call) and carry ${t.id} to its deliverable.` } });
  }
  // (b) Decisions: the executive decides.
  for (const q of snap.decisions) {
    if (q.status !== 'open' || !agents.has(q.routedTo) || !isAutonomousDept(settings, deptOf(q.routedTo))) continue;
    if (pending('decisionId', q.id) || spent('decisionId', q.id)) continue;
    out.push({ actor: 'system', type: 'run.requested', data: { agentId: q.routedTo, taskId: q.refs?.taskId ?? null, via: 'decide', decisionId: q.id, prompt: decidePrompt(q) } });
  }
  // (c) The owner continues: a task outside any open queue whose item came back or was approved, or whose decision a
  // decide run settled, after the owner's last run on it, gets one plain run for the owner (it auto-starts: the
  // department is autonomous). A queue task continues through its queue (queueItem).
  const name = (id) => agents.get(id)?.name ?? (id === founderOf(snap.roster) ? 'The founder' : id);
  const viaRun = (via, key, id) => snap.runs.some((r) => r.via === via && r[key] === id);
  const settled = [
    ...snap.blockers.filter((b) => b.status === 'resolved' && b.taskId)
      .map((b) => {
        const back = b.resolvedBy === 'system', cat = reviewOf(b);
        return { taskId: b.taskId, seq: b.resolveSeq, id: b.id,
          summary: back ? 'came back to you to clear' : cat ? `review approved by ${name(b.resolvedBy)}` : `cleared by ${name(b.resolvedBy)}`,
          note: back ? `${b.id} ("${clip(b.summary, 120)}") came back to you: ${fwd(snap, b.resolution, `resolution of ${b.id}`)} Continue ${b.taskId}.`
            : `${b.id}${cat ? ` (review: ${REVIEW_LABEL[cat]})` : ''} was ${cat ? 'approved' : 'cleared'} by ${name(b.resolvedBy)}: ${fwd(snap, b.resolution, `resolution of ${b.id}`)} ${b.taskId} is back in production: continue it.` };
      }),
    ...snap.decisions.filter((q) => q.status === 'decided' && q.refs?.taskId && viaRun('decide', 'decisionId', q.id))
      .map((q) => ({ taskId: q.refs.taskId, seq: q.decideSeq, id: q.id, summary: `decided by ${name(q.decidedBy)}`, note: decidedNote(snap, q, name, { id: q.refs.taskId }) })),
    ...snap.tasks.filter((t) => reposAdded(t, snap.runs.filter((r) => r.agentId === t.ownerId && r.taskId === t.id && r.seq < t.reposSeq).at(-1)))
      .map((t) => ({ taskId: t.id, seq: t.reposSeq, id: 'repos', summary: `checked out ${t.repos.join(', ')}`, note: reposNote(t) })),
  ].sort((a, b) => a.seq - b.seq);
  const inQueue = (id) => (snap.queues ?? []).some((q) => q.status !== 'stopped' && !q.finished && q.taskIds.includes(id));
  const busy = (agentId) => snap.runs.some((r) => r.agentId === agentId && (r.status === 'requested' || r.live));
  const asked = new Set();   // owners given a run in this pass
  // One run per task: everything settled since the owner's last run on it goes in that one note (oldest first), the
  // whole batch within BATCH_CHARS (each item's id and summary kept; core/handoff.mjs budgetBatch).
  const byTask = new Map();
  for (const s of settled) byTask.set(s.taskId, [...(byTask.get(s.taskId) ?? []), s]);
  for (const [taskId, all] of byTask) {
    const t = snap.tasks.find((x) => x.id === taskId);
    if (!t || !OPEN.includes(t.status)) continue;
    if (!agents.has(t.ownerId) || !isAutonomousDept(settings, t.department) || inQueue(t.id)) continue;
    if (snap.blockers.some((b) => b.taskId === t.id && b.status === 'open')) continue;
    if (snap.runs.some((r) => r.taskId === t.id && (r.status === 'requested' || r.live))) continue;
    const fresh = all.filter((s) => !snap.runs.some((r) => r.taskId === t.id && r.agentId === t.ownerId && r.seq > s.seq));
    if (!fresh.length) continue;
    const prompt = fresh.length === 1 ? fresh[0].note
      : `Since your last run on ${t.id}:\n${budgetBatch(fresh, { totalChars: BATCH_CHARS, render: (s) => ({ head: `${s.id}: ${s.summary}`, body: s.note }) })}`;
    asked.add(t.ownerId);
    out.push({ actor: 'system', type: 'run.requested', data: { agentId: t.ownerId, taskId: t.id, prompt } });
  }
  // (d) Production keeps moving: a task in review does not hold its owner. Once the owner's run on it has ended, the
  // owner starts its next ready task (P0 first, then oldest); the review item is watched and the task resumes in (c)
  // the moment the founder approves it.
  for (const b of snap.blockers) {
    if (b.status !== 'open' || !reviewOf(b) || !b.taskId) continue;
    const t = snap.tasks.find((x) => x.id === b.taskId); const owner = t?.ownerId;
    if (!t || !agents.has(owner) || asked.has(owner) || busy(owner) || !isAutonomousDept(settings, t.department)) continue;
    if (snap.runs.some((r) => r.agentId === owner && r.seq > b.seq)) continue;   // already moved on since it went to review
    const next = eligibleTasks(snap, t.department).find((x) => x.ownerId === owner && !inQueue(x.id));
    if (!next) continue;
    asked.add(owner);
    out.push({ actor: 'system', type: 'run.requested', data: { agentId: owner, taskId: next.id,
      prompt: `${t.id} ("${clip(t.title, 80)}") is in review with the founder (${REVIEW_LABEL[reviewOf(b)]}: ${clip(b.summary, 120)}). You get it back the moment it is approved. Meanwhile production keeps moving: work ${next.id} now.` } });
  }
  return out;
}
