// First run: a Switchyard folder with no company yet (core/setup.mjs, electron/setup.cjs). Five quiet screens: who you
// are, what you are building, what you run on, what should get done first, then the proposed company (departments, the
// people who lead them and the people they hire), which the founder edits before anything is created. Nothing here
// knows any one company: the proposal comes from the founder's answers.
import { beginSwitch } from "../App";
import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { api } from "../lib/api";
import type { SetupAnswers, SetupDept, SetupOptions, SetupPlan, SetupTool } from "../lib/types";
import { characterFor, setCastOrder } from "../lib/characters";
import { Character } from "../components/Character";
import { Icon } from "../components/Icon";
import { archive, fmtBytes, hasComputer, intake, type ExportView, type ImportView, type Restored, type RestoreTarget } from "../lib/computer";
import yard from "../assets/art/yard-a.webp";

type Step = "hello" | "you" | "company" | "tools" | "goal" | "team" | "creating" | "open";
const STEPS: Step[] = ["you", "company", "tools", "goal", "team"];
const GOALS: Record<string, string[]> = {
  idea: ["Talk to twenty people who have this problem", "Ship a first version people can try", "Decide the first customer we build for"],
  building: ["Ship the first version to ten real users", "Get the first paying customer", "Have a launch plan ready"],
  launched: ["Reach the first hundred customers", "Halve the time it takes a new customer to get value", "Find the one channel that brings customers reliably"],
  growing: ["Double revenue without doubling cost", "Cut churn by a third", "Open the second market"],
};
// The people on the first screen and waiting in the wings of the company card: nobody in particular, one per kind of work.
const WINGS = ["product", "engineering", "design", "growth", "sales", "customers", "finance", "operations", "data"];
const CAST = WINGS.map((d, k) => characterFor({ id: `wing-${d}`, title: ["Head of Product", "Engineer", "Designer", "Marketer", "Account lead", "Support lead", "Controller", "Operator", "Analyst"][k], department: `wing-${d}`, level: k % 3 === 0 ? "executive" : k % 3 === 1 ? "manager" : "employee" }));
const slugOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const headcount = (d: SetupDept) => 1 + d.teams.length + d.teams.reduce((n, t) => n + t.roles.length, 0);

