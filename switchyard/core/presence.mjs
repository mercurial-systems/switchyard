// Presence: working if a run is live; else blocked if the agent has an open
// blocker; else "in review" if a deliverable of theirs awaits review; else the last agent.state (a
// "working" state on a task that has since closed reads idle); else idle.

/** True when a process with this pid exists. ponytail: pid reuse after a crash can read as alive; rare. */
export function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

/** One agent's presence: { state, taskId, note, since, runId }. `states` = last agent.state per agent. */
export function presenceOf(snap, agentId, states = {}) {
  const run = snap.runs.find((r) => r.agentId === agentId && r.live);
  if (run) return { state: 'working', taskId: run.taskId ?? null, note: 'run live', since: run.startedAt ?? null, runId: run.id };
  const blocker = snap.blockers.find((b) => b.status === 'open' && b.raisedBy === agentId);
  if (blocker) return { state: 'blocked', taskId: blocker.taskId ?? null, note: blocker.summary, since: blocker.createdAt, runId: null };
  const dl = snap.deliverables.find((d) => d.status === 'submitted' && d.submittedBy === agentId);
  if (dl) return { state: 'in review', taskId: dl.taskId, note: dl.title, since: dl.createdAt, runId: null };
  const s = states[agentId];
  // A "working on T" state outlives T: once T is done or cancelled the agent reads idle until it says otherwise.
  const t = s?.state === 'working' && s.taskId ? snap.tasks.find((x) => x.id === s.taskId) : null;
  if (t && ['done', 'cancelled'].includes(t.status)) return { state: 'idle', taskId: null, note: `finished ${t.id}`, since: t.updatedAt, runId: null };
  if (s) return { state: s.state, taskId: s.taskId ?? null, note: s.note ?? '', since: s.ts, runId: null };
  return { state: 'idle', taskId: null, note: '', since: null, runId: null };
}

/** { [agentId]: presence } for every roster agent. */
export function computePresence(snap, states = {}) {
  const out = {};
  for (const a of snap.roster.agents) out[a.id] = presenceOf(snap, a.id, states);
  return out;
}
