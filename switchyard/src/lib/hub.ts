// Coordination Hub derivations: everything in the record where one department meets another. Pure functions of the
// snapshot, so the page is never a blank form: requests, shared tasks and handoffs (the explicit kinds), work that waits
// on another department's task, blockers and decisions held in another department, people writing in another
// department's channel or mentioning someone there, and work whose title or outcome names another department.
import type { Blocker, Decision, Message, Snapshot, Task } from "./types";

export type LinkKind = "request" | "shared" | "handoff" | "waits" | "held" | "talk" | "names";
export const KIND_LABEL: Record<LinkKind, string> = {
  request: "asked for work", shared: "shares a task", handoff: "handed work over", waits: "waits on their work",
  held: "waits on their call", talk: "talks with", names: "mentions in its work",
};
/** Strong kinds are real coordination; "names" is read from text and drawn faint. */
export const STRONG: LinkKind[] = ["request", "shared", "handoff", "waits", "held", "talk"];

export interface LinkItem { kind: LinkKind; from: string; to: string; ts: string; title: string; taskId?: string; ref?: string; actor?: string }
export interface Edge { a: string; b: string; n: number; strong: number; kinds: Partial<Record<LinkKind, number>>; items: LinkItem[]; last: string }

const OPEN = new Set(["todo", "in_progress", "blocked", "in_review"]);
export const isOpen = (t: Task) => OPEN.has(t.status);

export function deptOfAgent(s: Snapshot, id?: string | null): string | null {
  if (!id || id === s.founderId || id === "system") return null;
  return s.roster.agents.find((a) => a.id === id)?.department ?? null;
}
function agentDept(s: Snapshot): (id?: string | null) => string | null {
  const m = new Map(s.roster.agents.map((a) => [a.id, a.department]));
  return (id) => (id ? m.get(id) ?? null : null);
}

/** Tasks that cross departments by their own fields: asked for by another department, shared, or handed off. */
export const crossTasks = (s: Snapshot) => s.tasks.filter((t) => t.request || t.handoffs?.length || t.collaborators?.some((c) => c !== t.department));
/** The department that asked for (or brought in) a cross task. */
export function originOf(t: Task): string | null {
  return t.request?.fromDepartment ?? t.handoffs?.[0]?.fromDepartment ?? t.collaborators?.find((c) => c !== t.department) ?? null;
}

/** Messages where one department talks to another: an agent in another department's channel or task thread, or
 * an @mention of someone in another department. `to` is the other department. */
export function crossMessages(s: Snapshot): { m: Message; from: string; to: string }[] {
  const dep = agentDept(s); const task = new Map(s.tasks.map((t) => [t.id, t]));
  const out: { m: Message; from: string; to: string }[] = [];
  for (const m of s.messages) {
    const from = dep(m.actor); if (!from) continue;
    const ch = m.channel.startsWith("dept:") ? m.channel.slice(5) : m.channel.startsWith("task:") ? task.get(m.channel.slice(5))?.department ?? null : null;
    const seen = new Set<string>();
    if (ch && ch !== from) { out.push({ m, from, to: ch }); seen.add(ch); }
    for (const id of m.mentions ?? []) { const d = dep(id); if (d && d !== from && !seen.has(d)) { out.push({ m, from, to: d }); seen.add(d); } }
  }
  return out;
}

/** Every department-to-department link in the record, newest first. */
export function linkItems(s: Snapshot): LinkItem[] {
  const dep = agentDept(s); const task = new Map(s.tasks.map((t) => [t.id, t]));
  const out: LinkItem[] = [];
  for (const t of s.tasks) {
    if (t.request) out.push({ kind: "request", from: t.request.fromDepartment, to: t.department, ts: t.createdAt, title: t.title, taskId: t.id, actor: t.request.by });
    for (const c of new Set(t.collaborators ?? [])) if (c !== t.department && c !== t.request?.fromDepartment) out.push({ kind: "shared", from: c, to: t.department, ts: t.createdAt, title: t.title, taskId: t.id });
    for (const h of t.handoffs ?? []) if (h.fromDepartment !== h.toDepartment) out.push({ kind: "handoff", from: h.fromDepartment, to: h.toDepartment, ts: h.ts, title: t.title, taskId: t.id, actor: h.actor });
    for (const d of t.dependsOn ?? []) { const o = task.get(d); if (o && o.department !== t.department) out.push({ kind: "waits", from: t.department, to: o.department, ts: t.updatedAt, title: `${t.title} waits on ${o.title}`, taskId: t.id }); }
  }
  const held = (x: Blocker | Decision, title: string, kind: "blocker" | "decision") => {
    const from = x.department; const to = dep(x.routedTo);
    if (from && to && from !== to) out.push({ kind: "held", from, to, ts: x.createdAt, title, ref: x.id, actor: x.routedTo, taskId: kind === "blocker" ? (x as Blocker).taskId ?? undefined : (x as Decision).refs?.taskId });
  };
  for (const b of s.blockers) held(b, b.summary, "blocker");
  for (const q of s.decisions) held(q, q.title, "decision");
  const person = new Map<string, string>([[s.founderId, s.roster.ceo.name], ...s.roster.agents.map((a) => [a.id, a.name] as [string, string])]);
  const named = (x: string) => x.replace(/@([a-z0-9][a-z0-9-]*[a-z0-9])/g, (all, id: string) => (person.has(id) ? `@${person.get(id)}` : all));
  for (const { m, from, to } of crossMessages(s)) out.push({ kind: "talk", from, to, ts: m.ts, title: firstLine(named(m.text)), ref: m.id, actor: m.actor });
  for (const n of namedLinks(s)) out.push(n);
  return out.sort((a, b) => b.ts.localeCompare(a.ts));
}

