// Hire for a job, not a task (core/jobs.mjs). Pick a role from the library or write your own; each hire gets a mission,
// goals for their first month and the things they keep an eye on. They learn the company first (an onboarding task), then
// go on rounds: they look for the work that matters most without being asked and propose it to you.
import { useEffect, useMemo, useState } from "react";
import { useSnapshot } from "../lib/store";
import { navigate } from "../lib/routes";
import { org, hasComputer } from "../lib/computer";
import { characterFor } from "../lib/characters";
import { Character } from "../components/Character";
import { Icon } from "../components/Icon";
import type { Job } from "../lib/types";
import "../settings.css";
import "./memory.css";

const EVERY = [{ v: "hour", label: "Every hour" }, { v: "day", label: "Every day" }, { v: "week", label: "Every week" }, { v: "off", label: "Only when given work" }];
const OWN: Job = { id: "", title: "", mission: "", goals: [], watches: [], pitch: "Write the role yourself.", department: null };

export default function Hire() {
  const s = useSnapshot();
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [pick, setPick] = useState<Job | null>(null);
  const [f, setF] = useState({ title: "", mission: "", goals: "", watches: "", department: "", name: "", every: "day" });
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  useEffect(() => { if (hasComputer()) void org.jobs().then(setJobs, (e) => setErr((e as Error).message)); }, []);
  const choose = (j: Job) => {
    setPick(j); setErr(null);
    setF({ title: j.title, mission: j.mission, goals: j.goals.join("\n"), watches: j.watches.join("\n"), department: j.department ?? s.roster.departments[0]?.id ?? "", name: "", every: "day" });
    setTimeout(() => document.querySelector(".hire-edit")?.scrollIntoView({ behavior: "smooth", block: "start" }), 30);
  };
  const lines = (v: string) => v.split("\n").map((x) => x.trim()).filter(Boolean);
  const hired = useMemo(() => new Set(s.roster.agents.map((a) => (a as { source?: string }).source).filter(Boolean)), [s.roster.agents]);
  const hire = async () => {
    setErr(null); setBusy(true);
    try {
      const r = await org.hireJob({ job: pick?.id || undefined, title: f.title, mission: f.mission, goals: lines(f.goals), watches: lines(f.watches), department: f.department, name: f.name || undefined, every: f.every });
      navigate({ name: "agent", id: r.id });
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };
  const dept = (id: string | null) => s.roster.departments.find((d) => d.id === id)?.name ?? "";
  const face = (j: Job) => characterFor({ id: `job-${j.id || "own"}`, title: j.title || "New role", department: j.department ?? s.roster.departments[0]?.id ?? "", level: "employee" });

  if (!hasComputer()) return <div className="sp"><div className="sp-col"><h1>Hire for a job</h1><p className="sp-lede">Hiring lives in the desktop app.</p></div></div>;
  return <div className="sp"><div className="sp-col wide">
    <h1>Hire for a job</h1>
    <p className="sp-lede">Not for a task: for a job. Each hire gets a mission, goals for their first month and the things they keep an eye on. They learn the company first, then look for the work that matters most without being asked, and bring it to you.</p>

    <div className="hire-grid">
      {(jobs ?? []).concat([OWN]).map((j) => <button key={j.id || "own"} className={`hire-card ${pick === j ? "on" : ""} ${j.id ? "" : "own"}`} onClick={() => choose(j)}>
        <span className="hire-face">{j.id ? <Character c={face(j)} size={54} /> : <span className="hire-plus"><Icon name="plus" size={20} /></span>}</span>
        <b>{j.id ? j.title : "Write your own"}</b>
        <i>{j.id ? j.pitch : "Describe the job in your own words: its mission, first-month goals and what they keep an eye on."}</i>
        {j.id && <em>{dept(j.department) ? `joins ${dept(j.department)}` : ""}{hired.has(`job:${j.id}`) ? " · hired before" : ""}</em>}
      </button>)}
      {!jobs && !err && <div className="mem-empty"><span>Opening the job library…</span></div>}
    </div>

    {pick && <div className="hire-edit">
      <div className="hire-edit-h">
        <span className="hire-face big"><Character c={face({ ...pick, title: f.title || pick.title })} size={84} mood="talking" /></span>
        <div><b>{f.title || "New role"}</b><i>Everything here is editable. It goes into their role file, and they read it before every piece of work.</i></div>
      </div>
      <label className="hire-f"><span>Title</span><input value={f.title} maxLength={60} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. Customer Success Lead" /></label>
      <label className="hire-f"><span>Mission</span><textarea rows={2} value={f.mission} maxLength={300} onChange={(e) => setF({ ...f, mission: e.target.value })} placeholder="One sentence: what this job is for." /></label>
      <div className="hire-two">
        <label className="hire-f"><span>Goals for the first month <em>one per line</em></span><textarea rows={5} value={f.goals} onChange={(e) => setF({ ...f, goals: e.target.value })} /></label>
        <label className="hire-f"><span>Keeps an eye on <em>one per line</em></span><textarea rows={5} value={f.watches} onChange={(e) => setF({ ...f, watches: e.target.value })} placeholder="support inbox&#10;account health" /></label>
      </div>
      <div className="hire-three">
        <label className="hire-f"><span>Joins</span><select value={f.department} onChange={(e) => setF({ ...f, department: e.target.value })}>{s.roster.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
        <label className="hire-f"><span>Looks for work</span><select value={f.every} onChange={(e) => setF({ ...f, every: e.target.value })}>{EVERY.map((x) => <option key={x.v} value={x.v}>{x.label}</option>)}</select></label>
        <label className="hire-f"><span>Name <em>optional</em></span><input value={f.name} maxLength={60} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="We'll pick one" /></label>
      </div>
      <div className="hire-what">
        <div><Icon name="book" size={14} /><span>Day one: an onboarding task to learn the company and write a plan for the month.</span></div>
        <div><Icon name="spark" size={14} /><span>{f.every === "off" ? "Works only on what they are given." : `${EVERY.find((x) => x.v === f.every)?.label}: checks what they watch and proposes the work that matters most. You say yes or no in your office.`}</span></div>
        <div><Icon name="plug" size={14} /><span>Asks you before using an app they are not allowed to use yet.</span></div>
      </div>
      {err && <div className="sp-err">{err}</div>}
      <div className="hire-go">
        <button className="sp-btn quiet" onClick={() => setPick(null)}>Cancel</button>
        <button className="sp-btn primary" disabled={busy || !f.title.trim() || !f.mission.trim() || !lines(f.goals).length || !f.department} onClick={() => void hire()}>{busy ? "Hiring…" : `Hire ${f.title || "them"}`}</button>
      </div>
    </div>}
    {err && !pick && <div className="sp-err">{err}</div>}
  </div></div>;
}
