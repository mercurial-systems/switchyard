// The same session workspace lives in Harness, the agent profile and the review room.
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Avatar, Button, Dot, Icon, Markdown, fmtAbs, fmtAgo, toMs } from "../components";
import { api, isElectron } from "../lib/api";
import { useHarness, useWaiting } from "../lib/harness";
import { active, departmentRooms, queued, turnKey, type DepartmentRoom, type Turn } from "../lib/harness-departments";
import { providerName, useModels } from "../lib/models";
import { navigate, openTask } from "../lib/routes";
import { inbox } from "../lib/select";
import { reload, startRun, stopRun, useLiveRuns, useSnapshot } from "../lib/store";
import type { Agent, HarnessStatus, LiveRun, ProviderStatus, RunLog, RunRecord, Snapshot, Task } from "../lib/types";
import "./harness.css";

const STATE = {
  ready: { s: "go", label: "Engine ready" }, starting: { s: "hold", label: "Starting engine" },
  down: { s: "nogo", label: "Engine down" }, missing: { s: "nogo", label: "Engine unavailable" },
  off: { s: "unknown", label: "Engine off" },
} as const;
const describe = (e: unknown) => e instanceof Error ? e.message : String(e);
// Live lines update the rail as well as the conversation. Unchanged portraits
// stay mounted and subscribe to their own agent's talking state.
const Portrait = memo(Avatar);

export function EngineLine({ st }: { st: HarnessStatus | null }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!st) return <span className="muted small">{isElectron ? "Checking engine…" : "Desktop only"}</span>;
  const x = STATE[st.state];
  return <span className="hy-engine"><Dot s={x.s} />{x.label}
    {st.state !== "ready" && st.state !== "starting" && <>
      {(error || st.error) && <span className="hy-cut" title={error || st.error || ""}>{error || st.error}</span>}
      <Button small disabled={busy} onClick={async () => {
        setBusy(true); setError("");
        try { if (!await api.harnessRestart()) setError("Could not start the engine."); }
        catch (e) { setError(describe(e)); } finally { setBusy(false); }
      }}>Start engine</Button>
    </>}
  </span>;
}

export function planText(p: ProviderStatus): string {
  const parts = [p.fiveHour != null && "5-hour " + Math.round(p.fiveHour) + "%", p.weekly != null && "week " + Math.round(p.weekly) + "%"].filter(Boolean);
  if (p.credentials === "missing") return "Not installed";
  if (p.credentials === "error") return "Could not check sign-in";
  return [p.credentials === "unknown" ? "Installed · sign-in unverified" : "API configured", ...parts].join(" · ");
}

export function SignIns({ compact = false }: { compact?: boolean } = {}) {
  const st = useHarness();
  const models = useModels();
  const [ps, setPs] = useState<ProviderStatus[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    if (st?.state !== "ready") return;
    let active = true;
    const read = () => api.harnessProviders().then(p => {
      if (active) { setPs(p); setError(""); }
    }, e => { if (active) setError(describe(e)); });
    void read();
    window.addEventListener("focus", read);
    return () => { active = false; window.removeEventListener("focus", read); };
  }, [st?.state, st?.since]);
  if (st?.state !== "ready") return compact ? null : <span className="small muted">Provider status appears when the engine starts.</span>;
  if (error) return <span className="small c-caution hy-cut" title={error}>{error}</span>;
  const visible = compact ? ps.slice(0, 3) : ps;
  return <span className={"hy-providers" + (compact ? " hy-compact" : "")}>{visible.map(p => {
    const source = models?.sources.find(s => s.id === p.providerId);
    const missing = p.credentials === "missing" || (source && source.kind !== "key" && !source.installed);
    const status = missing ? "Not installed" : !p.enabled ? "Disabled" : planText(p);
    const label = providerName(p.providerId);
    return <span key={p.providerId} title={label + " · " + status} aria-label={label + " · " + status}>
      <Dot s={missing || p.credentials === "error" ? "caution" : p.enabled && p.credentials === "available" ? "go" : "unknown"} />
      <span className="hy-cut">{label}</span>{!compact && <span className="muted">{status}</span>}
    </span>;
  })}{ps.length > visible.length && <span title={ps.slice(visible.length).map(p => providerName(p.providerId) + " · " + planText(p)).join("\n")}>+{ps.length - visible.length}</span>}</span>;
}

// Join the renderer's live tails and the company's saved records by run id. A
// session can span many runs. Do not merge unrelated runs without a session id.
function collect(runs: RunRecord[], live: LiveRun[]) {
  const turns = new Map<string, Turn>();
  for (const saved of runs) {
    const { id, agentId, sessionId, taskId } = saved;
    turns.set(id, { id, agentId, sessionId, taskId, at: toMs(saved.startedAt ?? saved.requestedAt), saved });
  }
  for (const r of live) {
    const prev = turns.get(r.id);
    turns.set(r.id, { id: r.id, agentId: r.agentId, sessionId: r.sessionId ?? prev?.sessionId ?? null,
      at: r.startedAt ?? prev?.at ?? 0, taskId: r.taskId ?? prev?.taskId ?? null, saved: prev?.saved, live: r });
  }
  return Array.from(turns.values()).reverse().sort((a, b) => b.at - a.at);
}
const stateOf = (t: Turn, waiting: boolean) => waiting ? "Needs you" : active(t) ? "Running" : queued(t) ? "Queued" :
  t.saved?.stopped || t.saved?.status === "cancelled" ? "Stopped" : t.saved?.status === "lost" ? "Interrupted" : t.saved?.exitCode ? "Failed" : "Finished";
