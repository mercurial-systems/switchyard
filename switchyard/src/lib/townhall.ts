// Town Hall derivations: the company's pulse, its activity over the last weeks, what each department's executive says
// (or, before any report, what its record shows), and the company feed built from the event log. Pure: snapshot in,
// plain data out, so the page is never empty while the company has a record.
import type { Agent, Snapshot, SwitchyardEvent } from "./types";
import { agentById, ceoItems, deptStats, isOpenTask, presenceOf, taskById } from "./select";

const DAY = 86_400_000;

export interface Pulse { people: number; working: Agent[]; openTasks: number; doneWeek: number; waitingOnYou: number; decidedMonth: number; stopped: boolean; pausedAt: string | null; departments: number }
export function pulse(s: Snapshot, now = Date.now()): Pulse {
  const weekAgo = now - 7 * DAY, monthAgo = now - 30 * DAY;
  let doneWeek = 0, decidedMonth = 0;
  for (const e of s.events) {
    const t = Date.parse(e.ts);
    if (e.type === "task.status" && (e.data as { status?: string }).status === "done" && t >= weekAgo) doneWeek++;
    else if (e.type === "decision.made" && t >= monthAgo) decidedMonth++;
  }
  return {
    people: s.roster.agents.length, departments: s.roster.departments.length,
    working: s.roster.agents.filter((a) => presenceOf(s, a.id) === "working"),
    openTasks: s.tasks.filter(isOpenTask).length, doneWeek, decidedMonth, waitingOnYou: ceoItems(s).count,
    stopped: Boolean(s.settings?.autonomyPaused), pausedAt: s.settings?.pausedAt ?? null,
  };
}

/** Events per day over the last `days` days (oldest first), without the bookkeeping types. */
const QUIET = new Set(["agent.state", "memory.reviewed", "settings.updated", "autonomy.paused", "autonomy.resumed"]);
export function activity(s: Snapshot, days = 30, now = Date.now()): { day: number; n: number }[] {
  const start = new Date(now); start.setHours(0, 0, 0, 0); const first = start.getTime() - (days - 1) * DAY;
  const out = Array.from({ length: days }, (_, i) => ({ day: first + i * DAY, n: 0 }));
  for (const e of s.events) {
    if (QUIET.has(e.type)) continue;
    const i = Math.floor((Date.parse(e.ts) - first) / DAY);
    if (i >= 0 && i < days) out[i].n++;
  }
  return out;
}

export interface ExecRow {
  dept: string; name: string; group: string; exec: Agent | null; ledByFounder: boolean;
  report: { text: string; ts: string } | null;
  open: number; blocked: number; decisions: number; working: number; doneWeek: number; people: number;
  health: string; lastActive: string | null; attention: number;
}
export function execRows(s: Snapshot, now = Date.now()): ExecRow[] {
  const weekAgo = now - 7 * DAY;
  const doneBy = new Map<string, number>(); const lastBy = new Map<string, string>();
  for (const e of s.events) {
    const d = deptOfEvent(s, e); if (!d) continue;
    if (!QUIET.has(e.type)) lastBy.set(d, e.ts);
    if (e.type === "task.status" && (e.data as { status?: string }).status === "done" && Date.parse(e.ts) >= weekAgo) doneBy.set(d, (doneBy.get(d) ?? 0) + 1);
  }
  return s.roster.departments.map((d) => {
    const st = deptStats(s, d.id);
    const blocked = st.blockedTasks + st.openBlockers;
    return {
      dept: d.id, name: d.name, group: d.group, exec: st.executive, ledByFounder: d.executive === s.founderId,
      report: st.lastReport ? { text: st.lastReport.text, ts: st.lastReport.ts } : null,
      open: st.openTasks, blocked, decisions: st.openDecisions, working: st.presence.working, doneWeek: doneBy.get(d.id) ?? 0, people: st.agents.length,
      health: st.health, lastActive: lastBy.get(d.id) ?? null,
      attention: (st.health === "nogo" ? 100 : st.health === "caution" ? 40 : 0) + blocked * 10 + st.openDecisions * 8 + st.presence.working,
    };
  });
}

/** The department an event belongs to: its task's, its blocker's or decision's, else its actor's. */
export function deptOfEvent(s: Snapshot, e: SwitchyardEvent): string | null {
  const d = e.data as Record<string, unknown>;
  if (typeof d.department === "string") return d.department;
  const id = typeof d.id === "string" ? d.id : null; const taskId = typeof d.taskId === "string" ? d.taskId : null;
  const t = taskById(s, taskId ?? (id?.startsWith("T-") ? id : null)); if (t) return t.department;
  if (id?.startsWith("Q-")) { const q = s.decisions.find((x) => x.id === id); if (q?.department) return q.department; }
  if (id?.startsWith("B-")) { const b = s.blockers.find((x) => x.id === id); if (b?.department) return b.department; if (b?.taskId) return taskById(s, b.taskId)?.department ?? null; }
  if (id?.startsWith("D-")) { const v = s.deliverables.find((x) => x.id === id); if (v) return taskById(s, v.taskId)?.department ?? null; }
  return agentById(s, e.actor)?.department ?? null;
}

