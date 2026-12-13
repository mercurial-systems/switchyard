// Agent profile, route agent{id}: identity and reporting line, presence and focus, responsibilities from
// ROLE.md, the role files (SOUL, KNOWLEDGEBASE, RESOURCES, AGENT, memory) in a Markdown viewer, work (tasks, queue,
// reviews owed), blockers and decisions, deliverables and runs. Actions: run on a task (switchyard:run:start after a
// confirm step), stop the live run, open the role folder. The live log comes from switchyard:run:line (useLiveRuns); a past
// run's saved output comes from switchyard:run:log (state/runs/<runId>.jsonl, parsed in core/runtime.mjs).
import { useEffect, useRef, useState } from "react";
import { Avatar, Button, Empty, Field, KV, Panel, Pill, Select, Time, ViewHead } from "../components";
import { api } from "../lib/api";
import { navigate, openTask } from "../lib/routes";
import { agentById, deptById, directReports, inbox, isOpenTask, nameOf, presenceOf, runTokens, taskById } from "../lib/select";
import { append, startRun, stopRun, useLiveRuns, useSnapshot } from "../lib/store";
import { sessionHash } from "../lib/harness";
import { providerName, useProviderOptions } from "../lib/models";
import { STOPPED, capsNote } from "../lib/work";
import type { AccessMode, Agent as A, LiveRun, Provider, RunLog, RunRecord, Snapshot } from "../lib/types";
import { HarnessFrame } from "./harness-kit";
import "./agent.css";
import { BlockerCard, DecisionCard, DeliverableCard, Err, FileDoc, PresenceMark, Sec, TaskLine, TaskLink, Who, useAct } from "./task-kit";


/** The subscription this agent's harness runs use (core/harness.mjs providerFor): agent, then department, then default. */
export const providerOf = (s: Snapshot, a: A): Provider => s.settings.providerAgent[a.id] ?? s.settings.providerDept[a.department] ?? s.settings.provider;
/** The agent's harness session to show: the live run's, else the newest harness run's. */
const sessionOf = (s: Snapshot, id: string, live: LiveRun[]) => live.find((r) => r.state === "running" && r.sessionId)?.sessionId
  ?? s.runs.filter((r) => r.agentId === id && r.runtime === "harness" && r.sessionId).at(-1)?.sessionId ?? null;

const FILES = ["memory/CONTEXT.md", "AGENT.md", "SOUL.md", "KNOWLEDGEBASE.md", "RESOURCES.md", "ROLE.md", "memory/WORKLOG.md"];

export default function Agent({ id }: { id: string }) {
  const s = useSnapshot(); const a = agentById(s, id);
  const live = useLiveRuns().filter((r) => r.agentId === id);
  const [starting, setStarting] = useState(false); const head = useAct();
  if (!a) return <div className="view"><ViewHead title="Agent" sub={id} /><Empty>No agent “{id}” in org/roster.json.</Empty></div>;
  const dept = deptById(s, a.department); const running = live.find((r) => r.state === "running");
  return <div className="view">
    <ViewHead title={a.name} right={<>
      <Button tier="write" icon="play" disabled={Boolean(running)} title={running ? "a run is live" : s.settings.runtime === "harness" ? `start a Harness session as this agent on ${providerName(providerOf(s, a))}` : "start a Claude Code session as this agent"} onClick={() => setStarting(!starting)}>Run on task…</Button>
      {running && <Button tier="danger" icon="stop" onClick={head.run(() => stopRun(running.id))}>Stop</Button>}
      <Button icon="folder" title={a.dir} onClick={head.run(() => api.openPath(a.dir))}>Open folder</Button>
    </>} />
    <Err err={head.err} />
    {starting && !running && <RunStarter a={a} s={s} onDone={() => setStarting(false)} />}
    <Hero a={a} s={s} live={live} />
    <Session a={a} s={s} live={live} />
    <div className="grid g32 start">
      <div className="col">
        <Panel title="Responsibilities" right="ROLE.md"><FileDoc path={`${a.dir}/ROLE.md`} pick={/^(mandate|responsibilities)\b/i} /></Panel>
        <Files a={a} />
      </div>
      <div className="col">
        <Work a={a} s={s} />
        <Items a={a} s={s} />
        <Deliverables a={a} s={s} />
        <Runs a={a} s={s} />
      </div>
    </div>
  </div>;
}