const titleOf = (t: Turn, task?: Task) => task?.title || t.saved?.prompt || t.saved?.summary || (t.saved?.kind === "round" ? "Regular check-in" : "Inbox");
const sessionFrom = (hash: string) => {
  if (!hash.startsWith("#/session/")) return "";
  const raw = hash.slice("#/session/".length);
  try { return decodeURIComponent(raw); } catch { return raw; }
};

type PickTurn = (id: string) => void;
type PickAgent = (id?: string) => void;
type Tab = "Open" | "Agents" | "History";
const matches = (a: Agent, q: string) => [a.name, a.title, a.id].join(" ").toLowerCase().includes(q);
const needsLabel = (n: number) => n + (n === 1 ? " needs you" : " need you");

function Filter({ placeholder, value, change }: { placeholder: string; value: string; change: (q: string) => void }) {
  return <label className="hy-filter"><Icon name="search" size={17} />
    <input type="search" aria-label={placeholder} value={value} placeholder={placeholder} onChange={e => change(e.target.value)} />
  </label>;
}

function TeamLead({ team, size }: { team: DepartmentRoom; size: number }) {
  const s = useSnapshot();
  const lead = team.leads[0];
  const count = team.leads.length;
  const role = lead?.level === "manager" ? "Manager" : "Executive";
  return <span className="hy-lead" title={team.leads.map(a => a.name + " · " + a.title).join("\n")}>
    {lead ? <Portrait name={lead.name} id={lead.id} size={size} /> : <Icon name="users" size={size * .7} />}
    <span>{lead ? <>
      <b className="hy-cut">{lead.name}{count > 1 && " +" + (count - 1)}</b>
      <small>{count > 1 ? count + " managers" : role}
        {team.leads.every(a => a.reportsTo === s.founderId) && (count > 1 ? " report to you" : " · Reports to you")}
      </small>
    </> : <b>{team.agents.length ? "No lead assigned" : "No current agents"}</b>}</span>
  </span>;
}

type DirectoryState = { search: string; filter: "All" | "Open" | "Needs you"; top: number };
function Directory({ teams, saved, enter }: {
  teams: DepartmentRoom[]; saved: DirectoryState;
  enter: (team: DepartmentRoom, state: DirectoryState, match?: Agent) => void;
}) {
  const [search, setSearch] = useState(saved.search);
  const [filter, setFilter] = useState(saved.filter);
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = filter === saved.filter && search === saved.search ? saved.top : 0;
  }, [saved, search, filter]);
  const q = search.trim().toLowerCase();
  const results = teams.flatMap(team => {
    if ((filter === "Open" && !team.open.length) || (filter === "Needs you" && !team.needsYou)) return [];
    const direct = [team.name, team.id, team.group].join(" ").toLowerCase().includes(q);
    const match = direct ? undefined : team.agents.find(a => matches(a, q));
    return direct || match ? [{ team, match }] : [];
  });
  return <section className="hy-directory" aria-label="Departments">
    <div className="hy-directory-head">
      <h2>Departments</h2>
      <div className="hy-tabs" aria-label="Filter departments">
        {(["All", "Open", "Needs you"] as const).map(f =>
          <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>{f}</button>)}
      </div>
      <Filter placeholder="Find a department or agent" value={search} change={setSearch} />
    </div>
    <div className="hy-grid" ref={list}>
      {results.map(({ team, match }) => (
        <button key={team.id} className="hy-department" data-department={team.id}
          onClick={() => enter(team, { search, filter, top: list.current?.scrollTop ?? 0 }, match)}>
          <span className="hy-dept-name"><span>{team.name}</span><Icon name="chevron" size={19} /></span>
          <TeamLead team={team} size={58} />
          <span className="hy-totals">
            {match && match !== team.leads[0] ? <span className="hy-cut">Open {match.name}</span> :
              <span>{team.agents.length} {team.agents.length === 1 ? "agent" : "agents"}</span>}
            <span className={team.open.length ? "hy-open" : ""}>{team.open.length} open</span>
            {team.needsYou > 0 && <span className="c-caution">{needsLabel(team.needsYou)}</span>}
          </span>
        </button>
      ))}
      {!results.length && <div className="hy-empty">{!teams.length ? "No departments yet" : q ? "No matching departments or agents" :
        filter === "Open" ? "No open sessions" : "No sessions need your attention"}</div>}
    </div>
  </section>;
}