export type FeedKind = "done" | "decision" | "blocker" | "memory" | "people" | "work" | "word";
export interface FeedItem { id: string; ts: string; actor: string; kind: FeedKind; icon: string; verb: string; title: string; detail?: string; taskId?: string; dept: string | null; tone?: "go" | "caution" | "hold" | "data" }
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** The company feed, newest first: work finished and approved, decisions, blockers raised and cleared, what Company
 * memory learned, people joining, new work, goals and directives. */
export function feed(s: Snapshot, limit = 120): FeedItem[] {
  const out: FeedItem[] = []; const joined = new Set<string>();
  for (let i = s.events.length - 1; i >= 0 && out.length < limit; i--) {
    const e = s.events[i]; const d = e.data as Record<string, unknown>; const base = { id: e.id, ts: e.ts, actor: e.actor, dept: deptOfEvent(s, e) };
    switch (e.type) {
      case "task.status": {
        const t = taskById(s, str(d.id)); if (!t) break;
        if (d.status === "done") out.push({ ...base, actor: t.ownerId ?? e.actor, kind: "done", icon: "check", verb: "finished", title: t.title, detail: clip(str(d.note), 220), taskId: t.id, tone: "go" });
        else if (d.status === "in_review") out.push({ ...base, kind: "work", icon: "review", verb: "sent for review", title: t.title, taskId: t.id, tone: "hold" });
        break;
      }
      case "task.created": {
        if (/^Get to know the company/i.test(str(d.title))) break;   // the onboarding task is shown as the hire
        out.push({ ...base, kind: "work", icon: "task", verb: "opened", title: str(d.title), detail: clip(str(d.outcome), 200), taskId: str(d.id) || undefined });
        break;
      }
      case "deliverable.reviewed": {
        const v = s.deliverables.find((x) => x.id === d.id); if (!v) break;
        const ok = d.verdict === "approved";
        out.push({ ...base, kind: ok ? "done" : "work", icon: ok ? "check" : "review", verb: ok ? `approved ${nameOf(s, v.submittedBy)}'s` : `asked ${nameOf(s, v.submittedBy)} for changes on`, title: v.title, detail: clip(str(d.note), 220), taskId: v.taskId, tone: ok ? "go" : "caution" });
        break;
      }
      case "decision.made": {
        const q = s.decisions.find((x) => x.id === d.id); if (!q) break;
        out.push({ ...base, kind: "decision", icon: "spark", verb: "decided", title: q.title, detail: clip([str(d.choice), str(d.rationale)].filter(Boolean).join(" — "), 240), tone: "data" });
        break;
      }
      case "blocker.raised": out.push({ ...base, kind: "blocker", icon: "alert", verb: "sent for review", title: clip(str(d.summary), 160), taskId: str(d.taskId) || undefined, tone: "caution" }); break;
      case "blocker.resolved": {
        const b = s.blockers.find((x) => x.id === d.id); if (!b) break;
        out.push({ ...base, kind: "blocker", icon: "shield", verb: "cleared a review", title: clip(b.summary, 160), detail: clip(str(d.resolution), 200), taskId: b.taskId ?? undefined, tone: "go" });
        break;
      }
      case "lesson.recorded": out.push({ ...base, kind: "memory", icon: "sparkles", verb: "Company memory learned", title: str(d.text) }); break;
      case "goal.created": {
        const owner = str(d.ownerId);
        if (d.source === "hire" && owner) {
          if (joined.has(owner)) break; joined.add(owner);
          const a = agentById(s, owner);
          out.push({ ...base, actor: owner, kind: "people", icon: "users", verb: "joined", title: a ? `${a.title} · ${deptName(s, a.department)}` : "the company", dept: a?.department ?? base.dept });
        } else out.push({ ...base, kind: "word", icon: "bolt", verb: "set a goal", title: str(d.title), detail: clip(str(d.outcome) !== str(d.title) ? str(d.outcome) : "", 200) });
        break;
      }
      case "directive.issued": out.push({ ...base, kind: "word", icon: "megaphone", verb: "issued a directive", title: clip(str(d.text), 240) }); break;
      case "message.posted": if (d.kind === "report") out.push({ ...base, kind: "word", icon: "message", verb: "reported to the founder", title: clip(str(d.text), 240) }); break;
    }
  }
  return out;
}

export const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);
export const nameOf = (s: Snapshot, id?: string | null) => (!id ? "" : id === s.founderId ? "You" : id === "system" ? "Switchyard" : agentById(s, id)?.name ?? id);
export const deptName = (s: Snapshot, id?: string | null) => s.roster.departments.find((d) => d.id === id)?.name ?? id ?? "";

/** "Today", "Yesterday", "Tuesday", or "Tue, Dec 2". */
export function dayLabel(ts: string, now = Date.now()): string {
  const d = new Date(ts); const a = new Date(now); a.setHours(0, 0, 0, 0);
  const diff = Math.round((a.getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / DAY);
  if (diff <= 0) return "Today";
  if (diff === 1) return "Yesterday";
  if (diff < 7) return d.toLocaleDateString("en-US", { weekday: "long" });
  return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}
export function byDay<T extends { ts: string }>(xs: T[], now = Date.now()): { day: string; items: T[] }[] {
  const out: { day: string; items: T[] }[] = [];
  for (const x of xs) { const k = dayLabel(x.ts, now); const last = out.at(-1); if (last?.day === k) last.items.push(x); else out.push({ day: k, items: [x] }); }
  return out;
}