const LEVEL: Record<string, string> = { executive: "Executive", manager: "Manager", employee: "Team member" };
const modelOf = (s: Snapshot, a: A) => s.settings.runtime === "harness"
  ? a.model ?? (providerOf(s, a) === "codex" ? s.settings.defaultModelCodex : s.settings.defaultModelClaude) ?? s.settings.defaultModel ?? (providerOf(s, a) === "codex" ? "balanced: newest Codex Sol" : "balanced: newest Sonnet")
  : a.model ?? s.settings.defaultModel ?? "Claude Code default";

/** Who they are and what they are doing now, in one card: identity on the left, now on the right, the setup underneath. */
function Hero({ a, s, live }: { a: A; s: Snapshot; live: LiveRun[] }) {
  const reports = directReports(s, a.id); const grants = s.access[a.id] ?? [];
  const p = s.presence[a.id]; const running = live.find((r) => r.state === "running"); const queued = live.filter((r) => r.state === "queued");
  const task = taskById(s, running?.taskId ?? p?.taskId); const box = inbox(s, a.id);
  const done = s.tasks.filter((t) => t.ownerId === a.id && t.status === "done").length;
  const delivered = s.deliverables.filter((d) => d.submittedBy === a.id).length; const runs = s.runs.filter((r) => r.agentId === a.id).length;
  const log = useRef<HTMLPreElement>(null); const q = useAct();
  useEffect(() => { const el = log.current; if (el) el.scrollTop = el.scrollHeight; }, [running?.tail]);   // the tail is a new array per line (capped at 400, so its length stops changing)
  const goDept = (e: { preventDefault(): void }) => { e.preventDefault(); navigate({ name: "dept", id: a.department }); };
  return <section className="ag-hero">
    <div className="ag-id">
      <Avatar id={a.id} name={a.name} p={presenceOf(s, a.id)} size={84} />
      <div className="ag-who">
        <h2>{a.title}</h2>
        <div className="ag-chips">
          <a href="#" className="ag-chip" onClick={goDept}>{deptById(s, a.department)?.name ?? a.department}</a>
          <span className="ag-chip">{LEVEL[a.level] ?? a.level}</span>
          <span className="ag-chip">Reports to {a.reportsTo === s.founderId ? "you" : <Who id={a.reportsTo} s={s} />}</span>
        </div>
      </div>
    </div>
    <div className="ag-now">
      <div className="ag-k">Now{p?.since ? <> · since <Time ts={p.since} /></> : null}</div>
      <div className="ag-state"><PresenceMark s={s} id={a.id} />{task ? <a href="#" className="ag-task" onClick={(e) => { e.preventDefault(); openTask(task.id); }}>{task.title}</a> : <span className="ag-dim">{box.tasks.length ? `${box.tasks.length} open task${box.tasks.length > 1 ? "s" : ""}, none running` : "No open task"}</span>}</div>
      {p?.note && <p className="ag-note" title={p.note}>{p.note}</p>}
      {a.focus && <p className="ag-focus"><span className="ag-k">Focus</span>{a.focus}</p>}
      {queued.map((r) => <div key={r.id} className="ag-state">
        <Pill s="hold">queued</Pill>{r.taskId ? <span className="ag-dim ellipsis">{taskById(s, r.taskId)?.title ?? r.taskId}</span> : <span className="ag-dim">inbox</span>}
        <span className="right" /><Button small tier="write" icon="play" onClick={q.run(() => startRun(a.id, { runId: r.id, ...(r.taskId ? { taskId: r.taskId } : {}) }))}>Start now</Button>
      </div>)}
      <Err err={q.err} />
    </div>
    <div className="ag-stats">
      {[[box.tasks.length, "open tasks"], [done, "done"], [delivered, "deliverables"], [runs, "runs"], [reports.length, "direct reports"]].map(([n, l]) => <div key={l as string}><b>{n}</b><span>{l}</span></div>)}
    </div>
    <dl className="ag-facts">
      <div><dt>Direct reports</dt><dd>{reports.length ? reports.map((r, i) => <span key={r.id}><Who id={r.id} s={s} />{i < reports.length - 1 ? ", " : ""}</span>) : "None"}</dd></div>
      <div><dt>Runs on</dt><dd><RunsOn a={a} s={s} /></dd></div>
      <div><dt>Model</dt><dd>{modelOf(s, a)}</dd></div>
      <div><dt>Access</dt><dd>{grants.length ? grants.map((g) => g.scope).join(", ") : "Read-only on company code"}</dd></div>
      <div className="wide"><dt>Role folder</dt><dd className="mono" title={a.dir}>{a.dir}</dd></div>
    </dl>
    {running && <div className="ag-live">
      <Sec right={<span className="mono tiny muted">{running.runtime === "harness" ? "Harness" : running.pid ? `pid ${running.pid}` : ""}</span>}>Live run{running.taskId ? <> on <TaskLink id={running.taskId} s={s} /></> : null}</Sec>
      <pre ref={log} className="va-log">{running.tail.length ? running.tail.join("\n") : "Waiting for the first output…"}</pre>
    </div>}
  </section>;
}

