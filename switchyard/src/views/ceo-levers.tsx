// The founder's levers (ceo/CEO.md): directives, access grants and the run settings. Only the founder may write any of these; core
// enforces it and its refusals show inline.
import { useState, type ReactNode } from "react";
import { Button, Empty, Field, Markdown, Select, TextArea, Time } from "../components";
import { deptAgents, nameOf } from "../lib/select";
import { append, stopAll, useSnapshot } from "../lib/store";
import { authorityOf, capNow } from "../lib/work";
import { useProviderOptions } from "../lib/models";
import type { HardLine } from "../lib/types";
import { DeptLink, ErrLine, SevPill, Who, plural, useAct } from "./ceo-kit";
import { SignIns } from "./harness-kit";

export function DirectiveForm() {
  const s = useSnapshot(); const [text, setText] = useState(""); const [depts, setDepts] = useState<string[]>([]); const { err, act } = useAct();
  const issue = () => act(async () => { await append("directive.issued", { text: text.trim(), departments: depts }); setText(""); setDepts([]); });
  const toggle = (id: string) => setDepts((xs) => (xs.includes(id) ? xs.filter((x) => x !== id) : [...xs, id]));
  return <div className="col gap-m">
    <Field label="Directive" hint="Shown in Town Hall and in every target department's workspace."><TextArea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="Direction for the departments, in plain words" /></Field>
    <div className="col gap-s">
      <span className="label">To {depts.length ? plural(depts.length, "department") : "all departments"} <span style={{ textTransform: "none", letterSpacing: 0 }}>(none ticked = all)</span></span>
      <div className="vb-depts">{s.roster.departments.map((d) => <label key={d.id} className="vb-check" title={d.name}><input type="checkbox" checked={depts.includes(d.id)} onChange={() => toggle(d.id)} />{d.name}</label>)}</div>
    </div>
    <div className="row"><Button tier="primary" disabled={!text.trim()} onClick={issue}>Issue directive</Button>{depts.length > 0 && <Button small onClick={() => setDepts([])}>Clear: all departments</Button>}</div>
    <ErrLine err={err} />
  </div>;
}

/** Directives, newest first. */
export function DirectiveList({ limit }: { limit?: number }) {
  const s = useSnapshot(); const all = [...s.directives].reverse(); const xs = limit ? all.slice(0, limit) : all;
  if (!xs.length) return <Empty>No directives issued yet.</Empty>;
  return <div className="col gap-s">
    {xs.map((x, i) => <div key={x.id} className="col gap-s" style={{ paddingTop: i ? 10 : 0, borderTop: i ? "1px solid var(--hair)" : 0 }}>
      <div className="row nowrap small muted"><span className="mono" style={{ fontSize: 10.5 }}>{x.id}</span><span className="ellipsis">to {x.departments.length ? x.departments.map((d, j) => <span key={d}>{j > 0 && ", "}<DeptLink id={d} /></span>) : "all departments"}</span><span className="right"><Time ts={x.ts} abs /></span></div>
      <Markdown text={x.text} />
    </div>)}
    {limit && all.length > limit && <span className="muted small">{all.length - limit} older in Town Hall</span>}
  </div>;
}