export default function Onboarding({ onDone }: { onDone: (code?: boolean) => Promise<void> | void }) {
  const [opt, setOpt] = useState<SetupOptions | null>(null);
  const [step, setStep] = useState<Step>("hello");
  const [hired, setHired] = useState(0);
  const [a, setA] = useState<SetupAnswers>({ founder: { name: "" }, company: "", what: "", customers: "", industry: "", stage: "building", goal: "", tools: [] });
  const [plan, setPlan] = useState<SetupPlan | null>(null);
  const [planFor, setPlanFor] = useState("");
  const [busy, setBusy] = useState<"" | "draft" | "tailor">("");
  const [err, setErr] = useState<string | null>(null);
  const [tailored, setTailored] = useState(false);
  // What the founder already has (documents, folders, a zip, a repository): taken in during setup, it shapes which
  // departments are drafted, and each department gets its files as its first task once the company exists.
  const [brought, setBrought] = useState<ImportView[]>([]); const [bringing, setBringing] = useState(""); const [repo, setRepo] = useState("");
  const bring = async (what: string, f: () => Promise<ImportView | null>) => { setErr(null); setBringing(what); try { const v = await f(); if (v) { setBrought((b) => [...b, v]); setPlanFor(""); } } catch (e) { setErr((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "")); } setBringing(""); };
  // A company exported from another Switchyard (or from this one before a clean install) comes back whole, in place of setup.
  const [exp, setExp] = useState<ExportView | null>(null); const [target, setTarget] = useState<RestoreTarget["id"]>("here");
  const [restoring, setRestoring] = useState(false); const [restored, setRestored] = useState<Restored | null>(null);
  const clean = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
  const lookAt = async (file: string | null) => { if (!file) return false; setErr(null); try { const v = await archive.inspect(file); setExp(v); setTarget(v.targets.find((t) => t.id === "origin" && t.ok) ? "origin" : "here"); return true; } catch (e) { setErr(clean(e)); return false; } };
  const restore = async () => {
    if (!exp) return; setErr(null); setRestoring(true);
    try { const r = await archive.restore(exp.file, target); setRestored(r); if (!r.relaunch) { await new Promise((x) => setTimeout(x, 900)); await onDone(); } }
    catch (e) { setErr(clean(e)); setRestoring(false); }
  };
  const importDepts = [...new Set(brought.flatMap((v) => (v.functions ?? []).map((f) => f.lib)))];
  const importNotes = brought.length ? `${brought.reduce((n, v) => n + v.files.length, 0)} files covering ${[...new Set(brought.flatMap((v) => (v.functions ?? []).map((f) => f.name)))].join(", ") || "general company material"}; file names: ${brought.flatMap((v) => v.files.map((f) => f.path.split("/").pop())).slice(0, 40).join(", ")}` : "";
  useEffect(() => { api.setupOptions().then((o) => { setOpt(o); const nm = (o as { pendingName?: string }).pendingName; if (nm) setA((x) => (x.company ? x : { ...x, company: nm })); }, (e: Error) => setErr(e.message)); }, []);
  // Another startup on this computer: setup in its own new folder, with the way back to the others.
  const [others, setOthers] = useState<{ path: string; company: string; current: boolean }[]>([]);
  useEffect(() => { if (hasComputer()) void archive.companies().then((xs) => setOthers(xs.filter((x) => !x.current)), () => {}); }, []);

  const set = (patch: Partial<SetupAnswers>) => setA((x) => ({ ...x, ...patch }));
  const sig = `${a.industry}|${a.stage}|${a.company}|${a.founder.name}|${a.what}|${a.goal}`;
  const i = STEPS.indexOf(step);
  const ready: Record<Step, boolean> = { hello: true, open: true, you: a.founder.name.trim().length > 0 && a.company.trim().length > 0, company: a.what.trim().length > 3 && !!a.industry, tools: true, goal: true, team: !!plan && plan.departments.length > 0, creating: false };

  async function next() {
    setErr(null);
    if (step === "hello") { setStep("you"); return; }
    if (step === "open") { await onDone(); return; }
    if (step === "goal") {
      if (!plan || planFor !== sig) {
        setBusy("draft");
        try { setPlan(await api.setupDraft({ ...a, importDepts, importNotes })); setPlanFor(sig); setTailored(false); } catch (e) { setErr((e as Error).message); setBusy(""); return; }
        setBusy("");
      }
      setStep("team"); return;
    }
    if (step === "team") { await create(); return; }
    setStep(STEPS[i + 1]);
  }
  async function tailor() {
    setErr(null); setBusy("tailor");
    try { setPlan(await api.setupTailor({ ...a, importDepts, importNotes })); setTailored(true); }
    catch (e) { setErr(`The assistant could not draft it (${(e as Error).message}). The proposal below still works.`); }
    setBusy("");
  }
  // Everyone the plan hires, in the order they walk in: each department's lead, then each manager and their people.
  const people = useMemo(() => (plan?.departments ?? []).flatMap((d) => { const dept = d.key ?? d.name; return [{ name: d.lead.name, title: d.lead.title, level: "executive" as const, dept, deptName: d.name }, ...d.teams.flatMap((t) => [{ name: t.name, title: t.title, level: "manager" as const, dept, deptName: d.name }, ...t.roles.map((r) => ({ name: r.name ?? "New hire", title: r.title, level: "employee" as const, dept, deptName: d.name }))])]; }), [plan]);
  async function startLocal() {
    if(busy || !opt) return;
    setBusy("draft");
    setErr(null);
    try {
      // Local scaffolding only. No account, model prompt or agent run.
      const draft=await api.setupDraft({...a,company:"Local workspace",founder:{name:"Founder"},
        industry:"saas",what:"Software projects",customers:"My team",goal:"Build and review code"});
      await api.setupCreate(draft);
      await onDone(true);
    } catch(e) {setErr(clean(e));}
    finally {setBusy("");}
  }
  async function create() {
    if (!plan) return;
    setStep("creating"); setErr(null); setHired(0);
    const n = people.length; const beat = Math.max(28, Math.min(130, 4200 / Math.max(1, n)));
    let k = 0; const tick = setInterval(() => { k = Math.min(n, k + 1); setHired(k); if (k >= n) clearInterval(tick); }, beat);
    const walkedIn = new Promise<void>((r) => setTimeout(r, n * beat + 500));
    try { await api.setupCreate({ ...plan, ...a, departments: plan.departments });
      // hand what was imported during setup to the departments that now exist (best effort: the files stay in the drive either way)
      for (const b of brought) { try { const v = await intake.show(b.id); if (v.plan) await intake.apply({ id: v.id, agents: v.plan.agents.map((x) => ({ key: x.key, department: x.department })), departments: v.plan.departments.map((d) => d.id), create: [] }); } catch { /* kept in the drive */ } }
      await walkedIn; setHired(n); setStep("open"); }
    catch (e) { clearInterval(tick); setErr((e as Error).message); setStep("team"); }
  }
  // ⌘↵ / Enter (outside a text area) moves on
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (step === "hello" || e.key !== "Enter" || step === "creating" || busy || exp) return;
      const ta = (e.target as HTMLElement | null)?.tagName === "TEXTAREA";
      if ((ta && !(e.metaKey || e.ctrlKey)) || step === "team") return;
      if ((e.target as HTMLElement | null)?.closest("[data-own-enter]")) return;
      if (ready[step]) { e.preventDefault(); void next(); }
    };
    addEventListener("keydown", onKey); return () => removeEventListener("keydown", onKey);
  });

  // devtools / smoke: window.__setup.set({...}), .next(), .step() (renderer only)
  useEffect(() => { (window as unknown as { __setup?: unknown }).__setup = { set, next, tailor, step: () => step, plan: () => plan, lookAt, restore, exp: () => exp, restored: () => restored, pickTarget: setTarget }; });

  const company = a.company.trim() || "your company";
  const dropExport = (e: DragEvent<HTMLDivElement>) => { const f = e.dataTransfer?.files?.[0]; if (!f || !/\.zip$/i.test(f.name) || exp) return; const p = intake.pathFor(f); if (!p) return; e.preventDefault(); e.stopPropagation(); void archive.inspect(p).then((v) => { setExp(v); setTarget(v.targets.find((t) => t.id === "origin" && t.ok) ? "origin" : "here"); }, () => { /* an ordinary zip: the company step imports it */ }); };
  return <div className={`ob ob-${step} ${!exp && PREVIEW.includes(step) ? "ob-with" : ""}`} onDragOver={(e) => { if (e.dataTransfer?.types?.includes("Files")) e.preventDefault(); }} onDrop={dropExport}>
    <div className="ob-drag" />
    <div className="ob-art" aria-hidden><img src={yard} alt="" draggable={false} /></div>
    <header className="ob-top">
      <span className="ob-mark"><Icon name="map" size={15} /></span><span className="ob-word">Switchyard</span>
      {i >= 0 && <div className="ob-prog" aria-label={`Step ${i + 1} of ${STEPS.length}`}>{STEPS.map((s, k) => <i key={s} className={k <= i ? "on" : ""} />)}</div>}
    </header>

    <div className="ob-scroll">
      {!exp && step === "hello" && <div className="ob-intro" key="hello">
        <div className="ob-cast" aria-hidden>{CAST.map((c, k) => <span key={k} style={{ animationDelay: `${420 + k * 90}ms` }}><Character c={c} mood={k === 4 ? "talking" : "idle"} size={k === 4 ? 78 : k % 2 ? 54 : 62} /></span>)}</div>
        <h1>Switchyard Community</h1>
        <p className="ob-lede">Start coding with an agent on this computer, or set up a company. Your workspace stays local. No Switchyard account required.</p>
        {err && <div role="alert" className="ob-err">{err}</div>}
        <div className="ob-hello-acts">
          <button type="button" disabled={!!busy || !opt} className="ob-next big" onClick={() => void startLocal()}>{busy ? "Creating workspace…" : "Start coding"}<Icon name="forward" size={15} /></button>
          <button type="button" disabled={!!busy} className="ob-quiet" onClick={() => void next()}>Set up my company</button>
          {hasComputer() && <button type="button" className="ob-quiet" onClick={() => void archive.pick().then(lookAt)}><Icon name="archive" size={14} />Restore a company from an export</button>}
        </div>
        {others.length > 0 && <div className="ob-back">Or go back to {others.map((o, k) => <span key={o.path}>{k ? ", " : ""}<button type="button" className="ob-link" onClick={() => { beginSwitch(o.company); void archive.open(o.path); }}>{o.company}{others.filter((y) => y.company === o.company).length > 1 ? ` (${o.path.split(/[\\/]/).filter(Boolean).slice(-1)[0]})` : ""}</button></span>)}</div>}
        <ul className="ob-promises">
          <li><Icon name="shield" size={14} /><span><b>Yours, on this computer.</b> The company is a folder you own and can export whole.</span></li>
          <li><Icon name="chip" size={14} /><span><b>Runs on what you already pay for.</b> Choose Claude Code, Codex, Gemini, Grok or Devin.</span></li>
          <li><Icon name="stop" size={14} /><span><b>Stopped until you press Resume.</b> You see the plan before anyone starts.</span></li>
        </ul>
      </div>}
      {(exp || step !== "hello") && <div className={`ob-split ${!exp && PREVIEW.includes(step) ? "with" : ""}`}>
      <div className={`ob-col ${step === "team" ? "wide" : ""} ${step === "creating" || step === "open" ? "floor-col" : ""}`} key={step}>
        {!exp && step === "you" && <>
          <h1>First, who is in charge?</h1>
          <p className="ob-lede">Every agent reports up to you. Tell us your name and what the company is called, and we'll draft the rest with you.</p>
          <Field label="Your name"><input autoFocus value={a.founder.name} placeholder="First and last name" onChange={(e) => set({ founder: { name: e.target.value } })} /></Field>
          <Field label="Company name"><input value={a.company} placeholder="What it's called" onChange={(e) => set({ company: e.target.value })} /></Field>
        </>}

        {exp && <div className="ob-restore">
          <h1>{restored ? `Opening ${exp.summary.company || "your company"}.` : `Bring back ${exp.summary.company || "this company"}?`}</h1>
          <p className="ob-lede">{restored ? (restored.relaunch ? "Everything is back in place. Switchyard is reopening on it now." : "Everything is back in place.") : `This file holds the whole company as it stood on ${new Date(exp.createdAt).toLocaleString(undefined, { dateStyle: "long", timeStyle: "short" })}: every department, agent, task, message and file. Every file is checked against the export's own list before anything is written, and nothing starts running until you press Resume.`}</p>
          <div className="ob-facts">
            <div><b>{exp.summary.departments}</b><span>departments</span></div>
            <div><b>{exp.summary.agents}</b><span>agents</span></div>
            <div><b>{exp.summary.events.toLocaleString()}</b><span>entries on the record</span></div>
            <div><b>{exp.files.toLocaleString()}</b><span>files · {fmtBytes(exp.bytes)}</span></div>
          </div>
          {!restored && exp.targets.filter((t) => t.ok).length > 1 && <div className="ob-where">
            <span className="ob-label">Where it lives on this computer</span>
            {exp.targets.filter((t) => t.ok).map((t) => <button type="button" key={t.id} className={target === t.id ? "on" : ""} disabled={restoring} onClick={() => setTarget(t.id)}>
              <b>{t.id === "origin" ? "Where it was" : "This Switchyard's own folder"}</b><code>{t.pretty}</code>
              <span>{t.id === "origin" ? "The same folder as before, so every path inside the company still points at the right place." : "A new folder. Mentions of the old folder inside the company are pointed at the new one."}</span>
            </button>)}
          </div>}
          {exp.problems.map((x) => <div className="ob-err" key={x}>{x}</div>)}
          {!restored && exp.leftOut.length > 0 && <p className="ob-hint">Not in the file: {exp.leftOut.slice(0, 4).map((l) => `${l.path} (${l.why})`).join("; ")}{exp.leftOut.length > 4 ? `, and ${exp.leftOut.length - 4} more` : ""}.</p>}
          {restored && <p className="ob-hint">{restored.written.toLocaleString()} files written to {restored.pretty}{restored.repointedFiles ? `; ${restored.repointedFiles} files had the old folder's path pointed at the new one` : ""}. {restored.notes.join(" ")}</p>}
          {!restored && <div className="ob-restore-acts">
            <button type="button" className="ob-back" disabled={restoring} onClick={() => { setExp(null); setErr(null); }}>Not this one</button>
            <button type="button" className="ob-next" disabled={restoring || exp.problems.length > 0} onClick={() => void restore()}>{restoring ? "Restoring…" : `Restore ${exp.summary.company || "the company"}`}</button>
          </div>}
        </div>}

        {!exp && step === "company" && <>
          <h1>What is {company} building?</h1>
          <p className="ob-lede">A sentence or two is enough. This is what every agent learns about the company on day one.</p>
          <Field label="What you do"><textarea autoFocus rows={3} value={a.what} placeholder="We make…" onChange={(e) => set({ what: e.target.value })} /></Field>
          <Field label="Who it's for" hint="optional"><input value={a.customers} placeholder="The customers you serve" onChange={(e) => set({ customers: e.target.value })} /></Field>
          {hasComputer() && <div className="ob-field"><span className="ob-label">Already have material?<i>optional</i></span>
            <div className="ob-bring">
              <button type="button" disabled={!!bringing} onClick={() => void bring("Checking…", async () => { const paths = await intake.pick(); if (paths.length === 1 && /\.zip$/i.test(paths[0]) && await archive.inspect(paths[0]).then((v) => { setExp(v); setTarget(v.targets.find((t) => t.id === "origin" && t.ok) ? "origin" : "here"); return true; }, () => false)) return null; return paths.length ? intake.stage(paths) : null; })}><Icon name="upload" size={15} />{bringing || "Import documents, a folder or a zip"}</button>
              <span data-own-enter><input value={repo} placeholder="or github.com/owner/repository" onChange={(e) => setRepo(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && repo.trim()) { e.preventDefault(); void bring("Reading…", () => intake.github(repo)).then(() => setRepo("")); } }} /></span>
            </div>
            {brought.map((v) => <div key={v.id} className="ob-brought"><Icon name="check" size={14} /><b>{v.name}</b><span>{v.files.length} {v.files.length === 1 ? "file" : "files"} taken in{v.skipped.length ? `, ${v.skipped.length} left out for safety` : ""}{v.functions?.length ? ` · work for ${v.functions.map((f) => f.name).join(", ")}` : ""}</span></div>)}
            {!brought.length && <span className="ob-hint">Switchyard reads it to shape your departments and hands each one its files on day one. Nothing is run; programs and keys are left out.</span>}
          </div>}
          <Field label="Industry">
            <div className="ob-tiles">{opt?.industries.map((x) => <button key={x.id} type="button" className={a.industry === x.id ? "on" : ""} onClick={() => set({ industry: x.id })}><b>{x.name}</b><span>{x.note}</span></button>)}</div>
          </Field>
          <Field label="Where you are">
            <div className="ob-seg">{opt?.stages.map((x) => <button key={x.id} type="button" className={a.stage === x.id ? "on" : ""} onClick={() => set({ stage: x.id })} title={x.note}>{x.name}</button>)}</div>
          </Field>
        </>}

        {!exp && step === "tools" && <Tools opt={opt} tools={a.tools} company={company} onChange={(tools) => set({ tools })} />}

        {!exp && step === "goal" && <>
          <h1>What should {company} get done first?</h1>
          <p className="ob-lede">One outcome, in your words. It becomes the first company goal, and your department leads plan their work around it. You can skip this and set it later.</p>
          <Field label="First goal" hint="optional"><textarea autoFocus rows={2} value={a.goal} placeholder="The one result that matters most right now" onChange={(e) => set({ goal: e.target.value })} /></Field>
          <div className="ob-sugg">{(GOALS[a.stage] ?? GOALS.building).map((g) => <button key={g} type="button" onClick={() => set({ goal: g })}>{g}<Icon name="chevron" size={12} /></button>)}</div>
        </>}

        {!exp && step === "team" && plan && <Team plan={plan} setPlan={setPlan} company={company} canTailor={!!opt?.claude} tailoring={busy === "tailor"} tailored={tailored} onTailor={tailor} />}

        {!exp && (step === "creating" || step === "open") && <div className={`ob-making ${step}`}>
          <h1>{step === "open" ? `${company} is open.` : `Opening ${company}.`}</h1>
          <p className="ob-lede">{step === "open"
            ? `${people.length} agents in ${plan?.departments.length} departments are at their desks. Each one knows the company, its role and who it reports to. Nothing runs until you press Resume.`
            : hired < people.length && people[hired] ? <>Hiring <b>{people[hired].name}</b>, {people[hired].title} · {people[hired].deptName}</> : "Writing what each of them needs to know."}</p>
          {step === "creating" && <div className="ob-bar real"><i style={{ width: `${Math.round((hired / Math.max(1, people.length)) * 100)}%` }} /><span>{hired} of {people.length}</span></div>}
          <div className="ob-floor">{(plan?.departments ?? []).map((d) => { const dept = d.key ?? d.name; const mine = people.map((p, k) => ({ p, k })).filter((x) => x.p.dept === dept); return <div key={dept} className={`ob-room ${mine[0].k < hired ? "lit" : ""}`}>
            <span>{d.name}</span>
            <div>{mine.map(({ p, k }) => <i key={k} className={k < hired ? "in" : ""}><Face name={p.name} title={p.title} level={p.level} dept={dept} size={p.level === "executive" ? 40 : p.level === "manager" ? 32 : 26} /></i>)}</div>
          </div>; })}</div>
          {step === "open" && <div className="ob-hello-acts"><button type="button" className="ob-next big" autoFocus onClick={() => void onDone()}>Walk in<Icon name="forward" size={15} /></button></div>}
        </div>}

        {err && <div className="ob-err">{err}</div>}
      </div>
      {!exp && PREVIEW.includes(step) && <Card a={a} step={step} industry={opt?.industries.find((x) => x.id === a.industry)?.name} stage={opt?.stages.find((x) => x.id === a.stage)?.name} />}
      </div>}
    </div>

    {!exp && i >= 0 && <footer className="ob-foot">
      <div className="ob-foot-in">
        <button type="button" className="ob-back" onClick={() => { setErr(null); setStep(i > 0 ? STEPS[i - 1] : "hello"); }}>Back</button>
        <span className="ob-note">{step === "team" && plan ? `${plan.departments.length} departments · ${plan.departments.reduce((n, d) => n + headcount(d), 0)} agents · nothing runs until you press Resume` : step === "tools" ? (a.tools.length ? `${a.tools.length} picked` : "You can skip this") : ""}</span>
        <button type="button" className="ob-next" disabled={!ready[step] || !!busy} onClick={() => void next()}>
          {busy === "draft" ? "Drafting…" : step === "team" ? `Create ${company}` : step === "goal" ? "See your company" : "Continue"}
        </button>
      </div>
    </footer>}
  </div>;
}