/** Which subscription this agent runs on: its own override, else its department's, else the Switchyard default (the founder sets it). */
function RunsOn({ a, s }: { a: A; s: Snapshot }) {
  const own = s.settings.providerAgent[a.id] ?? ""; const { err, run } = useAct(); const provs = useProviderOptions();
  const inherited = s.settings.providerDept[a.department] ? `department: ${providerName(s.settings.providerDept[a.department])}` : `default: ${providerName(s.settings.provider)}`;
  if (s.settings.runtime !== "harness") return <span>claude CLI (the Harness is off in Runs &amp; autonomy)</span>;
  return <span className="row nowrap" style={{ gap: 8, fontFamily: "var(--sans)" }}>
    <Select value={own} onChange={(v) => void run(() => append("settings.updated", { key: `providerAgent.${a.id}`, value: v || null }))().catch(() => {})} options={[{ value: "", label: `Inherit (${inherited})` }, ...provs]} />
    <span className="muted tiny">Harness</span><Err err={err} />
  </span>;
}

/** The agent's Harness session in the Workbench: chat, steer, stop and answer it here (only the founder answers). */
function Session({ a, s, live }: { a: A; s: Snapshot; live: LiveRun[] }) {
  const sid = sessionOf(s, a.id, live);
  if (s.settings.runtime !== "harness" && !sid) return null;
  return <Panel title="Harness session" right={sid ? <span className="mono" title={sid}>{sid.slice(0, 8)}</span> : undefined}>
    {sid ? <HarnessFrame hash={sessionHash(sid)} height={560} /> : <Empty>{a.name.split(" ")[0]} has not run in the Harness yet. Run on task… above starts a session, and it opens here to read and steer.</Empty>}
  </Panel>;
}

/** The confirm step before a run: pick one of the agent's tasks (or the inbox), add an optional note, start. */
function RunStarter({ a, s, onDone }: { a: A; s: Snapshot; onDone: () => void }) {
  const tasks = [...s.tasks.filter((t) => t.ownerId === a.id && isOpenTask(t)), ...inbox(s, a.id).queue];   // own work, then an executive's unassigned queue
  const [task, setTask] = useState(tasks[0]?.id ?? ""); const [note, setNote] = useState(""); const { err, run } = useAct();
  const harness = s.settings.runtime === "harness";
  const [access, setAccess] = useState<"" | AccessMode>("");   // "" = decided from the task: write for task work, read-only for the inbox
  const mode: AccessMode = access || (task ? "workspace_write" : "read_only");
  const resumes = Boolean(task) && s.runs.some((r) => r.agentId === a.id && r.taskId === task && r.sessionId && r.status !== "requested");
  const grants = (s.access[a.id] ?? []).map((g) => g.scope);
  // Per-run caps are off by default (internal org): name the ones the founder set, else say there is none.
  const caps = capsNote(s.settings); const stopped = s.settings.autonomyPaused;
  return <Panel title={`Start a run as ${a.name}`} status="hold">
    <div className="grid g2" style={{ gap: "var(--s3)" }}>
      <Field label="Task"><Select value={task} onChange={setTask} options={[...tasks.map((t) => ({ value: t.id, label: `${t.id} · ${t.title}` })), { value: "", label: "No task: work the inbox" }]} /></Field>
      <Field label="Note to the agent (optional)"><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Anything to focus on" /></Field>
    </div>
    {harness && <div className="grid g2" style={{ gap: "var(--s3)", marginTop: "var(--s3)" }}>
      <Field label="Access in this run"><Select value={access} onChange={(v) => setAccess(v as "" | AccessMode)} options={[{ value: "", label: `From the task (${task ? "write in the role folder" : "read-only"})` }, { value: "read_only", label: "Read-only" }, { value: "workspace_write", label: "Write in the role folder" }]} /></Field>
      <Field label="Subscription"><input readOnly value={`${providerName(providerOf(s, a))} (this Mac's sign-in)`} /></Field>
    </div>}
    <p className="va-sub" style={{ margin: "var(--s3) 0" }}>
      {harness
        ? <>Starts a Harness session as {a.name} (@{a.id}) on {providerName(providerOf(s, a))} in <span className="mono">{a.dir}</span>, {mode === "workspace_write" ? "writing only in the role folder" : "read-only"}; company code stays read-only. {caps} At most {s.settings.maxConcurrentRuns} runs at once.{resumes ? " It continues the agent's session on this task." : ""}</>
        : <>Starts a Claude Code session as {a.name} (@{a.id}) in <span className="mono">{a.dir}</span>, {grants.length ? `with ${grants.join(", ")} beyond read-only` : "read-only on company code"}.
      {" "}{caps} At most {s.settings.maxConcurrentRuns} runs at once.{resumes ? " It resumes the agent's previous session on this task." : ""}</>}
      {!tasks.length && " This agent has no open task."}
    </p>
    <div className="row"><Err err={err} />{stopped && <span className="va-sub stopped-note">{STOPPED}</span>}<span className="right" /><Button onClick={onDone}>Cancel</Button>
      <Button tier="write" icon="play" disabled={stopped} title={stopped ? STOPPED : undefined} onClick={run(async () => { await startRun(a.id, { ...(task ? { taskId: task } : {}), ...(note.trim() ? { prompt: note.trim() } : {}), ...(harness && access ? { access } : {}) }); onDone(); })}>Start run</Button></div>
  </Panel>;
}