/** Work whose title or outcome names another department. Single-word names must match their capitalisation, so the
 * word "edge" in "edge cases" does not count; multi-word names match in any case. */
export function namedLinks(s: Snapshot): LinkItem[] {
  const pats = s.roster.departments.map((d) => {
    const parts = d.name.split(/\s*\/\s*/).map((p) => p.trim()).filter((p) => p.length > 1);
    const res = parts.map((p) => (/\s/.test(p) ? new RegExp(`\\b${esc(p)}\\b`, "i") : new RegExp(`(^|[^A-Za-z0-9])${esc(p)}(?![A-Za-z0-9])`)));
    return { id: d.id, test: (x: string) => res.some((r) => r.test(x)) };
  });
  const out: LinkItem[] = [];
  for (const t of s.tasks) {
    const text = `${t.title} ${t.outcome}`;
    for (const p of pats) if (p.id !== t.department && !t.collaborators.includes(p.id) && t.request?.fromDepartment !== p.id && p.test(text)) out.push({ kind: "names", from: t.department, to: p.id, ts: t.updatedAt, title: t.title, taskId: t.id });
  }
  return out;
}

/** Links folded into undirected edges (a < b), with counts per kind. */
export function edges(items: LinkItem[]): Edge[] {
  const m = new Map<string, Edge>();
  for (const it of items) {
    const [a, b] = it.from < it.to ? [it.from, it.to] : [it.to, it.from]; const k = `${a}|${b}`;
    const e = m.get(k) ?? m.set(k, { a, b, n: 0, strong: 0, kinds: {}, items: [], last: it.ts }).get(k)!;
    e.n++; if (STRONG.includes(it.kind)) e.strong++; e.kinds[it.kind] = (e.kinds[it.kind] ?? 0) + 1; e.items.push(it); if (it.ts > e.last) e.last = it.ts;
  }
  return [...m.values()].sort((x, y) => y.strong - x.strong || y.n - x.n);
}

export type Column = "requested" | "accepted" | "doing" | "delivered";
export const COLUMNS: { id: Column; label: string; hint: string }[] = [
  { id: "requested", label: "Requested", hint: "Asked for, waiting for the receiving executive to give it an owner" },
  { id: "accepted", label: "Accepted", hint: "Has an owner, not started yet" },
  { id: "doing", label: "In progress", hint: "Being worked on, in review or awaiting sign-off" },
  { id: "delivered", label: "Delivered", hint: "Done in the last 30 days" },
];
export function columnOf(t: Task): Column | null {
  if (t.status === "done") return "delivered";
  if (t.status === "cancelled") return null;
  if (t.status === "todo") return t.ownerId ? "accepted" : "requested";
  return "doing";
}

/** What waits on another department right now: open tasks whose dependency in another department is still open,
 * and open blockers and decisions held by someone in another department. */
export interface Waiting { key: string; kind: "task" | "blocker" | "decision"; from: string; to: string; title: string; on: string; since: string; holder?: string; taskId?: string }
export function waitingOnOthers(s: Snapshot): Waiting[] {
  const dep = agentDept(s); const task = new Map(s.tasks.map((t) => [t.id, t]));
  const out: Waiting[] = [];
  for (const t of s.tasks) {
    if (!isOpen(t)) continue;
    for (const d of t.dependsOn ?? []) { const o = task.get(d); if (o && o.department !== t.department && isOpen(o)) out.push({ key: `t:${t.id}:${o.id}`, kind: "task", from: t.department, to: o.department, title: t.title, on: o.title, since: t.updatedAt, holder: o.ownerId ?? undefined, taskId: t.id }); }
  }
  for (const b of s.blockers) { const to = dep(b.routedTo); if (b.status === "open" && b.department && to && to !== b.department) out.push({ key: `b:${b.id}`, kind: "blocker", from: b.department, to, title: b.summary, on: b.needs, since: b.createdAt, holder: b.routedTo, taskId: b.taskId ?? undefined }); }
  for (const q of s.decisions) { const to = dep(q.routedTo); if (q.status === "open" && q.department && to && to !== q.department) out.push({ key: `q:${q.id}`, kind: "decision", from: q.department, to, title: q.title, on: q.recommendation ?? "", since: q.createdAt, holder: q.routedTo, taskId: q.refs?.taskId }); }
  return out.sort((a, b) => a.since.localeCompare(b.since));
}

/** Cross-department dependencies, open or closed: one task waiting on another department's task. */
export function crossDeps(s: Snapshot): { t: Task; on: Task }[] {
  const task = new Map(s.tasks.map((t) => [t.id, t]));
  return s.tasks.flatMap((t) => (t.dependsOn ?? []).map((d) => task.get(d)).filter((o): o is Task => Boolean(o && o.department !== t.department)).map((on) => ({ t, on })))
    .sort((a, b) => Number(isOpen(b.t)) - Number(isOpen(a.t)) || b.t.updatedAt.localeCompare(a.t.updatedAt));
}

export const touches = (it: LinkItem, d: string) => it.from === d || it.to === d;
export const firstLine = (t: string) => { const l = t.replace(/[#*_`>]/g, "").split("\n").map((x) => x.trim()).find(Boolean) ?? ""; return l.length > 140 ? `${l.slice(0, 139).trimEnd()}…` : l; };
const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