export function AccessPanel() {
  const s = useSnapshot(); const [agent, setAgent] = useState(""); const [scope, setScope] = useState(""); const [note, setNote] = useState(""); const { err, act } = useAct();
  const grants = Object.entries(s.access).flatMap(([agentId, gs]) => gs.map((g) => ({ agentId, ...g }))).sort((a, b) => b.ts.localeCompare(a.ts));
  const requests = s.blockers.filter((b) => b.status === "open" && b.kind === "access");
  const grant = () => act(async () => { await append("access.granted", { agentId: agent, scope: scope.trim(), note: note.trim() }); setScope(""); setNote(""); });
  const revoke = (agentId: string, sc: string) => act(() => append("access.revoked", { agentId, scope: sc, note: "revoked by the founder" }));
  return <div className="col gap-m">
    <div className="grid g3">
      <Field label="Agent"><select value={agent} onChange={(e) => setAgent(e.target.value)}>
        <option value="">Choose an agent…</option>
        {s.roster.departments.map((d) => <optgroup key={d.id} label={d.name}>{deptAgents(s, d.id).map((a) => <option key={a.id} value={a.id}>{a.name} — {a.title}</option>)}</optgroup>)}
      </select></Field>
      <Field label="Scope" hint="write:<repo or absolute path> or bash:<command pattern>"><input value={scope} onChange={(e) => setScope(e.target.value)} placeholder="write:docs" /></Field>
      <Field label="Why" hint="Recorded with the grant."><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="wording-only fix, blocker B-…" /></Field>
    </div>
    <div className="row"><Button tier="write" disabled={!agent || !scope.trim()} onClick={grant}>Grant scope</Button><span className="muted tiny">Default access is read-only on company code. Grants are recorded and revocable.</span></div>
    <ErrLine err={err} />
    {requests.length > 0 && <div className="col gap-s">
      <span className="label">Open access requests ({requests.length})</span>
      {requests.map((b) => <div key={b.id} className="vb-line click" onClick={() => b.raisedBy !== "system" && setAgent(b.raisedBy)} title="click to choose this agent">
        <SevPill sev={b.severity} /><span className="t">{b.summary} — needs {b.needs}</span><span className="m"><Who id={b.raisedBy} /> · with {nameOf(s, b.routedTo)}</span>
      </div>)}
    </div>}
    <div className="col gap-s">
      <span className="label">Current grants ({grants.length})</span>
      {grants.length ? <table className="dense vb-t"><thead><tr><th>Agent</th><th>Scope</th><th>Why</th><th className="fit">Granted</th><th className="fit" /></tr></thead><tbody>
        {grants.map((g) => <tr key={`${g.agentId}:${g.scope}`}>
          <td className="fit"><Who id={g.agentId} /></td><td className="fit mono">{g.scope}</td><td className="x" title={g.note}>{g.note || "—"}</td>
          <td className="fit"><Time ts={g.ts} /></td><td className="fit"><Button small tier="danger" onClick={() => revoke(g.agentId, g.scope)}>Revoke</Button></td>
        </tr>)}
      </tbody></table> : <Empty>No grants: every agent is read-only on company code.</Empty>}
    </div>
  </div>;
}

