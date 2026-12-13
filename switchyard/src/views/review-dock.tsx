// Review Room · Sessions: the session docked under the overview. Left, everything about it (task, where it came from,
// who, the department's authority, engine, tokens, autonomy actions); right, the live Workbench session
// for that run's engine agent (harness-kit HarnessFrame: main lays the Workbench view over this box and deep-links it),
// where the founder reads, types and steers. Stop, Start now (a queued run), Open task, Open agent; drag the top edge to resize.
import { providerName } from "../lib/models";
import { useEffect, useRef, useState, type PointerEvent as PE, type ReactNode } from "react";
import { Avatar, Button, Empty, Hash, Icon, Time } from "../components";
import { api } from "../lib/api";
import { sessionHash, useHarness } from "../lib/harness";
import { navigate, openTask } from "../lib/routes";
import { presenceOf } from "../lib/select";
import { STATES, authorityOf, type SessionCard } from "../lib/sessions";
import { startRun, stopRun, useLiveRuns } from "../lib/store";
import type { RunLog, Snapshot } from "../lib/types";
import { HarnessFrame } from "./harness-kit";
import { AuthorityTag, ORIGIN_ICON, StateMark, tokenLine, Said } from "./review-kit";
import { Err, TaskPill, useAct } from "./task-kit";

const KIND: Record<string, string> = { company: "Company goal", department: "Department objective", project: "Project", task: "Task" };
const ACCESS: Record<string, string> = { read_only: "read-only", workspace_write: "writes in the role folder", full_access: "full access (autonomous)" };