function Files({ a }: { a: A }) {
  const [file, setFile] = useState(FILES[0]);
  return <Panel title="Role files">
    <div className="va-chips" style={{ marginBottom: "var(--s3)" }}>{FILES.map((f) => <button key={f} className={f === file ? "on" : ""} onClick={() => setFile(f)}>{f.replace("memory/", "")}</button>)}</div>
    <FileDoc key={file} path={`${a.dir}/${file}`} />
  </Panel>;
}

function Work({ a, s }: { a: A; s: Snapshot }) {
  const box = inbox(s, a.id);
  const done = s.tasks.filter((t) => t.ownerId === a.id && t.status === "done").slice(-5).reverse();
  return <Panel title="Work" right={`${box.tasks.length} open`}>
    {box.tasks.length ? <div>{box.tasks.map((t) => <TaskLine key={t.id} t={t} s={s} owner={false} />)}</div> : <Empty>No open task assigned.</Empty>}
    {box.queue.length > 0 && <><Sec n={box.queue.length}>Unassigned in the department queue</Sec><div>{box.queue.map((t) => <TaskLine key={t.id} t={t} s={s} owner={false} />)}</div></>}
    {box.reviews.length > 0 && <><Sec n={box.reviews.length}>Reviews owed</Sec><div>{box.reviews.map((d) => <div key={d.id} className="va-sub" style={{ padding: "3px 0" }}><TaskLink id={d.taskId} s={s} /> {d.title} · from {nameOf(s, d.submittedBy)} <Time ts={d.createdAt} /></div>)}</div></>}
    {done.length > 0 && <><Sec n={done.length}>Recently done</Sec><div>{done.map((t) => <TaskLine key={t.id} t={t} s={s} owner={false} />)}</div></>}
  </Panel>;
}

function Items({ a, s }: { a: A; s: Snapshot }) {
  const blockers = s.blockers.filter((b) => b.status === "open" && (b.raisedBy === a.id || b.routedTo === a.id));
  const decisions = s.decisions.filter((q) => q.status === "open" && (q.requestedBy === a.id || q.routedTo === a.id));
  const n = blockers.length + decisions.length;
  return <Panel title="In review and decisions" right={`${n}`} status={blockers.length ? "caution" : undefined}>
    {n ? <div className="list">{blockers.map((b) => <BlockerCard key={b.id} b={b} s={s} />)}{decisions.map((q) => <DecisionCard key={q.id} q={q} s={s} />)}</div> : <Empty>Nothing raised by or waiting on {a.name.split(" ")[0]}.</Empty>}
  </Panel>;
}