function Rail({ team, hidden, tab, select, back, current, agentId, pickTurn, pickAgent, waiting }: {
  team: DepartmentRoom; hidden: boolean; tab: Tab; select: (tab: Tab) => void; back: () => void;
  current?: Turn; agentId: string; pickTurn: PickTurn; pickAgent: PickAgent; waiting: Set<string>;
}) {
  const s = useSnapshot();
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(48);
  useEffect(() => { setSearch(""); setLimit(48); }, [tab]);
  const index = useMemo(() => ({
    people: new Map(s.roster.agents.map(a => [a.id, a])),
    tasks: new Map(s.tasks.map(t => [t.id, t])),
  }), [s.roster, s.tasks]);
  const q = search.trim().toLowerCase();
  const agents = tab === "Agents";
  const people = q && agents ? team.agents.filter(a => matches(a, q)) : team.agents;
  const items = tab === "Open" ? team.open : team.history;
  const sessions = q && !agents ? items.filter(t =>
    [index.people.get(t.agentId)?.name, t.agentId, t.taskId, t.saved?.prompt, titleOf(t, index.tasks.get(t.taskId ?? ""))]
      .join(" ").toLowerCase().includes(q)) : items;
  const total = agents ? people.length : sessions.length;
  return <aside className="hy-rail" aria-label={team.name + " sessions"} hidden={hidden}>
    <button className="hy-back" onClick={back}><Icon name="back" size={17} />Departments</button>
    <div className="hy-team">
      <h2>{team.name}</h2>
      <TeamLead team={team} size={45} />
    </div>
    <button className="hy-new" disabled={!team.agents.length} onClick={() => { setSearch(""); pickAgent(); }}>
      <Icon name="plus" size={17} />New session
    </button>
    <div className="hy-tabs">{(["Open", "Agents", "History"] as const).map(name =>
      <button key={name} aria-pressed={tab === name} onClick={() => select(name)}>
        {name}{name === "Open" && <span className={team.needsYou ? "c-caution" : ""}>{team.open.length}</span>}
      </button>)}</div>
    <Filter value={search} placeholder={agents ? "Find an agent" : tab === "Open" ? "Find an open session" : "Search history"}
      change={v => { setSearch(v); setLimit(48); }} />
    <div className="hy-list" key={tab + q}>
      {agents ? people.slice(0, limit).map(a => {
        const open = team.open.find(t => t.agentId === a.id);
        const pending = open && active(open) && waiting.has(open.sessionId ?? "");
        return <button className="hy-item" data-agent={a.id} key={a.id} aria-current={!current && agentId === a.id}
          title={a.name + " · " + a.title} onClick={() => pickAgent(a.id)}>
          <Portrait name={a.name} id={a.id} size={39} />
          <span><b>{a.name}</b><small>{a.title}</small></span>
          {open && <Dot s={pending ? "caution" : queued(open) ? "hold" : "go"} title={stateOf(open, !!pending)} />}
        </button>;
      }) : sessions.slice(0, limit).map(t => {
        const a = index.people.get(t.agentId);
        const title = titleOf(t, index.tasks.get(t.taskId ?? ""));
        const pending = active(t) && waiting.has(t.sessionId ?? "");
        return <button className="hy-item" data-run={t.id} key={turnKey(t)} aria-current={!!current && turnKey(current) === turnKey(t)}
          onClick={() => pickTurn(t.id)} title={title + " · " + fmtAbs(t.at)}>
          <Portrait name={a?.name ?? t.agentId} id={t.agentId} size={39} />
          <span><b>{a?.name ?? t.agentId}</b><small>{title}</small></span>
          <time className={pending ? "c-caution" : active(t) ? "c-go" : ""}>{tab === "Open" ? stateOf(t, pending) : fmtAgo(t.at)}</time>
        </button>;
      })}
      {total === 0 && <div className="hy-empty">{q ? "No matches" : agents ? "No agents yet" :
        tab === "Open" ? "No open sessions" : "No past sessions"}</div>}
      {total > limit && <button className="hy-more" onClick={() => setLimit(n => n + 48)}>Show more<Icon name="down" size={14} /></button>}
    </div>
  </aside>;
}

type Part = { kind: "you" | "agent" | "tool" | "event" | "question" | "error"; body: string; output?: string };
function transcript(lines: string[]): Part[] {
  const parts: Part[] = [];
  for (const source of lines) {
    for (const line of source.split("\n")) {
      const prev = parts.at(-1);
      if (line.startsWith("You · ")) parts.push({ kind: "you", body: line.slice(6) });
      else if (line.startsWith("→ ")) parts.push({ kind: "tool", body: line.slice(2) });
      else if (line.startsWith("← ")) {
        const call = parts.findLast(p => p.kind === "tool" && p.output == null);
        if (call) call.output = line.slice(2);
        else parts.push({ kind: "tool", body: "Tool result", output: line.slice(2) });
      } else if (line.startsWith("? waiting on a person: ")) parts.push({ kind: "question", body: line.slice(line.indexOf(": ") + 2) });
      else if (/^(error: |stopping: )/.test(line)) parts.push({ kind: "error", body: line });
      else if (line.startsWith("Session · ")) parts.push({ kind: "event", body: line
        .replace(/ · workspace_write$/, " · Workspace write").replace(/ · read_only$/, " · Read only") });
      else if (line.startsWith("result: ")) parts.push({ kind: "event", body: line });
      else if (prev?.kind === "agent") prev.body += "\n" + line;
      else if (line.trim()) parts.push({ kind: "agent", body: line });
    }
  }
  return parts;
}

