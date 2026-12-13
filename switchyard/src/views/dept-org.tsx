// A department's people as a real org chart: the founder at the top, the department executive under them, the
// managers side by side under the executive, and each manager's own team under that manager, joined by lines, so who
// answers to whom reads at a glance. A department with no executive is led by the founder directly. Anyone whose
// reportsTo points outside this tree is listed under it. Clicking a person opens them.
import { Avatar } from "../components";
import { navigate } from "../lib/routes";
import { agentById, deptAgents, directReports, presenceOf } from "../lib/select";
import type { Agent, Department as Dept, Snapshot } from "../lib/types";
import { PresenceMark, TaskLink } from "./task-kit";
import "./dept-org.css";

/** Managers in rows of at most three, so names never squeeze; each row hangs off the same line from the top. */
const rows = <T,>(xs: T[], n = 3): T[][] => { const out: T[][] = []; for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n)); return out; };
const go = (id: string | null) => (id === null ? navigate({ name: "ceo" }) : navigate({ name: "agent", id })); // null: the founder
const working = (s: Snapshot, ids: string[]) => ids.filter((id) => s.presence[id]?.state === "working").length;

function Node({ s, a, size, kind, note }: { s: Snapshot; a: Agent; size: number; kind: "exec" | "mgr" | "emp"; note?: string }) {
  const task = s.presence[a.id]?.taskId;
  return <div className={`org-node k-${kind}`} role="button" tabIndex={0} onClick={() => go(a.id)} onKeyDown={(e) => { if (e.key === "Enter") go(a.id); }} title={`${a.name} · ${a.title}`}>
    <Avatar id={a.id} name={a.name} p={presenceOf(s, a.id)} size={size} />
    <div className="org-who"><b>{a.name}</b><span>{a.title}</span>{note && <em>{note}</em>}</div>
    <div className="org-state" onClick={(e) => e.stopPropagation()}>{task && kind === "emp" ? <TaskLink id={task} s={s} /> : null}<PresenceMark s={s} id={a.id} /></div>
  </div>;
}

export default function OrgChart({ s, dept }: { s: Snapshot; dept: Dept }) {
  const agents = deptAgents(s, dept.id); const here = new Set(agents.map((a) => a.id));
  const exec = dept.executive !== s.founderId ? agentById(s, dept.executive) ?? null : null;
  const managers = (exec ? directReports(s, exec.id) : agents.filter((a) => a.reportsTo === s.founderId)).filter((a) => here.has(a.id));
  const teams = managers.map((m) => ({ m, team: directReports(s, m.id).filter((e) => here.has(e.id)) }));
  const placed = new Set<string>([exec?.id ?? "", ...teams.flatMap(({ m, team }) => [m.id, ...team.map((e) => e.id)])]);
  const others = agents.filter((a) => !placed.has(a.id));
  const people = teams.reduce((n, t) => n + t.team.length, 0);
  const founder = s.roster.ceo;
  if (!agents.length) return <div className="vb-calm">No one works in {dept.name} yet.</div>;
  return <div className="org">
    <div className="org-sum">
      <span><b>{agents.length}</b> people</span>{exec ? <span><b>1</b> executive</span> : <span>led by <b>you</b></span>}<span><b>{managers.length}</b> {managers.length === 1 ? "manager" : "managers"}</span>
      <span><b>{people}</b> on their teams</span><span><b>{working(s, agents.map((a) => a.id))}</b> working now</span>
    </div>
    <div className="org-tree">
      <div className="org-level"><span className="org-lab">Founder</span>
        <div className="org-top" role="button" tabIndex={0} onClick={() => go(null)} onKeyDown={(e) => { if (e.key === "Enter") go(null); }}>
          <span className="org-you">{(founder?.name ?? "F").slice(0, 1)}</span><div className="org-who"><b>{founder?.name ?? "You"}</b><span>Founder{exec ? "" : ` · leads ${dept.name} directly`}</span></div>
        </div>
      </div>
      {exec && <><div className="org-stem" /><div className="org-level"><span className="org-lab">Executive</span><Node s={s} a={exec} size={44} kind="exec" note={`Runs ${dept.name} · reports to you`} /></div></>}
      <div className="org-stem" />
      <div className="org-level wide"><span className="org-lab">Managers{exec ? "" : " · report to you"}</span>
        <div className={`org-rows ${teams.length > 3 ? "multi" : ""}`}>{rows(teams).map((row, r) => <div key={r} className={`org-row ${r ? "next" : ""}`}>
          <div className="org-cols" style={{ gridTemplateColumns: `repeat(${row.length}, minmax(0, 1fr))` }} data-n={row.length}>
            {row.map(({ m, team }) => <div key={m.id} className="org-col">
              <Node s={s} a={m} size={34} kind="mgr" note={`${team.length} on the team${working(s, team.map((e) => e.id)) ? ` · ${working(s, team.map((e) => e.id))} working` : ""}`} />
              {team.length > 0 && <div className="org-team" aria-label={`${m.name}'s team`}>{team.map((e) => <Node key={e.id} s={s} a={e} size={26} kind="emp" />)}</div>}
            </div>)}
          </div>
        </div>)}</div>
      </div>
    </div>
    {others.length > 0 && <div className="org-others"><span className="org-lab">Outside the reporting lines</span>{others.map((a) => <Node key={a.id} s={s} a={a} size={26} kind="emp" />)}</div>}
  </div>;
}