export default function SessionDock({ c, s, height, onHeight, onClose }: { c: SessionCard; s: Snapshot; height: number; onHeight: (h: number) => void; onClose: () => void }) {
  const box = useRef<HTMLElement>(null); const a = useAct(); const hs = useHarness();
  const run = s.runs.find((r) => r.id === c.runId); const t = c.taskId ? s.tasks.find((x) => x.id === c.taskId) : undefined;
  const harness = (c.runtime ?? s.settings.runtime) === "harness";
  const auth = authorityOf(s, c.deptId);
  const cap = typeof s.settings.runTokenCap === "number" && s.settings.runTokenCap > 0 ? s.settings.runTokenCap : null;

  // Resize by the top edge: the dock's height in px (0 = the default share), kept between a usable Workbench and a
  // usable overview.
  const drag = useRef<{ y: number; h: number } | null>(null);
  const down = (e: PE<HTMLDivElement>) => { const el = box.current; if (!el) return; drag.current = { y: e.clientY, h: el.getBoundingClientRect().height }; e.currentTarget.setPointerCapture(e.pointerId); };
  const move = (e: PE<HTMLDivElement>) => {
    const d = drag.current; const body = box.current?.parentElement; if (!d || !body) return;
    // Pointer and rect values are window pixels; the height is CSS pixels under the app's zoom (theme.css --z).
    const z = (body as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom || 1;
    onHeight(Math.round(Math.max(240, Math.min(body.getBoundingClientRect().height / z - 150, (d.h + d.y - e.clientY) / z))));
  };
  const up = () => { drag.current = null; };

  return <section ref={box} className="rs-dock" style={height ? { flexBasis: height } : undefined} aria-label={`session: ${c.title}`}>
    <div className="rs-grip" onPointerDown={down} onPointerMove={move} onPointerUp={up} onDoubleClick={() => onHeight(0)} title="drag to resize · double-click for the default" />
    <header>
      <StateMark c={c} />
      <span className="ttl ellipsis" title={c.title}>{c.title}</span>
      <span className="muted small ellipsis" style={{ flex: "none", maxWidth: 220 }}>{c.agentName}</span>
      <span className="mono dim">{c.runId}</span>
      <span className="right row nowrap" style={{ gap: 6 }}>
        {c.state === "queued" && run?.status === "requested" && <Button small tier="write" icon="play" title="start this queued run now (it still counts toward the run slots)" onClick={a.run(() => startRun(c.agentId, { runId: c.runId, ...(c.taskId ? { taskId: c.taskId } : {}) }))}>Start now</Button>}
        {c.taskId && <Button small icon="file" onClick={() => openTask(c.taskId!)}>Open task</Button>}
        <Button small icon="users" onClick={() => navigate({ name: "agent", id: c.agentId })}>Open agent</Button>
        {c.stoppable && <Button small tier="danger" icon="stop" onClick={a.run(() => stopRun(c.runId))}>Stop</Button>}
        <button className="small icon ghost" title="close (esc)" onClick={onClose}><Icon name="x" size={14} /></button>
      </span>
    </header>
    <Err err={a.err} />
    <div className="rs-dock-b">
      <aside className="rs-info">
        <Info k="Now"><span className={`rs-detail rs-said-line s-${STATES[c.state].s}`}><Said line={c.detail} me={s.roster.ceo.name} /></span>{c.activity && c.activity !== c.detail && <span className="mono tiny muted rs-clamp">{c.activity}</span>}</Info>
        {t && <Info k="Task"><a href="#" onClick={(e) => { e.preventDefault(); openTask(t.id); }}>{t.title}</a><span className="row" style={{ gap: 6 }}><TaskPill st={t.status} /><span className="mono tiny">{t.priority} · {t.id}</span></span></Info>}
        <Info k="Where it came from">
          <span className="row nowrap" style={{ gap: 6 }}><Icon name={ORIGIN_ICON[c.origin.kind]} size={12} /><span>{c.origin.label}</span></span>
          {c.trail.length > 1 && <ol className="rs-steps">{c.trail.map((x) => <li key={x.id}><span className="label">{KIND[x.kind] ?? x.kind}</span><span title={x.id}>{x.title}</span></li>)}</ol>}
        </Info>
        <Info k="Who">
          <span className="row nowrap" style={{ gap: 8 }}><Avatar id={c.agentId} name={c.agentName} p={presenceOf(s, c.agentId)} size={30} /><span className="col" style={{ gap: 0, minWidth: 0 }}><b className="ellipsis">{c.agentName}</b><span className="tiny muted ellipsis">{c.agentTitle}</span></span></span>
          <span className="row" style={{ gap: 6 }}><a href="#" onClick={(e) => { e.preventDefault(); navigate({ name: "dept", id: c.deptId }); }}>{c.deptName}</a><span className="muted tiny">{c.group}</span><AuthorityTag a={auth} /></span>
          {auth.note && <span className="tiny muted">{auth.note}</span>}
        </Info>
        <Info k="Engine">
          <span>{[c.provider && providerName(c.provider), c.model].filter(Boolean).join(" · ") || (c.runtime === "claude-cli" ? "claude CLI" : "chosen when it starts")}</span>
          {run?.permissionMode && <span className="tiny muted">{ACCESS[run.permissionMode] ?? run.permissionMode}</span>}
          {run?.startedAt && <span className="tiny muted">started <Time ts={run.startedAt} abs />{c.runs > 1 ? ` · run ${c.runs} in this session` : ""}</span>}
        </Info>
        <Info k="Tokens">
          <span className="mono">{tokenLine(c) ?? "after the first reply"}</span>
          {c.tokens != null && <span className="tiny muted">{c.tokens.toLocaleString("en-US")} counted{cap ? ` of ${cap.toLocaleString("en-US")} (cap)` : " · no cap"}{c.cacheRead ? ` · ${c.cacheRead.toLocaleString("en-US")} cache reads, not counted` : ""}</span>}
        </Info>
        {c.actions.length > 0 && <Info k={`Autonomy actions · ${c.actions.length}`}>
          <ul className="rs-acts">{c.actions.map((x, i) => <li key={i}><span className={`rs-act k-${x.kind}`}>{x.kind}</span><span className="grow">{x.summary}<span className="tiny muted rs-act-t">{x.target && <span className="mono">{x.target} · </span>}<Time ts={x.ts} /></span></span></li>)}</ul>
        </Info>}
        {c.sessionId && <Info k="Session"><Hash v={c.sessionId} head={10} tail={6} /></Info>}
      </aside>
      <div className="rs-live">
        {harness && c.sessionId ? <HarnessFrame hash={sessionHash(c.sessionId)} className="fill" />
          : c.state === "queued" ? <div className="rs-wait"><Icon name="clock" size={18} /><div><b>Queued.</b> {c.detail}<div className="muted small">The live session opens here as soon as the run starts{hs?.state !== "ready" && harness ? " (the Harness engine is not running yet)" : ""}.</div></div></div>
          : <LogPane c={c} />}
      </div>
    </div>
  </section>;
}

function Info({ k, children }: { k: string; children: ReactNode }) { return <div className="rs-i"><span className="label">{k}</span>{children}</div>; }

/** No Workbench session (a claude CLI run, or one that never got one): its live tail, else its saved log. */
function LogPane({ c }: { c: SessionCard }) {
  const live = useLiveRuns().find((r) => r.id === c.runId); const [log, setLog] = useState<RunLog | null>(null); const [err, setErr] = useState<string | null>(null);
  const pre = useRef<HTMLPreElement>(null);
  useEffect(() => { if (live) return; let on = true; api.runLog(c.runId).then((l) => on && setLog(l), (e: Error) => on && setErr(e.message)); return () => { on = false; }; }, [c.runId, Boolean(live)]);
  useEffect(() => { const el = pre.current; if (el) el.scrollTop = el.scrollHeight; }, [live?.tail, log]);
  const lines = live?.tail ?? log?.lines ?? [];
  if (err) return <Empty>{err}</Empty>;
  return <pre ref={pre} className="rs-log">{lines.length ? lines.join("\n") : log?.missing ? `No saved output for ${c.runId}.` : "Waiting for the first output…"}</pre>;
}