interface EditPreview { path: string; summary: string; before: string; after: string }
function parseEdit(output?: string): EditPreview | null {
  if (!output?.startsWith("result {") || output.length > 48_000) return null;
  try {
    const edit = JSON.parse(output.slice(7));
    return edit.type === "edit" && typeof edit.path === "string" && typeof edit.summary === "string" &&
      typeof edit.before === "string" && typeof edit.after === "string" &&
      edit.before.length <= 4096 && edit.after.length <= 4096 ? edit : null;
  } catch { return null; } // Preserve older or clipped output as a plain tool result.
}

// Align lines within the replacement snippet, preserving unchanged context.
// Bound the LCS matrix even for pathological input containing only newlines.
function changedLines(before: string, after: string) {
  const lines = (s: string) => s.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const a = lines(before), b = lines(after);
  const width = b.length + 1, cells = width * (a.length + 1);
  const lengths = cells <= 250_000 ? new Uint16Array(cells) : null;
  if (lengths) {
    for (let i = a.length - 1; i >= 0; i--) {
      for (let j = b.length - 1; j >= 0; j--) {
        const k = i * width + j;
        lengths[k] = a[i] === b[j] ? 1 + lengths[k + width + 1] : Math.max(lengths[k + width], lengths[k + 1]);
      }
    }
  }
  const rows: { sign: "+" | "-" | " "; text: string }[] = [];
  let i = 0, j = 0, plus = 0, minus = 0;
  while (i < a.length || j < b.length) {
    const k = i * width + j;
    if (a[i] === b[j]) { rows.push({ sign: " ", text: a[i++] }); j++; }
    else if (j === b.length || (i < a.length && (!lengths || lengths[k + width] >= lengths[k + 1]))) {
      rows.push({ sign: "-", text: a[i++] }); minus++;
    } else { rows.push({ sign: "+", text: b[j++] }); plus++; }
  }
  return { rows, plus, minus };
}

function EditDiff({ path, summary, before, after }: EditPreview) {
  const { rows, plus, minus } = useMemo(() => changedLines(before, after), [before, after]);
  const [expanded, setExpanded] = useState(rows.length <= 8 && before.length + after.length < 480);
  const [copy, setCopy] = useState("");
  useEffect(() => {
    if (!copy) return;
    const timer = window.setTimeout(() => setCopy(""), 1600);
    return () => window.clearTimeout(timer);
  }, [copy]);
  return <details className="hy-tool hy-diff" open={expanded} onToggle={e => setExpanded(e.currentTarget.open)}>
    <summary>
      <Icon name="code" size={17} />
      <span className="hy-file"><b title={path}>{path}</b><small title={summary}>{summary}</small></span>
      <span className="hy-plus" aria-label={plus + " lines added"}>+{plus}</span>
      <span className="hy-minus" aria-label={minus + " lines removed"}>−{minus}</span>
      <Icon name="down" size={15} />
    </summary>
    {expanded && <>
      <pre aria-label={"Changes in " + path}>{rows.map(({ sign, text }, i) =>
        <span className={sign === "+" ? "hy-plus" : sign === "-" ? "hy-minus" : ""} key={i}>
          <i>{sign}</i>{text.replace(/\r?\n$/, "")}
        </span>)}</pre>
      {!!after && !after.endsWith("\n[output clipped]") && <button className="hy-copy" onClick={async () => {
        try { await navigator.clipboard.writeText(after); setCopy("Copied"); }
        catch { setCopy("Copy failed"); }
      }}><Icon name={copy === "Copied" ? "check" : "copy"} size={14} />{copy || "Copy updated snippet"}</button>}
    </>}
  </details>;
}

const Entry = memo(function Entry({ kind, body, output }: Part) {
  const edit = kind === "tool" && parseEdit(output);
  if (edit) return <EditDiff {...edit} />;
  if (kind === "tool") return <details className="hy-tool">
    <summary><Icon name="harness" size={16} /><span>{body}</span><Icon name="down" size={15} /></summary>
    <pre>{output ?? "No output recorded yet."}</pre>
  </details>;
  if (kind === "you") return <div className="hy-note">{body}</div>;
  if (kind === "event") return <div className="hy-event">{body}</div>;
  if (kind === "error") return <div className="hy-alert">{body}</div>;
  if (kind === "question") return <div className="hy-event c-caution">{body}</div>;
  return <div className="hy-speech"><Markdown text={body} /></div>;
});