export function SettingsPanel() {
  const s = useSnapshot(); const st = s.settings; const { err, act } = useAct();
  const numStr = (n: number | null) => (n == null ? "" : String(n));
  const [runs, setRuns] = useState(String(st.maxConcurrentRuns)); const [mem, setMem] = useState(String(st.memFloorMb ?? 0)); const [budget, setBudget] = useState(numStr(st.runBudgetUsd)); const [model, setModel] = useState(st.defaultModel ?? "");
  const [claudeModel, setClaudeModel] = useState(st.defaultModelClaude ?? ""); const [codexModel, setCodexModel] = useState(st.defaultModelCodex ?? "");
  const [tokens, setTokens] = useState(numStr(st.runTokenCap)); const [minutes, setMinutes] = useState(numStr(st.runMinutes));
  const [floor, setFloor] = useState(String(st.diskFloorGb ?? 50));
  const PROV = useProviderOptions();
  const save = (key: string, value: unknown) => act(() => append("settings.updated", { key, value }));
  const row = (label: string, now: string, input: ReactNode, onSave: () => Promise<void>, same: boolean) =>
    <div className="row nowrap" style={{ gap: 12 }}><span className="small" style={{ width: 170, color: "var(--fg-1)" }}>{label}</span>{input}<Button small tier="write" disabled={same} onClick={onSave}>Save</Button><span className="muted tiny">now {now}</span></div>;
  // A cap: empty input = off (null); a number enforces it. Off by default for the internal org.
  const cap = (label: string, cur: number | null, value: string, setValue: (v: string) => void, unit: (n: number) => string, parse: (v: string) => number) => {
    const next = value.trim() === "" ? null : parse(value);
    return row(label, capNow(cur, unit), <input type="number" min={0} style={{ width: 130 }} value={value} onChange={(e) => setValue(e.target.value)} placeholder="empty = off" />, () => save(label.includes("Budget") ? "runBudgetUsd" : label.includes("Tokens") ? "runTokenCap" : "runMinutes", next == null || next > 0 ? next : null), next === cur);
  };
  return <div className="col gap-m">
    <div className="col gap-s">
      {row("Concurrent runs (max)", String(st.maxConcurrentRuns), <input type="number" min={1} step={1} style={{ width: 120 }} value={runs} onChange={(e) => setRuns(e.target.value)} />, () => save("maxConcurrentRuns", Number(runs)), Number(runs) === st.maxConcurrentRuns)}
      <div className="row nowrap" style={{ gap: 12 }}><span className="small" style={{ width: 170, color: "var(--fg-1)" }}>Runs per department queue</span>
        <Select value={String(st.maxRunsPerDepartment)} onChange={(v) => { if (Number(v) !== st.maxRunsPerDepartment) void save("maxRunsPerDepartment", Number(v)).catch(() => {}); }} options={[1, 2, 3, 4, 6, 8].map((n) => ({ value: String(n), label: n === 1 ? "1 (one task at a time)" : `${n} at once` }))} />
        <span className="muted tiny">Start fixing works a department's queue this many runs at once, within the concurrent runs above.</span></div>
      <div className="row nowrap" style={{ gap: 12 }}><span className="small" style={{ width: 170, color: "var(--fg-1)" }}>Resume puts everyone to work</span>
        <Select value={st.allHands ? "on" : "off"} onChange={(v) => { if ((v === "on") !== Boolean(st.allHands)) void save("allHands", v === "on").catch(() => {}); }} options={[{ value: "on", label: "On: every department starts" }, { value: "off", label: "Off: only what you start" }]} />
        <span className="muted tiny">On: when STOP is off, every department with ready, owned tasks works its queue at once (review loop included); tasks join as their dependencies finish.</span></div>
      {row("Memory kept free (MB)", st.memFloorMb ? `${st.memFloorMb} MB` : "off", <input type="number" min={0} step={100} style={{ width: 120 }} value={mem} onChange={(e) => setMem(e.target.value)} />, () => save("memFloorMb", Number(mem) || 0), (Number(mem) || 0) === (st.memFloorMb ?? 0))}
      <span className="muted tiny" style={{ marginTop: 4 }}>Per-run limits are off for the internal org — leave them empty. Set one only if you want a ceiling on a run.</span>
      {cap("Budget per run (USD)", st.runBudgetUsd, budget, setBudget, (n) => `$${n}`, Number)}
      {cap("Tokens per run (max)", st.runTokenCap, tokens, setTokens, (n) => n.toLocaleString("en-US"), Number)}
      {cap("Minutes per run (max)", st.runMinutes, minutes, setMinutes, (n) => `${n} min`, Number)}
      {row("SSD floor for code runs (GB)", st.diskFloorGb ? `${st.diskFloorGb} GB` : "off", <input type="number" min={0} step={1} style={{ width: 120 }} value={floor} onChange={(e) => setFloor(e.target.value)} />, () => save("diskFloorGb", Number(floor) || 0), (Number(floor) || 0) === st.diskFloorGb)}
      {row("Claude model (Harness)", st.defaultModelClaude ?? "balanced: newest Sonnet", <input style={{ width: 220 }} value={claudeModel} onChange={(e) => setClaudeModel(e.target.value)} placeholder="empty = newest Sonnet, e.g. haiku" />, () => save("defaultModelClaude", claudeModel.trim() || null), (claudeModel.trim() || null) === st.defaultModelClaude)}
      {row("Codex model (Harness)", st.defaultModelCodex ?? "balanced: newest Sol", <input style={{ width: 220 }} value={codexModel} onChange={(e) => setCodexModel(e.target.value)} placeholder="empty = newest Sol, e.g. codex-cli/gpt-6-luna" />, () => save("defaultModelCodex", codexModel.trim() || null), (codexModel.trim() || null) === st.defaultModelCodex)}
      {row("Model (claude CLI)", st.defaultModel ?? "Claude Code default", <input style={{ width: 220 }} value={model} onChange={(e) => setModel(e.target.value)} placeholder="empty = Claude Code default" />, () => save("defaultModel", model.trim() || null), (model.trim() || null) === st.defaultModel)}
      <div className="row nowrap" style={{ gap: 12 }}><span className="small" style={{ width: 170, color: "var(--fg-1)" }}>Pause at plan limit</span>
        <Select value={st.planPause ? "on" : "off"} onChange={(v) => { const on = v === "on"; if (on !== st.planPause) void save("planPause", on).catch(() => {}); }} options={[{ value: "off", label: "off (don't pause on the window)" }, { value: "on", label: "on (pause at 80%)" }]} />
        <span className="muted tiny">Off by default: runs keep going regardless of the 5-hour plan window. Turn on to hold the queue at 80% of the window.</span></div>
      <div className="row nowrap" style={{ gap: 12 }}><span className="small" style={{ width: 170, color: "var(--fg-1)" }}>Runtime</span>
        <Select value={st.runtime} onChange={(v) => { if (v !== st.runtime) void save("runtime", v).catch(() => {}); }} options={[{ value: "harness", label: "Harness (Claude Code and Codex sessions)" }, { value: "claude-cli", label: "claude CLI (fallback)" }]} />
        <span className="muted tiny">Harness caps are off by default; set one above and it is checked on every usage event. An agent's own model (roster) wins over the subscription's; a model the engine does not list is refused, never swapped.</span></div>
      {st.runtime === "harness" && <div className="row nowrap" style={{ gap: 12 }}><span className="small" style={{ width: 170, color: "var(--fg-1)" }}>Plan windows</span><SignIns /></div>}
      <div className="row nowrap" style={{ gap: 12 }}><span className="small" style={{ width: 170, color: "var(--fg-1)" }}>Default subscription</span>
        <Select value={st.provider} onChange={(v) => { if (v !== st.provider) void save("provider", v).catch(() => {}); }} options={PROV} />
        <span className="muted tiny">The Mac's own sign-in. A department or an agent (its profile) can use the other.</span></div>
    </div>
    <ErrLine err={err} />
    <div className="col gap-s">
      <span className="label">Autonomy per department</span>
      <span className="muted tiny">Manual: queued run requests wait for you to start them. Auto: the Switchyard starts them as run slots free up.</span>
      <div className="grid g3" style={{ gap: "4px 24px" }}>{s.roster.departments.map((d) => { const v = st.autonomy[d.id] ?? "manual"; return <div key={d.id} className="row nowrap" style={{ justifyContent: "space-between" }}>
        <span className="small ellipsis" style={{ color: v === "auto" ? "var(--fg)" : "var(--fg-1)" }}>{d.name}</span>
        <Select value={v} onChange={(x) => { if (x !== v) void save(`autonomy.${d.id}`, x).catch(() => {}); }} options={["manual", "auto"]} />
      </div>; })}</div>
    </div>
    {st.runtime === "harness" && <div className="col gap-s">
      <span className="label">Subscription per department</span>
      <span className="muted tiny">Which sign-in the department's harness runs use; an agent's profile can override it.</span>
      <div className="grid g3" style={{ gap: "4px 24px" }}>{s.roster.departments.map((d) => { const v = st.providerDept[d.id] ?? ""; return <div key={d.id} className="row nowrap" style={{ justifyContent: "space-between" }}>
        <span className="small ellipsis" style={{ color: v ? "var(--fg)" : "var(--fg-1)" }}>{d.name}</span>
        <Select value={v} onChange={(x) => { if (x !== v) void save(`providerDept.${d.id}`, x || null).catch(() => {}); }} options={[{ value: "", label: "default" }, ...PROV]} />
      </div>; })}</div>
    </div>}
  </div>;
}