const PREVIEW: Step[] = ["you", "company", "tools", "goal"];
/** The company taking shape beside the questions: it fills in as the founder types, and the staff waiting in the wings light up step by step. */
function Card({ a, step, industry, stage }: { a: SetupAnswers; step: Step; industry?: string; stage?: string }) {
  const lit = [0, 2, 4, 7, 9][Math.max(0, PREVIEW.indexOf(step))] + (a.goal.trim() ? 2 : 0);
  const initials = a.founder.name.trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  return <aside className="ob-card" aria-hidden>
    <span className="ob-card-tag">Taking shape</span>
    <div className="ob-card-who"><span className={`ob-card-av ${initials ? "" : "empty"}`}>{initials || ""}</span><span><b>{a.founder.name.trim() || <em className="ob-skel w6" />}</b><i>Founder</i></span></div>
    <h2 className={a.company.trim() ? "" : "ghost"}>{a.company.trim() || "Your company"}</h2>
    {a.what.trim() ? <p>{a.what.trim()}</p> : <p className="ghost"><em className="ob-skel w9" /><em className="ob-skel w7" /></p>}
    <div className="ob-card-chips">{[industry, PREVIEW.indexOf(step) >= 1 ? stage : null, a.customers.trim() ? `For ${a.customers.trim()}` : null].filter(Boolean).map((x) => <span key={x as string}>{x}</span>)}</div>
    {a.tools.length > 0 && <div className="ob-card-row"><span>Runs on</span><div className="ob-card-chips">{a.tools.slice(0, 8).map((t) => <span key={t.id}>{t.name}</span>)}{a.tools.length > 8 && <span>+{a.tools.length - 8}</span>}</div></div>}
    {a.goal.trim() && <div className="ob-card-row"><span>First goal</span><p className="goal">{a.goal.trim()}</p></div>}
    <div className="ob-card-staff"><div>{CAST.map((c, k) => <i key={k} className={k < lit ? "lit" : ""}><Character c={c} size={30} /></i>)}</div><span>{lit >= CAST.length ? "Your staff is ready to be drafted." : "Your staff, waiting to be hired."}</span></div>
  </aside>;
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="ob-field"><span className="ob-label">{label}{hint && <i>{hint}</i>}</span>{children}</label>;
}