// Only scroll on new output while the reader is at the bottom. A long tool
// result or an older message can be inspected while the agent keeps working.
function Thread({ turn, waiting }: { turn: Turn; waiting: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState(true);
  const [saved, setSaved] = useState<RunLog | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [copied, setCopied] = useState("");
  const running = active(turn), inQueue = queued(turn);
  useEffect(() => {
    if (running || inQueue) return;
    let alive = true;
    setError("");
    void api.runLog(turn.id).then(log => { if (alive) setSaved(log); }, e => { if (alive) setError(describe(e)); });
    return () => { alive = false; };
  }, [turn.id, running, inQueue, attempt]);
  const lines = turn.live?.tail ?? saved?.lines;
  const parts = useMemo(() => transcript(lines ?? []), [lines]);
  const prompt = turn.saved?.prompt;
  const fallback = saved?.result?.text || turn.saved?.summary;
  useLayoutEffect(() => {
    if (ref.current && pinned) ref.current.scrollTop = ref.current.scrollHeight;
  }, [parts, pinned, fallback]);
  useEffect(() => {
    if (!copied) return;
    const id = window.setTimeout(() => setCopied(""), 2000);
    return () => window.clearTimeout(id);
  }, [copied]);
  return <div className="hy-thread">
    <div ref={ref} className="hy-stream" onScroll={({ currentTarget: el }) => setPinned(el.scrollHeight - el.clientHeight - el.scrollTop < 55)}>
      <div className="hy-content" role="log" aria-label="Run transcript">
        {!!saved?.truncated && <div className="hy-event">Showing the latest part of this run.</div>}
        {prompt && !parts.some(p => p.kind === "you" && p.body === prompt) && <Entry kind="you" body={prompt} />}
        {parts.map((p, i) => <Entry key={i} {...p} />)}
        {inQueue ? <div className="hy-event">{turn.live?.note || "Waiting for a free slot."}</div> :
          running ? !waiting && <div className="hy-thinking"><i /><i /><i />Working</div> :
          error ? <div className="hy-alert" role="alert">{error}<Button small onClick={() => setAttempt(n => n + 1)}>Retry</Button></div> :
          !saved ? <div className="hy-event">Opening session…</div> :
          !parts.some(p => p.kind === "agent") && (fallback ? <Entry kind="agent" body={fallback} /> :
            <div className="hy-event">{saved.missing ? "No transcript was saved for this run." : "No reply recorded."}</div>)}
        {turn.saved?.stopped && <div className="hy-event">{turn.saved.stopped}</div>}
        {!!lines?.length && <button className="hy-copy" onClick={async () => {
          try { await navigator.clipboard.writeText(lines.join("\n")); setCopied("Copied"); }
          catch { setCopied("Copy failed"); }
        }}><Icon name={copied === "Copied" ? "check" : "copy"} size={14} />{copied || "Copy transcript"}</button>}
      </div>
    </div>
    {!pinned && <button className="hy-jump" onClick={() => setPinned(true)}><Icon name="down" size={15} />Latest</button>}
  </div>;
}

type Question = NonNullable<Awaited<ReturnType<typeof api.harnessQuestion>>>;
function useQuestion(turn: Turn | undefined) {
  const session = turn && active(turn) ? turn.sessionId : null;
  const notice = useWaiting().find(n => n.sessionId === session);
  const [question, setQuestion] = useState<Question | null>(null);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let alive = true;
    setError("");
    setQuestion(null);
    if (session) void api.harnessQuestion(session).then(q => {
      if (alive) setQuestion(q);
    }, e => { if (alive) setError(describe(e)); });
    return () => { alive = false; };
  }, [session, notice, version]);
  return { question, error, refresh: () => setVersion(n => n + 1) };
}

function Cast({ agent, agents, pickAgent }: { agent: Agent; agents: Agent[]; pickAgent: PickAgent }) {
  const side = agents.filter(a => a.id !== agent.id).slice(0, 4);
  const roster = [side[2], side[0], agent, side[1], side[3]];
  return <div className="hy-cast">{roster.map((a, i) => a &&
    <button className={"hy-player hy-p" + i} key={a.id} data-agent={a.id} onClick={() => pickAgent(a.id)}
      title={a.name + " · " + a.title} aria-pressed={agent.id === a.id} aria-label={"Work with " + a.name}>
      <Portrait name={a.name} id={a.id} size={[52, 68, 94, 68, 52][i]} p="idle" />
    </button>)}</div>;
}

