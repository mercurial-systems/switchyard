// Start work, at the top of every task drawer (so in every view that opens one): one click runs the task's owner on this
// task as that agent (run.requested via "start-work", as the founder; main's pump starts it now if a slot is free, else it
// waits with its place shown). While it runs: "Running as <name>", elapsed time, tokens counted toward the cap, Stop and
// Open session (the agent's profile, whose Harness session panel shows the live session). States: src/lib/work.ts.
import { providerName } from "../lib/models";
import { Button, Icon, Pill, useNow } from "../components";
import { navigate } from "../lib/routes";
import { nameOf } from "../lib/select";
import { append, refreshLiveRuns, stopRun, useLiveRuns } from "../lib/store";
import type { Snapshot, Task } from "../lib/types";
import { isAutonomousDept, startWorkState, tokensLine } from "../lib/work";
import { providerOf } from "./Agent";
import { Err, Who, useAct } from "./task-kit";


const clock = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const x = (n: number) => String(n).padStart(2, "0"); return h ? `${h}:${x(m)}:${x(s % 60)}` : `${m}:${x(s % 60)}`; };
const box = { flexDirection: "column", alignItems: "stretch", gap: 8 } as const;

/** focusOwner: the drawer's owner control, used for "Assign an owner". onLeave: close the drawer before navigating. */
export default function StartWork({ t, s, focusOwner, onLeave }: { t: Task; s: Snapshot; focusOwner: () => void; onLeave: () => void }) {
  const live = useLiveRuns(); const st = startWorkState(s, t, live); const a = useAct(); const now = useNow(1000);
  if (st.kind === "hidden") return null;
  if (st.kind === "review") return <div className="va-sub" style={{ display: "flex", gap: 6, alignItems: "center" }}>
    <Icon name="review" size={14} />In review with <Who id={st.reviewer} s={s} />{st.deliverableId && <span className="mono dim">{st.deliverableId}</span>}
    {st.reviewer === s.founderId && <span>· waiting on you in the Founder's Office</span>}
  </div>;
  if (st.kind === "assign") return <div className="item" style={box}>
    <div className="row"><Button tier="primary" icon="users" onClick={focusOwner}>Assign an owner</Button><span className="va-sub">Start work runs the task's owner on it; choose one below.</span></div>
  </div>;
  if (st.kind === "disabled") return <div className="item" style={box}>
    <div className="row nowrap"><Button tier="primary" icon="play" disabled title={st.reason}>Start work</Button><span className="va-sub" style={{ minWidth: 0 }}>{st.reason}</span></div>
  </div>;
  if (st.kind === "ready") {
    const agent = s.roster.agents.find((x) => x.id === st.agentId);
    const how = s.settings.runtime === "harness" && agent ? `on the Harness (${providerName(providerOf(s, agent))})` : "on the claude CLI";
    const start = a.run(async () => { await append("run.requested", { agentId: st.agentId, taskId: t.id, via: "start-work" }); await refreshLiveRuns(); });
    return <div className="item" style={box}>
      <div className="row nowrap">
        <Button tier="primary" icon="play" onClick={start}>Start work</Button>
        <span className="va-sub" style={{ minWidth: 0 }}>{isAutonomousDept(s.settings, t.department)
          ? <>Runs {nameOf(s, st.agentId)} on this task {how} autonomously (sandboxed, with the open internet): its branch switchyard/{t.id} in each repo's shared working folder{t.repos.length ? ` (${t.repos.join(", ")})` : ""}, tests, delivery for review, then merge, deploy and verify. It clears its own obstacles; only payments, personal information, private keys and authority & upgrades come to you for review.</>
          : <>Runs {nameOf(s, st.agentId)} on this task {how}, writing only in their role folder and department workspace. They clear what is in their way themselves and deliver; a code change or a deploy they prepare and ask for as a decision, and payments, personal information, private keys and authority go to you for review.</>}</span>
      </div>
      {st.behind && <div className="va-sub"><Icon name="clock" size={12} /> {nameOf(s, st.agentId)} is running {st.behind.taskId ?? "an inbox run"} now: this queues behind it.</div>}
      <Err err={a.err} />
    </div>;
  }
  if (st.kind === "queued") {
    const cancel = a.run(async () => { await append("run.cancelled", { id: st.runId, note: "cancelled from the task drawer" }); await refreshLiveRuns(); });
    return <div className="item" style={box}>
      <div className="row nowrap">
        <Pill s="hold">{st.place ? `queued · #${st.place}` : "queued"}</Pill>
        <span className="va-sub" style={{ flex: 1, minWidth: 0 }}>{st.via === "review" ? "Review by" : "Run as"} <Who id={st.agentId} s={s} />: {st.note}</span>
        <Button small tier="danger" onClick={cancel}>Cancel</Button>
      </div>
      <Err err={a.err} />
    </div>;
  }
  const cap = s.settings.runTokenCap;
  const open = () => { onLeave(); navigate({ name: "agent", id: st.agentId }); };
  return <div className="item" style={{ ...box, borderColor: "var(--ice-line)" }}>
    <div className="row nowrap">
      <Pill s="data">{st.review ? "reviewing" : "running"}</Pill>
      <span className="ellipsis" style={{ color: "var(--fg)", fontWeight: 500, minWidth: 0 }}>{st.review ? "Reviewing" : "Running"} as {nameOf(s, st.agentId)}</span>
      <span className="mono small" title="elapsed">{st.startedAt ? clock(now - st.startedAt) : "—"}</span>
      <span className="right" />
      <Button small icon="harness" title="this agent's live session in their profile" onClick={open}>Open session</Button>
      {st.stoppable && <Button small tier="danger" icon="stop" onClick={a.run(() => stopRun(st.runId))}>Stop</Button>}
    </div>
    {/* Its own line, so the agent's name is never cut short at drawer width. */}
    <span className="mono tiny muted" title={`tokens used (input minus cache reads, plus output)${cap != null ? ` · cap ${cap.toLocaleString("en-US")}` : " · no token cap"}${st.cacheRead ? ` · ${st.cacheRead.toLocaleString("en-US")} cache reads, not counted` : ""}`}>
      {tokensLine(st.tokens, cap)}
    </span>
    <Err err={a.err} />
  </div>;
}
