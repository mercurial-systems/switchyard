// Review Room · Sessions: the small pieces the overview cards and the docked session share.
import { fmtAgo, useNow } from "../components";
import { STATES, compact, type AuthorityInfo, type OriginKind, type SessionCard } from "../lib/sessions";

export const PROVIDER: Record<string, string> = { claude: "Claude", codex: "Codex" };
export const ORIGIN_ICON: Record<OriginKind, string> = { queue: "building", "start-work": "play", review: "review", rework: "back", resume: "play", decide: "ceo", unblock: "alert", request: "message", direct: "users" };
const clock = (ms: number) => { const t = Math.max(0, Math.floor(ms / 1000)); const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), x = (n: number) => String(n).padStart(2, "0"); return h ? `${h}:${x(m)}:${x(t % 60)}` : `${m}:${x(t % 60)}`; };

/** Running: a ticking clock; queued: place in line; ended: how long ago. */
export function When({ c }: { c: SessionCard }) {
  const live = (c.state === "running" || c.state === "waiting") && c.endedAt == null; const now = useNow(live ? 1000 : 30_000);
  if (live) return <span className="mono" title="elapsed in this run">{c.startedAt ? clock(now - c.startedAt) : "—"}</span>;
  if (c.state === "queued") return <span className="mono">{c.place ? `#${c.place} in line` : "waiting"}</span>;
  return <span className="mono" title={c.endedAt ? new Date(c.endedAt).toISOString() : undefined}>{c.endedAt ? fmtAgo(Math.min(c.endedAt, now), now) /* ended after the last 30 s tick: "just now", never "in a moment" */ : "—"}</span>;
}
export function StateMark({ c }: { c: SessionCard }) {
  const x = STATES[c.state];
  return <span className={`rs-state s-${x.s}`}><span className={`rs-dot ${x.s} ${c.state === "running" ? "live" : ""}`} /><b>{x.label}</b><When c={c} /></span>;
}
export function AuthorityTag({ a }: { a: AuthorityInfo }) {
  if (a.paused) return <span className="rs-auth paused" title={a.note ?? undefined}>paused</span>;
  return <span className={`rs-auth ${a.mode === "autonomous" ? "auto" : ""}`} title={a.mode === "autonomous" ? `autonomous: agents work through to production, the executive decides${a.note ? `; ${a.note}` : ""}; only payments, personal information, private keys and authority & upgrades go to the founder for review` : "supervised: read-only or the role folder; decisions go to the founder"}>{a.mode}</span>;
}
export const tokenLine = (c: SessionCard) => (c.tokens == null ? null : `${compact(c.tokens)} tok${c.cacheRead ? ` · ${compact(c.cacheRead)} cached` : ""}`);

/** The state line in plain words: record ids ("B-3HNYXF with Henrik Pillai: …") become a lead ("Held by Henrik Pillai")
 * and the reason, so the row reads like a sentence instead of a log line. */
export function Said({ line, me }: { line: string; me: string }) {
  const id = /^([BDQT])-[A-Z0-9]{6}('s)?\s*/;
  const m = id.exec(line); if (!m) return <span className="rs-said">{line}</span>;
  const rest = line.slice(m[0].length);
  const word = { B: "Review", D: "Deliverable", Q: "Decision", T: "Task" }[m[1] as "B" | "D" | "Q" | "T"];
  let lead = word, body = rest;
  const w = /^with ([^:]+):\s*/.exec(rest), e = /^escalated to (.+)$/.exec(rest), r = /^(decided|resolved|accepted|returned|rejected|changes requested)(:\s*)?/i.exec(rest);
  const who = (n: string) => (n.trim() === me ? "you" : n.trim());
  if (w) { lead = who(w[1]) === "you" ? "Waiting on you" : `Held by ${who(w[1])}`; body = rest.slice(w[0].length); }
  else if (e) { lead = `Escalated to ${who(e[1])}`; body = ""; }
  else if (r) { lead = `${word} ${r[1].toLowerCase()}`; body = rest.slice(r[0].length); }
  return <><b className="rs-lead">{lead}</b>{body && <span className="rs-said"> · {body}</span>}</>;
}