function Head({ turn, agent, task, history, pickTurn, waiting, stop, busy }: {
  turn: Turn; agent?: Agent; task?: Task; history: Turn[]; pickTurn: PickTurn; waiting: boolean; stop: () => void; busy: boolean;
}) {
  const name = agent?.name ?? turn.agentId;
  const status = stateOf(turn, waiting);
  const tokens = turn.live?.tokens ?? turn.saved?.tokens;
  const model = turn.saved?.model ?? providerName(turn.saved?.provider);
  return <div className="hy-head">
    <Portrait name={name} id={turn.agentId} size={40} />
    <div className="hy-who">
      <button disabled={!agent} onClick={() => navigate({ name: "agent", id: turn.agentId })}>{name}</button>
      {task ? <button onClick={() => openTask(task.id)}>{task.title}</button> : <small>{agent?.title || "Inbox"}</small>}
    </div>
    <div className="hy-details">
      {history.length > 1 ? <select aria-label="Session history" value={turn.id} onChange={e => pickTurn(e.target.value)}>
        {history.map((t, i) => <option value={t.id} key={t.id}>Run {history.length - i} · {fmtAbs(t.at)}</option>)}
      </select> : <time>{fmtAbs(turn.at)}</time>}
      <small>{[model, tokens != null ? tokens.toLocaleString() + " tokens" : null].filter(Boolean).join(" · ")}</small>
    </div>
    <span className="hy-state"><Dot s={waiting ? "caution" : active(turn) ? "go" : status === "Failed" ? "nogo" : "unknown"} />{status}</span>
    {turn.live && <button className="hy-stop" onClick={stop} disabled={busy}><Icon name="stop" size={15} />{queued(turn) ? "Cancel" : "Stop"}</button>}
  </div>;
}

function nextProvider(s: Snapshot, agent: Agent, task: Task | undefined, write: boolean) {
  if (s.settings.runtime !== "harness") return "Claude Code CLI";
  const dept = s.roster.departments.find(d => d.id === agent.department);
  const coding = task?.repos?.length || (dept?.code !== false && (task || write));
  return coding ? s.settings.codingProvider ?? "claude" :
    s.settings.providerAgent[agent.id] ?? s.settings.providerDept[agent.department] ?? s.settings.provider;
}

