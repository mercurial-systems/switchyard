// The Harness keeps the whole conversation history. A session has one entry
// in the department browser even when it has many runs in the transcript.
import type { Agent, LiveRun, Roster, RunRecord, Task } from "./types";

export interface Turn {
  id: string; agentId: string; sessionId: string | null; taskId: string | null;
  at: number; saved?: RunRecord; live?: LiveRun;
}

export const active = (t: Turn) => t.live?.state === "running" || (!t.live && t.saved?.live === true);
export const queued = (t: Turn) => t.live?.state === "queued" || (!t.live && t.saved?.status === "requested");
export const turnKey = (t: Turn) => t.sessionId ? "session:" + t.sessionId : "run:" + t.id;

export interface DepartmentRoom {
  id: string; name: string; group: string;
  leads: Agent[]; agents: Agent[];
  open: Turn[]; history: Turn[]; needsYou: number;
}

function room(id: string, name: string, group: string): DepartmentRoom {
  return { id, name, group, leads: [], agents: [], open: [], history: [], needsYou: 0 };
}

/** Turns arrive newest first. Use the agent's team even for cross-department
 * work. When an agent has left, keep the transcript under the task's team. */
export function departmentRooms(roster: Roster, tasks: Task[], turns: Turn[], waiting: Set<string>) {
  const rooms = new Map(roster.departments.map(d => [d.id, room(d.id, d.name, d.group)]));
  const other = room("", "Unassigned", "");
  const byAgent = new Map<string, DepartmentRoom>();
  for (const a of roster.agents) {
    const team = rooms.get(a.department) ?? other;
    team.agents.push(a);
    byAgent.set(a.id, team);
  }
  for (const d of roster.departments) {
    const team = rooms.get(d.id)!;
    const exec = team.agents.find(a => a.id === d.executive);
    // A founder-led department can have several managers reporting directly
    // to you. Keep them together in roster order, ahead of everyone else.
    team.leads = exec ? [exec] : team.agents.filter(a => a.reportsTo === roster.ceo.id && a.level !== "employee");
    if (!team.leads.length) {
      team.leads = team.agents.filter(a => d.managers?.includes(a.id) && a.level === "manager");
    }
    team.agents = [...team.leads, ...team.agents.filter(a => !team.leads.includes(a))];
  }

  const byTask = new Map(tasks.map(t => [t.id, rooms.get(t.department)]));
  const seen = new Set<string>();
  for (const turn of turns) {
    const key = turnKey(turn);
    if (seen.has(key)) continue;
    seen.add(key);
    const team = byAgent.get(turn.agentId) ?? byTask.get(turn.taskId ?? "") ?? other;
    if (active(turn) || queued(turn)) {
      team.open.push(turn);
      if (active(turn) && waiting.has(turn.sessionId ?? "")) team.needsYou++;
    } else team.history.push(turn);
  }
  if (other.agents.length || other.open.length || other.history.length) rooms.set(other.id, other);
  const rank = (t: Turn) => queued(t) ? 2 : waiting.has(t.sessionId ?? "") ? 0 : 1;
  for (const team of rooms.values()) team.open.sort((a, b) => rank(a) - rank(b));
  return [...rooms.values()];
}