// ---------------------------------------------------------------- autonomy (authority, hard lines, the master STOP)
/** The master STOP's control where a view needs it (Founder's Office, Review Room): the same switch as the top bar's STOP. Stop
 * all sessions stops every session in every department at once (no confirmation); Resume lets work start again. */
export function KillSwitch({ small, from }: { small?: boolean; from: "the Founder's Office" | "the Review Room" }) {
  const s = useSnapshot(); const { err, act } = useAct(); const paused = s.settings.autonomyPaused;
  return <span className="row nowrap" style={{ gap: 8 }}>
    {paused
      ? <Button small={small} tier="write" icon="play" onClick={() => act(() => append("autonomy.resumed", { note: `resumed from ${from}` }))} title="let sessions, queues and the automatic steps start again">Resume</Button>
      : <button className={`stop-all${small ? " small" : ""}`} onClick={() => void act(() => stopAll(from).then(() => undefined))} title="stop every session in every department now: live runs stop, queues hold, nothing starts or settles until you press Resume">Stop all sessions</button>}
    <ErrLine err={err} />
  </span>;
}

/** Authority per department, the hard-line switches and the master STOP (Founder's Office → Runs & autonomy). */
export function AutonomyPanel() {
  const s = useSnapshot(); const st = s.settings; const { err, act } = useAct();
  const save = (key: string, value: unknown) => act(() => append("settings.updated", { key, value }));
  const HARD: { key: HardLine; label: string; help: string }[] = [
    { key: "funds", label: "Funds & keys", help: "Moving money or tokens, the treasury, or any key that controls funds or deployments." },
    { key: "destructive", label: "Destructive", help: "Deleting data or backups, wiping environments, force-pushes, history rewrites." },
    { key: "secrets", label: "Secrets", help: "Printing, copying, exporting or rotating secrets or credentials (using a configured login to work is fine)." },
    { key: "humanAccess", label: "Human access", help: "Changing which humans can access anything." },
    { key: "outbound", label: "Outbound", help: "Sending, posting, publishing, applying or signing up anywhere outside the company on its behalf: DMs, emails, X/Discord/Telegram posts, applications, forms." },
  ];
  return <div className="col gap-m">
    <div className="col gap-s">
      <span className="label">Stop all sessions</span>
      <span className="muted tiny">The same switch as STOP in the top bar. When stopped, every live session in every department stops (autonomous or supervised), the queues hold, and nothing starts or settles on its own — not Start work, Start fixing, reviews, reworks, decisions, unblocks or resumes — until you press Resume.</span>
      <KillSwitch from="the Founder's Office" />
    </div>
    <div className="col gap-s">
      <span className="label">Authority</span>
      <span className="muted tiny">Autonomous: the department decides and acts to the final deliverable without waiting for you — its executive settles decisions and blockers, access/resource blockers clear themselves, and runs get the full-access profile. Supervised: decisions and blockers come to you.</span>
      <div className="row nowrap" style={{ gap: 12 }}><span className="small" style={{ width: 170, color: "var(--fg)" }}>Company default</span>
        <Select value={st.authority.default ?? "autonomous"} onChange={(v) => { if (v !== st.authority.default) void save("authority.default", v).catch(() => {}); }} options={[{ value: "autonomous", label: "autonomous" }, { value: "supervised", label: "supervised" }]} />
        <span className="muted tiny">Applies to every department unless overridden below. A department you lead yourself stays supervised until you set it to autonomous.</span></div>
      <div className="grid g3" style={{ gap: "4px 24px" }}>{s.roster.departments.map((d) => { const eff = authorityOf(st, d.id); const set = st.authority[d.id] ?? ""; return <div key={d.id} className="row nowrap" style={{ justifyContent: "space-between" }}>
        <span className="small ellipsis" style={{ color: eff === "autonomous" ? "var(--fg)" : "var(--fg-1)" }}>{d.name}</span>
        <Select value={set} onChange={(x) => { if (x !== set) void save(`authority.${d.id}`, x || null).catch(() => {}); }} options={[{ value: "", label: `default (${authorityOf({ ...st, authority: { default: st.authority.default } }, d.id)})` }, { value: "autonomous", label: "autonomous" }, { value: "supervised", label: "supervised" }]} />
      </div>; })}</div>
    </div>
    <div className="col gap-s">
      <span className="label">Hard lines — stay with you even in an autonomous department</span>
      <span className="muted tiny">On: an autonomous department must escalate this to you instead of doing it. Off: you let autonomous departments cross this line on their own. These are dangerous; leave them on unless you mean it.</span>
      <div className="grid g2" style={{ gap: "6px 24px" }}>{HARD.map((h) => { const on = st.hardLines[h.key] !== false; return <div key={h.key} className="row nowrap" style={{ justifyContent: "space-between", gap: 10 }} title={h.help}>
        <span className="small ellipsis" style={{ color: on ? "var(--fg)" : "var(--caution)" }}>{h.label}</span>
        <Select value={on ? "on" : "off"} onChange={(x) => { const next = x === "on"; if (next !== on) void save(`hardLines.${h.key}`, next).catch(() => {}); }} options={[{ value: "on", label: "Founder only" }, { value: "off", label: "autonomous may" }]} />
      </div>; })}</div>
    </div>
    <ErrLine err={err} />
  </div>;
}