interface Draft { text: string; taskId: string; write: boolean; reply?: { id: string; text: string } }
function Workspace({ agent, team, turn, history, pickTurn, pickAgent, drafts, embedded }: {
  agent?: Agent; turn?: Turn; history: Turn[]; pickTurn: PickTurn; pickAgent: PickAgent;
  team?: DepartmentRoom; drafts: Map<string, Draft>; embedded: boolean;
}) {
  const s = useSnapshot();
  const st = useHarness();
  const live = useLiveRuns();
  const models = useModels();
  const pending = useQuestion(turn);
  const { question } = pending;
  const input = useRef<HTMLTextAreaElement>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const key = turn ? "run:" + turn.id : "draft:" + agent?.id;
  const [draft, setDraft] = useState<Draft>(() => drafts.get(key) ?? {
    text: "", taskId: turn?.taskId ?? "", write: turn?.saved?.permissionMode === "workspace_write",
  });
  const update = (fields: Partial<Draft>) => {
    const value = { ...draft, ...fields };
    drafts.set(key, value);
    setDraft(value);
    setSent(false);
    setError("");
  };
  const tasks = useMemo(() => {
    if (!agent) return [];
    const { tasks, queue } = inbox(s, agent.id);
    return [...tasks, ...queue];
  }, [s, agent]);
  const task = s.tasks.find(t => t.id === draft.taskId);
  const running = turn && active(turn);
  const inQueue = turn && queued(turn);
  const other = live.find(r => r.agentId === agent?.id && r.state === "running" && r.id !== turn?.id);
  const paused = s.settings.autonomyPaused;
  const harness = s.settings.runtime === "harness";
  const blocked = !isElectron ? "Open the desktop app to start a session." :
    paused ? "Press Resume in the top bar to start work." :
    harness && st?.state !== "ready" ? "Waiting for the engine." :
    !running && !inQueue && draft.taskId && !tasks.some(t => t.id === draft.taskId) ? "This task is no longer in this agent’s inbox." : "";
  const first = agent?.name.split(" ")[0];
  const label = question ? "Answer" : running ? "Send guidance" : inQueue ? "Start now" : "Send";
  const canSteer = (turn?.live?.runtime ?? turn?.saved?.runtime ?? s.settings.runtime) === "harness";
  const showEditor = !!agent && !inQueue && !question?.options?.length && (!running || canSteer);
  const reply = draft.reply && draft.reply.id === question?.id ? draft.reply.text : "";
  const text = (question ? reply : draft.text).trim();
  const canSend = !busy && !blocked && !other && !!agent && (!!text || inQueue || (!turn && !!draft.taskId));
  const perform = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setError("");
    try { await fn(); }
    catch (e) { setError(describe(e)); }
    finally { setBusy(false); }
  };
  const stop = () => perform(async () => {
    if (turn && !await stopRun(turn.id)) throw new Error("This run is no longer active.");
    await reload();
  });
  const submit = (option?: string) => {
    if (!agent || busy || blocked || other || (!option && !canSend)) return;
    return perform(async () => {
      if (question && turn?.sessionId) {
        if (!await api.harnessAnswer(turn.sessionId, question.id, option ?? text)) {
          pending.refresh();
          throw new Error("This answer was not accepted. Check the question and try again.");
        }
        pending.refresh();
        update({ reply: undefined });
      } else if (running && turn) {
        if (!await api.harnessSteer(turn.id, text)) throw new Error("Guidance could not be queued. Check that the run is still active.");
        update({ text: "" }); setSent(true);
      } else {
        const result = await startRun(agent.id, {
          ...(draft.taskId ? { taskId: draft.taskId } : {}),
          ...(inQueue && turn ? { runId: turn.id } : {
            ...(text ? { prompt: text } : {}),
            ...(turn?.sessionId && harness && turn.saved?.runtime !== "claude-cli" ? { sessionId: turn.sessionId } : {}),
            ...(harness ? { access: draft.write ? "workspace_write" as const : "read_only" as const } : {}),
          }),
        });
        drafts.delete(key);
        if (mounted.current) pickTurn(result.id);
        void reload();
      }
    });
  };
  const provider = agent && nextProvider(s, agent, task, draft.write);
  const model = providerName(provider);
  const external = models?.sources.find(source => source.id === provider)?.kind === "agent";
  const older = turn && history[0]?.id !== turn.id;
  return <section className={"hy-work" + (turn ? "" : " hy-start")} aria-label="Conversation">
    {turn && <Head turn={turn} agent={agent} task={task} history={history} pickTurn={pickTurn} waiting={!!question} busy={busy} stop={stop} />}
    {turn && <Thread turn={turn} waiting={!!question} />}
    <div className="hy-compose-area">
      {!turn && (agent ? <div className="hy-intro">
        <Cast agent={agent} agents={team?.agents ?? []} pickAgent={pickAgent} />
        <h2>Work with <em>{first}</em></h2>
        <button className="hy-profile" onClick={() => navigate({ name: "agent", id: agent.id })}>{agent.title}<Icon name="chevron" size={13} /></button>
      </div> : <div className="hy-intro">
        <h2>{team?.name}</h2>
        <p className="muted">{team?.history.length ? "Select a past session to read its transcript." : "No agents in this department yet."}</p>
      </div>)}
      {error && <div role="alert" className="hy-alert">{error}</div>}
      {pending.error && <div role="alert" className="hy-alert">{pending.error}<Button small onClick={pending.refresh}>Retry</Button></div>}
      {question && <div className="hy-question">
        <strong>{question.title}</strong>
        {!!question.options?.length && <div>{question.options.map(o =>
          <button key={o.id} disabled={!!blocked || busy} onClick={() => void submit(o.id)}>{o.label}</button>)}</div>}
      </div>}
      {older ? <button className="hy-more" onClick={() => pickTurn(history[0].id)}>Go to latest run<Icon name="forward" size={15} /></button> :
        other && embedded ? <div className="hy-hint">{first} is working in another session.</div> :
        other ? <button className="hy-more" onClick={() => pickTurn(other.id)}>{first} is working · Open live session<Icon name="forward" size={15} /></button> :
        inQueue ? <Button icon="play" disabled={!canSend} tier="primary" onClick={() => void submit()}>Start now</Button> :
        showEditor && <div className="hy-composer">
          <textarea aria-label={label} ref={input} rows={turn ? 1 : 2} value={question ? reply : draft.text} disabled={busy} maxLength={running ? 8000 : undefined}
            placeholder={question ? "Write an answer…" : running ? "Guide the next step…" : turn ? "Follow up with " + first + "…" : "What should we work on?"}
            onChange={e => update(question ? { reply: { id: question.id, text: e.target.value } } : { text: e.target.value })}
            onKeyDown={e => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); }
            }} />
          <div className="hy-tools">
            {!turn && <label><Icon name="review" size={15} />
              <select aria-label="Task" value={draft.taskId} disabled={busy} onChange={e => update({ taskId: e.target.value })}>
                <option value="">No task</option>
                {tasks.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}
              </select><Icon name="down" size={12} />
            </label>}
            {!running && harness && <label><Icon name={draft.write ? "folder" : "eye"} size={15} />
              <select aria-label="Access" value={draft.write ? "write" : "read"} disabled={busy} onChange={e => update({ write: e.target.value === "write" })}>
                <option value="read">{external ? "Request read only" : "Read only"}</option><option value="write">Workspace write</option>
              </select><Icon name="down" size={12} />
            </label>}
            {!running && <button className="hy-model" title={"Manage models · " + model} onClick={() => navigate({ name: "models" })}>
              <Icon name="chip" size={15} /><span>{model}</span></button>}
            {running && <small>{question ? "Waiting for your answer" : sent ? "Guidance queued" : "Delivered on the next turn"}</small>}
            <button className="hy-send" disabled={!canSend} aria-label={label} title={blocked || label + " · Enter"} onClick={() => void submit()}>
              <Icon name="forward" size={20} />
            </button>
          </div>
        </div>}
      {!turn && agent && <div className="hy-prompts">{[
        ["inbox", "Review my inbox", "Review your inbox and recommend what we should work on first."],
        ["review", "Plan next steps", "Outline the next steps and tell me what needs a decision."],
        ["alert", "Find blockers", "Check for blockers and explain how we could resolve them."],
      ].map(([icon, title, text]) => <button key={title} disabled={busy} onClick={() => {
        update({ text: draft.text ? draft.text + "\n" + text : text }); input.current?.focus();
      }}><Icon name={icon} size={15} />{title}</button>)}</div>}
      {agent && !older && !other && blocked && <div className="hy-hint">{blocked}</div>}
      {external && !running && showEditor && <div className="hy-hint">This external agent enforces its own file permissions. Switchyard cannot sandbox it.</div>}
      {turn && !agent && !embedded && <div className="hy-hint">This agent is no longer on the team.</div>}
    </div>
  </section>;
}