function Deliverables({ a, s }: { a: A; s: Snapshot }) {
  const ds = s.deliverables.filter((d) => d.submittedBy === a.id).reverse();
  return <Panel title="Deliverables" right={`${ds.length}`}>
    {ds.length ? <div className="list">{ds.slice(0, 8).map((d) => <DeliverableCard key={d.id} d={d} s={s} showTask />)}</div> : <Empty>Nothing submitted yet.</Empty>}
  </Panel>;
}

const dur = (r: RunRecord) => {
  const ms = (r.finishedAt ? Date.parse(r.finishedAt) : Date.now()) - Date.parse(r.startedAt ?? "");
  if (!Number.isFinite(ms) || ms < 0) return "—";
  const m = Math.floor(ms / 60000); return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m ${Math.round((ms % 60000) / 1000)}s`;
};
const RUN_S = { requested: "hold", running: "data", finished: undefined, lost: "caution", cancelled: undefined } as const;
function Runs({ a, s }: { a: A; s: Snapshot }) {
  const runs = s.runs.filter((r) => r.agentId === a.id).reverse();
  const cost = runs.reduce((n, r) => n + (r.costUsd ?? 0), 0);
  const [pick, setPick] = useState<string | null>(null);   // the run whose saved log is shown; default: the newest past run
  const shown = runs.find((r) => r.id === pick) ?? runs.find((r) => r.status === "finished" || r.status === "lost");
  return <Panel title="Runs" right={runs.length ? `${runs.length} · $${cost.toFixed(2)}` : "0"}>
    {runs.length ? <div style={{ overflowX: "auto" }}><table className="dense">
      <thead><tr><th>Run</th><th>Task</th><th>Status</th><th>Started</th><th className="num">Cost</th></tr></thead>
      <tbody>{runs.slice(0, 20).map((r) => <tr key={r.id} className={shown?.id === r.id ? "sel" : ""} style={{ cursor: "pointer" }} onClick={() => setPick(r.id)} title={[r.summary ?? r.prompt, r.startedAt && `ran ${dur(r)}`, r.exitCode != null && `exit ${r.exitCode}`, "click for the saved log"].filter(Boolean).join(" · ")}>
        <td className="mono">{r.id}</td><td>{r.taskId ? <TaskLink id={r.taskId} s={s} /> : <span className="dim">inbox</span>}</td>
        <td><Pill s={r.status === "finished" && r.exitCode ? "caution" : RUN_S[r.status]}>{r.status === "finished" && r.exitCode ? `exit ${r.exitCode}` : r.status}</Pill></td>
        <td><Time ts={r.startedAt ?? r.requestedAt} /></td><td className="num" title={runTokens(r)?.detail ?? r.cap ?? undefined}>{r.costUsd != null ? `$${r.costUsd.toFixed(r.costUsd < 0.1 ? 4 : 2)}` : runTokens(r)?.short ?? "—"}{r.costUsd == null && r.cacheRead ? <span className="dim"> +{Math.round(r.cacheRead / 1000)}k cached</span> : null}</td>
      </tr>)}</tbody>
    </table></div> : <Empty>No runs yet.</Empty>}
    {shown && <RunLogView key={shown.id} r={shown} />}
  </Panel>;
}

/** One run's saved output (assistant text, tool calls, result with cost), re-read when the run's status changes. */
function RunLogView({ r }: { r: RunRecord }) {
  const [log, setLog] = useState<RunLog | null>(null); const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let on = true;
    api.runLog(r.id).then((l) => { if (on) { setLog(l); setErr(null); } }, (e: Error) => { if (on) setErr(e.message); });
    return () => { on = false; };
  }, [r.id, r.status, r.finishedAt]);
  const res = log?.result;
  const meta = [log?.model, log?.sessionId && `session ${log.sessionId}`, res?.costUsd != null && `$${res.costUsd.toFixed(4)}`, res?.turns && `${res.turns} turns`].filter(Boolean).join(" · ");
  return <div className="va-runlog">
    <Sec>Saved log {r.id}</Sec>
    {meta && <div className="mono tiny muted" style={{ margin: "-2px 0 6px" }}>{meta}</div>}
    {err ? <Err err={err} /> : !log ? <div className="va-sub">Reading the run log…</div>
      : log.missing ? <Empty>No saved output for {r.id}{r.summary ? `: ${r.summary}` : "."}</Empty>
      : <pre className="va-log">{log.truncated ? `… ${log.truncated} earlier lines\n` : ""}{log.lines.join("\n") || "(empty)"}</pre>}
  </div>;
}