function Tools({ opt, tools, company, onChange }: { opt: SetupOptions | null; tools: SetupTool[]; company: string; onChange: (t: SetupTool[]) => void }) {
  const [other, setOther] = useState("");
  const kinds = useMemo(() => { const m = new Map<string, SetupTool[]>(); for (const t of opt?.tools ?? []) m.set(t.kindName ?? t.kind, [...(m.get(t.kindName ?? t.kind) ?? []), t]); return [...m]; }, [opt]);
  const has = (id: string) => tools.some((t) => t.id === id);
  const toggle = (t: SetupTool) => onChange(has(t.id) ? tools.filter((x) => x.id !== t.id) : [...tools, t]);
  const add = () => { const name = other.trim(); if (!name) return; const id = slugOf(name); if (!has(id)) onChange([...tools, opt?.tools.find((t) => t.id === id) ?? { id, name, kind: "docs", kindName: "Other" }]); setOther(""); };
  const custom = tools.filter((t) => !opt?.tools.some((k) => k.id === t.id));
  return <>
    <h1>What does {company} run on?</h1>
    <p className="ob-lede">Pick what you already use. Your agents will know these exist and Atlas will draw them, but nothing is connected or opened until you grant it.</p>
    <div className="ob-kinds">
      {kinds.map(([kind, list]) => <div key={kind} className="ob-kind"><span>{kind}</span><div>{list.map((t) => <button key={t.id} type="button" className={has(t.id) ? "on" : ""} onClick={() => toggle(t)}>{t.name}</button>)}</div></div>)}
      <div className="ob-kind"><span>Something else</span><div data-own-enter>
        {custom.map((t) => <button key={t.id} type="button" className="on" onClick={() => toggle(t)}>{t.name}</button>)}
        <input value={other} placeholder="Type a name and press Enter" onChange={(e) => setOther(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} onBlur={add} />
      </div></div>
    </div>
  </>;
}

function Team({ plan, setPlan, company, canTailor, tailoring, tailored, onTailor }: { plan: SetupPlan; setPlan: (p: SetupPlan) => void; company: string; canTailor: boolean; tailoring: boolean; tailored: boolean; onTailor: () => void }) {
  const [open, setOpen] = useState<number | null>(0);
  const depts = plan.departments, more = plan.more ?? [];
  setCastOrder(depts.map((d) => d.key ?? d.name));   // each department's people share its colour, as they will in the app
  const put = (k: number, d: SetupDept) => setPlan({ ...plan, departments: depts.map((x, j) => (j === k ? d : x)) });
  const remove = (k: number) => { setPlan({ ...plan, departments: depts.filter((_, j) => j !== k), more: [depts[k], ...more] }); setOpen(null); };
  const add = (k: number) => { setPlan({ ...plan, departments: [...depts, more[k]], more: more.filter((_, j) => j !== k) }); setOpen(depts.length); };
  return <>
    <div className="ob-team-head">
      <div>
        <h1>Meet {company}.</h1>
        <p className="ob-lede">{tailored ? "Drafted for your company by the assistant." : "A starting company for what you described."} Each department has a lead who reports to you, managers, and the people they hire. Rename, remove or add anything; you can change all of it later.</p>
      </div>
      {canTailor && <button type="button" className="ob-tailor" disabled={tailoring} onClick={onTailor} title="Ask Claude to design the departments and roles around what you wrote">
        <Icon name="spark" size={13} />{tailoring ? "Designing around your company…" : tailored ? "Draft it again" : "Tailor it to my company"}
      </button>}
    </div>

    <div className={`ob-depts ${tailoring ? "dim" : ""}`}>
      {depts.map((d, k) => <Dept n={k} key={`${d.key ?? d.name}-${k}`} d={d} open={open === k} onToggle={() => setOpen(open === k ? null : k)} onChange={(x) => put(k, x)} onRemove={depts.length > 1 ? () => remove(k) : undefined} />)}
    </div>

    {more.length > 0 && <div className="ob-more">
      <span>Add a department</span>
      <div>{more.map((d, k) => <button key={`${d.key ?? d.name}-${k}`} type="button" onClick={() => add(k)} title={d.mission}><Icon name="plus" size={11} />{d.name}</button>)}</div>
    </div>}
  </>;
}

function Face({ name, title, level, dept, size = 26 }: { name?: string; title: string; level: "executive" | "manager" | "employee"; dept: string; size?: number }) {
  const c = useMemo(() => characterFor({ id: slugOf(name || title), title, department: dept, level }), [name, title, level, dept]);
  return <Character c={c} size={size} title={`${name ?? ""} · ${title}`} />;
}

function Dept({ d, n = 0, open, onToggle, onChange, onRemove }: { d: SetupDept; n?: number; open: boolean; onToggle: () => void; onChange: (d: SetupDept) => void; onRemove?: () => void }) {
  const [role, setRole] = useState<Record<number, string>>({});
  const deptKey = d.key ?? d.name;
  const ref = useRef<HTMLDivElement>(null);
  const team = (t: number, patch: Partial<SetupDept["teams"][number]>) => onChange({ ...d, teams: d.teams.map((x, j) => (j === t ? { ...x, ...patch } : x)) });
  const addRole = (t: number) => { const title = (role[t] ?? "").trim(); if (!title) return; team(t, { roles: [...d.teams[t].roles, { title, focus: title }] }); setRole({ ...role, [t]: "" }); };
  return <div className={`ob-dept ${open ? "open" : ""}`} ref={ref} style={{ animationDelay: `${Math.min(n, 12) * 70}ms` }}>
    <button type="button" className="ob-dept-row" onClick={onToggle} aria-expanded={open}>
      <Face name={d.lead.name} title={d.lead.title} level="executive" dept={deptKey} size={34} />
      <span className="ob-dept-name"><b>{d.name}</b><span>{d.lead.name} · {d.lead.title}</span></span>
      <span className="ob-dept-n">{headcount(d)} agents</span>
      <Icon name={open ? "down" : "chevron"} size={13} />
    </button>
    {open && <div className="ob-dept-body">
      <div className="ob-two">
        <label><span>Name</span><input value={d.name} onChange={(e) => onChange({ ...d, name: e.target.value })} /></label>
        <label><span>Led by</span><input value={d.lead.title} onChange={(e) => onChange({ ...d, lead: { ...d.lead, title: e.target.value } })} /></label>
      </div>
      <label className="ob-one"><span>What it's for</span><input value={d.mission} onChange={(e) => onChange({ ...d, mission: e.target.value })} /></label>
      {d.teams.map((t, ti) => <div className="ob-teamblock" key={ti}>
        <div className="ob-person mgr">
          <Face name={t.name} title={t.title} level="manager" dept={deptKey} size={28} />
          <span><b>{t.name}</b><input className="ob-inline" value={t.title} onChange={(e) => team(ti, { title: e.target.value })} aria-label="Manager title" /></span>
          <em>{t.focus}</em>
          {d.teams.length > 1 && <button type="button" className="ob-x" title="Remove this team" onClick={() => onChange({ ...d, teams: d.teams.filter((_, j) => j !== ti) })}><Icon name="x" size={12} /></button>}
        </div>
        {t.roles.map((r, ri) => <div className="ob-person" key={ri}>
          <Face name={r.name} title={r.title} level="employee" dept={deptKey} size={28} />
          <span><b>{r.name ?? "New hire"}</b><i>{r.title}</i></span>
          <em>{r.focus !== r.title ? r.focus : ""}</em>
          <button type="button" className="ob-x" title="Remove this role" onClick={() => team(ti, { roles: t.roles.filter((_, j) => j !== ri) })}><Icon name="x" size={12} /></button>
        </div>)}
        <div className="ob-addrole" data-own-enter><Icon name="plus" size={12} /><input value={role[ti] ?? ""} placeholder={`Add a role to ${t.name?.split(" ")[0] ?? "this"}'s team`} onChange={(e) => setRole({ ...role, [ti]: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addRole(ti); } }} onBlur={() => addRole(ti)} /></div>
      </div>)}
      {onRemove && <button type="button" className="ob-remove" onClick={onRemove}>Remove {d.name}</button>}
    </div>}
  </div>;
}