export function HarnessFrame({ hash, height, className = "" }: { hash: string; height?: number; className?: string }) {
  const s = useSnapshot();
  const live = useLiveRuns();
  const notices = useWaiting();
  const linked = sessionFrom(hash);
  const turns = useMemo(() => collect(s.runs, live), [s.runs, live]);
  const [id, setId] = useState<string | null>(null);
  const [draftAgent, setDraftAgent] = useState("");
  const [drafts] = useState(() => new Map<string, Draft>());
  const [hidden, setHidden] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("Open");
  const [directory, setDirectory] = useState<DirectoryState>({ search: "", filter: "All", top: 0 });
  const waiting = new Set(notices.map(n => n.sessionId));
  const teams = linked ? [] : departmentRooms(s.roster, s.tasks, turns, waiting);
  const team = teams.find(t => t.id === selected);
  const linkedTurns = linked ? turns.filter(t => t.sessionId === linked) : turns;
  const chosen = id == null && linked ? linkedTurns[0] : linkedTurns.find(t => t.id === id);
  const current = chosen && (linked || team?.open.some(t => turnKey(t) === turnKey(chosen)) ||
    team?.history.some(t => turnKey(t) === turnKey(chosen))) ? chosen : undefined;
  const history = current ? linkedTurns.filter(t => turnKey(t) === turnKey(current)) : [];
  const agent = current ? s.roster.agents.find(a => a.id === current.agentId) :
    team?.agents.find(a => a.id === draftAgent) ?? team?.agents[0];
  useEffect(() => { setId(null); }, [hash]);
  useLayoutEffect(() => {
    if (linked || !frame.current) return;
    const observer = new ResizeObserver(entries => {
      const compact = entries[0].contentRect.width < 815;
      setNarrow(compact);
    });
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, [linked]);
  useLayoutEffect(() => setHidden(narrow), [narrow]);
  useEffect(() => {
    if (!narrow || hidden || !team) return;
    const dismiss = (event: KeyboardEvent) => { if (event.key === "Escape") setHidden(true); };
    window.addEventListener("keydown", dismiss);
    return () => window.removeEventListener("keydown", dismiss);
  }, [narrow, hidden, team?.id]);
  // Select only on an explicit action. Live updates must never switch teams,
  // replace a draft or pull a reader away from a just-finished conversation.
  const enter = (next: DepartmentRoom, state: DirectoryState, match?: Agent) => {
    setDirectory(state);
    setSelected(next.id);
    setHidden(false);
    setDraftAgent(match?.id ?? next.agents[0]?.id ?? "");
    setTab(match ? "Agents" : next.open.length ? "Open" : next.agents.length ? "Agents" : "History");
    setId(match ? "" : next.open[0]?.id ?? "");
  };
  const pickTurn = (id: string) => {
    setId(id);
    const turn = turns.find(t => t.id === id);
    if (!turn || active(turn) || queued(turn)) setTab("Open");
    if (narrow) setHidden(true);
  };
  const pickAgent = (id?: string) => {
    setDraftAgent(id || agent?.id || "");
    setId("");
    setTab("Agents");
    if (narrow) setHidden(true);
  };
  return <div ref={frame} className={"harness-frame hy-frame " + className + (linked ? " hy-linked" : "")} style={height ? { height } : undefined}>
    {!linked && !team ? <Directory teams={teams} saved={directory} enter={enter} /> : <>
      {team && <>
        <button className="hy-toggle" aria-label={hidden ? "Show sessions" : "Hide sessions"} title={hidden ? "Show sessions" : "Hide sessions"}
          aria-expanded={!hidden} onClick={() => setHidden(v => !v)}><Icon name="sidebar" size={17} /></button>
        {narrow && !hidden && <button aria-label="Close session browser" className="hy-backdrop" onClick={() => setHidden(true)} />}
        <Rail team={team} hidden={hidden} tab={tab} select={setTab} back={() => setSelected(null)}
          current={current} agentId={agent?.id || ""} waiting={waiting} pickAgent={pickAgent} pickTurn={pickTurn} />
      </>}
      {linked && !current ? <div className="hy-empty">This session is unavailable.</div> :
        <Workspace key={current?.id ?? "draft:" + agent?.id} turn={current} history={history} agent={agent} team={team}
          pickTurn={pickTurn} pickAgent={pickAgent} drafts={drafts} embedded={!!linked} />}
    </>}
  </div>;
}
