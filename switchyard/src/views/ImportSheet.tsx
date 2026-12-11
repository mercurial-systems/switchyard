// The import sheet: what the founder brings in (files, folders, a zip, a GitHub repository), what was taken and what
// was left out, and what Switchyard proposes to do with it: add the agents it found, hand each department its files as
// tasks, and create the departments nobody covers yet. Nothing happens until the founder presses the button.
import { useEffect, useRef, useState } from "react";
import { Icon } from "../components/Icon";
import { closeImport, fmtBytes, intake, openImport, useImportSheet, type Applied, type ImportView, archive, type ExportView, type Restored, type RestoreTarget } from "../lib/computer";
import { navigate, openTask } from "../lib/routes";
import { useSnapshot } from "../lib/store";
import "../settings.css";

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const KIND_ICON: Record<string, string> = { image: "image", sheet: "task", doc: "file", code: "code", text: "file", media: "play", other: "file" };

export function ImportSheet() {
  const sh = useImportSheet();
  const s = useSnapshot();
  const [view, setView] = useState<ImportView | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [repo, setRepo] = useState("");
  const [done, setDone] = useState<Applied | null>(null);
  const [agents, setAgents] = useState<Record<string, { on: boolean; department: string | null }>>({});
  const [depts, setDepts] = useState<Record<string, boolean>>({});
  const [create, setCreate] = useState<Record<string, boolean>>({});
  const [showSkipped, setShowSkipped] = useState(false);
  const seq = useRef(0);
  // A whole exported company is not material for this one: the same sheet turns into the restore screen for it.
  const [exp, setExp] = useState<ExportView | null>(null);
  const clean = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
  const lookAt = async (file: string) => { setErr(null); setBusy("Reading the export…"); try { setExp(await archive.inspect(file)); } catch (e) { setErr(clean(e)); } setBusy(null); };

  const take = (v: ImportView) => {
    setView(v); setDone(v.applied);
    setAgents(Object.fromEntries((v.plan?.agents ?? []).map((a) => [a.key, { on: true, department: a.department }])));
    setDepts(Object.fromEntries((v.plan?.departments ?? []).map((d) => [d.id, true])));
    setCreate(Object.fromEntries((v.plan?.suggest ?? []).map((d) => [d.key, d.files.length >= 2 || d.smart])));
  };
  const run = async (what: string, f: () => Promise<ImportView>) => {
    const n = ++seq.current; setErr(null); setBusy(what);
    try { const v = await f(); if (n === seq.current) take(v); } catch (e) { if (n === seq.current) setErr((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "")); }
    if (n === seq.current) setBusy(null);
  };
  useEffect(() => {
    if (!sh.open) { setView(null); setDone(null); setErr(null); setBusy(null); setRepo(""); setShowSkipped(false); setExp(null); seq.current++; return; }
    if (sh.restore) { void archive.pick().then((f) => (f ? lookAt(f) : closeImport()), () => closeImport()); return; }
    if (sh.paths?.length === 1 && /\.zip$/i.test(sh.paths[0])) { const one = sh.paths[0]; void archive.inspect(one).then((v) => setExp(v), () => run("Checking what you brought in…", () => intake.stage([one]))); return; }
    if (sh.paths?.length) void run("Checking what you brought in…", () => intake.stage(sh.paths!));
    else if (sh.id) void run("Opening…", () => intake.show(sh.id!));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sh.open, sh.paths, sh.id, sh.restore]);
  useEffect(() => { if (!sh.open) return; const k = (e: KeyboardEvent) => { if (e.key === "Escape") closeImport(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [sh.open]);
  // devtools / smoke: window.__import.open({ paths: [...] }) (renderer only)
  (window as unknown as { __import?: unknown }).__import = { open: openImport };
  if (!sh.open) return null;
  if (exp) return <div className="im-veil" onMouseDown={(e) => { if (e.target === e.currentTarget) closeImport(); }}><RestorePanel exp={exp} /></div>;

  const pick = async () => { const paths = await intake.pick().catch(() => []); if (paths.length) openImport({ paths }); };
  const p = view?.plan;
  const picked = { agents: Object.entries(agents).filter(([, v]) => v.on).length, depts: Object.values(depts).filter(Boolean).length, create: Object.values(create).filter(Boolean).length };
  const nothing = !picked.agents && !picked.depts && !picked.create;
  const apply = async () => {
    if (!view) return; setErr(null); setBusy("Setting it up…");
    try { setDone(await intake.apply({ id: view.id, agents: Object.entries(agents).filter(([, v]) => v.on).map(([key, v]) => ({ key, department: v.department })), departments: Object.keys(depts).filter((k) => depts[k]), create: Object.keys(create).filter((k) => create[k]) })); }
    catch (e) { setErr((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "")); }
    setBusy(null);
  };
  const deptName = (id: string | null) => s.roster.departments.find((d) => d.id === id)?.name ?? id ?? "";

  return <div className="im-veil" onMouseDown={(e) => { if (e.target === e.currentTarget) closeImport(); }}>
    <div className="im-sheet sp" role="dialog" aria-label="Import">
      <header>
        <span className="sp-ico"><Icon name="upload" size={18} /></span>
        <div><h2>{view ? view.name : "Import"}</h2>
          <p>{view ? `${plural(view.files.length, "file")} taken in · ${fmtBytes(view.bytes)}${view.skipped.length ? ` · ${view.skipped.length} left out` : ""}` : "Bring in documents, pictures, spreadsheets, whole folders, a zip, or a GitHub repository. Nothing is ever run."}</p></div>
        <button className="cn-x" onClick={closeImport} title="Close"><Icon name="x" size={16} /></button>
      </header>

      {err && <div className="sp-err">{err}</div>}
      {busy && <div className="im-busy"><i />{busy}</div>}

      {!view && !busy && <>
        <button className="im-drop" onClick={() => void pick()}>
          <Icon name="upload" size={26} />
          <b>Drop files, folders or a zip anywhere in this window</b>
          <span>or click to choose them</span>
        </button>
        <button className="im-restore" onClick={() => openImport({ restore: true })}><Icon name="archive" size={16} /><span><b>Restore a whole company from an export</b><em>A Switchyard export zip brings back a company with every department, agent, task and file.</em></span></button>
        <div className="im-repo">
          <span className="sp-ico"><Icon name="github" size={17} /></span>
          <input className="sp-in mono" placeholder="github.com/owner/repository" value={repo} onChange={(e) => setRepo(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && repo.trim()) void run("Reading the repository…", () => intake.github(repo)); }} />
          <button className="sp-btn" disabled={!repo.trim()} onClick={() => void run("Reading the repository…", () => intake.github(repo))}>Read it</button>
        </div>
        <p className="sp-note">What is safe to take: documents, text, spreadsheets, pictures, code as text. What is always left out: programs and installers, archives inside archives, keys and secrets, links that point elsewhere, and any zip built to unpack into far more than it holds. A repository's documents are read; its code is not copied.</p>
      </>}

      {view && !busy && <>
        {view.skipped.length > 0 && <div className="im-skip">
          <button className="sp-btn quiet" onClick={() => setShowSkipped(!showSkipped)}><Icon name="shield" size={15} />{plural(view.skipped.length, "item")} left out for safety or size <Icon name={showSkipped ? "down" : "chevron"} size={13} /></button>
          {showSkipped && <ul>{view.skipped.slice(0, 80).map((x, i) => <li key={i}><code>{x.path}</code><span>{x.reason}</span></li>)}</ul>}
        </div>}

        {view.files.length === 0 && <div className="empty">Nothing in it could be taken in.</div>}

        {!p && view.files.length > 0 && <div className="im-sec">
          <h3>Kept in the drive</h3>
          <p className="sp-note">{view.functions?.length ? `These files cover ${view.functions.map((f) => f.name).join(", ")}. When the company is set up, each department picks up its own.` : "The files are in the company drive, ready for when the company is set up."}</p>
        </div>}

        {p && !done && <>
          {p.agents.length > 0 && <div className="im-sec">
            <h3>{p.agents.length === 1 ? "An agent was found" : `${p.agents.length} agents were found`}</h3>
            <p className="sp-note">Each becomes a member of the team with this persona. Their files come along as reference; code in them is kept as text and never run.</p>
            {p.agents.map((a) => { const v = agents[a.key] ?? { on: false, department: a.department }; return <label key={a.key} className={`im-row ${v.on ? "on" : ""}`}>
              <input type="checkbox" checked={v.on} onChange={(e) => setAgents({ ...agents, [a.key]: { ...v, on: e.target.checked } })} />
              <span className="sp-ico"><Icon name="agent" size={17} /></span>
              <span className="im-t"><b>{a.name}{a.title && <em>{a.title}</em>}</b><span>{a.persona.replace(/\s+/g, " ").slice(0, 150)}</span></span>
              <select className="sp-in" value={v.department ?? ""} onClick={(e) => e.preventDefault()} onChange={(e) => setAgents({ ...agents, [a.key]: { ...v, department: e.target.value } })}>
                {s.roster.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </label>; })}
          </div>}

          {p.departments.length > 0 && <div className="im-sec">
            <h3>Hand the work to its departments</h3>
            <p className="sp-note">Each department's executive gets its files as a task, reads them, and turns them into owned work for the team.</p>
            {p.departments.map((d) => <label key={d.id} className={`im-row ${depts[d.id] ? "on" : ""}`}>
              <input type="checkbox" checked={!!depts[d.id]} onChange={(e) => setDepts({ ...depts, [d.id]: e.target.checked })} />
              <span className="sp-ico"><Icon name="building" size={17} /></span>
              <span className="im-t"><b>{d.name}<em>{plural(d.files.length, "file")}</em></b>
                <span>{d.tasks.length === 1 ? d.tasks[0].title : d.tasks.map((t) => t.title).join(" · ")}</span>
                <span className="im-files">{d.files.slice(0, 6).map((f) => f.split("/").pop()).join(", ")}{d.files.length > 6 ? ` and ${d.files.length - 6} more` : ""}</span></span>
            </label>)}
          </div>}

          {p.suggest.length > 0 && <div className="im-sec">
            <h3>Departments this work needs</h3>
            <p className="sp-note">No department covers these files yet. Creating one adds its executive and managers; each manager then hires the people the work needs.</p>
            {p.suggest.map((d) => <label key={d.key} className={`im-row ${create[d.key] ? "on" : ""}`}>
              <input type="checkbox" checked={!!create[d.key]} onChange={(e) => setCreate({ ...create, [d.key]: e.target.checked })} />
              <span className="sp-ico"><Icon name="plus" size={17} /></span>
              <span className="im-t"><b>{d.name}<em>{plural(d.files.length, "file")}</em></b><span>{d.mission}</span>
                <span className="im-files">{d.lead}{d.teams.length ? ` · ${d.teams.map((t) => t.title).join(", ")}` : ""}</span></span>
            </label>)}
          </div>}

          {p.unsorted.length > 0 && <p className="sp-note"><b>{plural(p.unsorted.length, "file")}</b> {p.suggest.length ? "belong to no department today" : "matched no department"}: {p.unsorted.slice(0, 5).map((f) => f.split("/").pop()).join(", ")}{p.unsorted.length > 5 ? "…" : ""}. They stay in the drive{p.suggest.some((x) => create[x.key]) ? " and go to the new departments you create" : ""}.</p>}
          {!p.agents.length && !p.departments.length && !p.suggest.length && view.files.length > 0 && <p className="sp-note">The files are in the company drive. Nothing in them matched a department by name or content; the assistant can read them more closely.</p>}

          <footer>
            <button className="sp-btn primary" disabled={nothing} onClick={() => void apply()}>{nothing ? "Nothing chosen" : "Set it up"}</button>
            <button className="sp-btn" onClick={() => void run("The assistant is reading the files…", () => intake.think(view.id))} title="Asks your signed-in Claude to read the file list and sort it more closely">{p.smart ? "Ask the assistant again" : "Have the assistant sort it"}</button>
            <span className="grow" />
            <button className="sp-btn quiet" onClick={closeImport}>Just keep the files</button>
          </footer>
        </>}

        {done && <div className="im-sec">
          <h3>Done</h3>
          {done.departments.map((d) => <button key={d.id} className="im-done" onClick={() => { closeImport(); navigate({ name: "dept", id: d.id }); }}><Icon name="building" size={15} /><b>{d.name}</b> created with {plural(d.people, "person").replace("persons", "people")}<Icon name="chevron" size={13} /></button>)}
          {done.agents.map((a) => <button key={a.id} className="im-done" onClick={() => { closeImport(); navigate({ name: "agent", id: a.id }); }}><Icon name="agent" size={15} /><b>{a.name}</b> joined {a.department}, reporting to {a.boss}<Icon name="chevron" size={13} /></button>)}
          {done.tasks.map((t) => <button key={t.id} className="im-done" onClick={() => { closeImport(); openTask(t.id); }}><Icon name="review" size={15} /><b>{deptName(t.department)}</b> {t.title}<Icon name="chevron" size={13} /></button>)}
          {done.errors.map((e, i) => <div key={i} className="sp-err">{e}</div>)}
          {!done.departments.length && !done.agents.length && !done.tasks.length && !done.errors.length && <p className="sp-note">Nothing was set up.</p>}
          <p className="sp-note">{s.settings.autonomyPaused ? "Everything is stopped right now, so the tasks wait. They start when you resume or start one yourself." : "The tasks are in each department's queue."} The files stay in the company drive.</p>
          <footer><button className="sp-btn primary" onClick={closeImport}>Close</button><button className="sp-btn" onClick={() => { closeImport(); navigate({ name: "computer", tab: "files" }); }}>Open the drive</button></footer>
        </div>}

        {view.files.length > 0 && <details className="im-list"><summary>{plural(view.files.length, "file")}</summary>
          <ul>{view.files.slice(0, 300).map((f) => <li key={f.path}><Icon name={KIND_ICON[f.kind] ?? "file"} size={13} /><code>{f.path}</code><span>{fmtBytes(f.size)}</span></li>)}</ul>
        </details>}
      </>}
    </div>
  </div>;
}

/** Window-wide drop target: dropping files anywhere opens the import sheet with them. */
export function DropToImport() {
  const [over, setOver] = useState(false);
  useEffect(() => {
    let depth = 0;
    const has = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
    const enter = (e: DragEvent) => { if (!has(e)) return; depth++; setOver(true); };
    const leave = (e: DragEvent) => { if (!has(e)) return; depth = Math.max(0, depth - 1); if (!depth) setOver(false); };
    const overH = (e: DragEvent) => { if (has(e)) { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = "copy"; } };
    const drop = (e: DragEvent) => {
      if (!has(e)) return; e.preventDefault(); depth = 0; setOver(false);
      const paths = Array.from(e.dataTransfer?.files ?? []).map((f) => intake.pathFor(f)).filter(Boolean);
      if (paths.length) openImport({ paths });
    };
    window.addEventListener("dragenter", enter); window.addEventListener("dragleave", leave); window.addEventListener("dragover", overH); window.addEventListener("drop", drop);
    return () => { window.removeEventListener("dragenter", enter); window.removeEventListener("dragleave", leave); window.removeEventListener("dragover", overH); window.removeEventListener("drop", drop); };
  }, []);
  if (!over) return null;
  return <div className="im-over"><div><Icon name="upload" size={34} /><b>Drop to import</b><span>Files, folders or a zip. Nothing is run; programs and keys are left out.</span></div></div>;
}

/** Restore a whole company from its export while another company is open (File > Restore Company from Export…). */
function RestorePanel({ exp }: { exp: ExportView }) {
  const ok = exp.targets.filter((t) => t.ok || t.id === "replace");
  const [target, setTarget] = useState<RestoreTarget["id"]>((ok.find((t) => t.id === "origin") ?? ok.find((t) => t.id === "beside") ?? ok.find((t) => t.id === "here") ?? ok[0])?.id ?? "replace");
  const [history, setHistory] = useState(exp.history && !exp.current?.hasRuns);
  const [sure, setSure] = useState(false); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null); const [done, setDone] = useState<Restored | null>(null);
  const cur = exp.current?.company || "the company that is open"; const name = exp.summary.company || "the company";
  const t = exp.targets.find((x) => x.id === target);
  const go = async () => {
    setErr(null); setBusy(true);
    try { setDone(await archive.restore(exp.file, target, { confirm: target === "replace" && sure, history })); }
    catch (e) { setErr((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "")); }
    setBusy(false);
  };
  const LABEL: Record<RestoreTarget["id"], [string, string]> = {
    origin: ["Where it was", `The folder ${name} lived in, so every path inside it still points at the right place. ${exp.current ? `${cur} stays untouched where it is.` : ""}`],
    beside: [`In a folder of its own, beside ${cur}`, `${cur} stays untouched where it is. Switchyard switches to ${name}, and File > Open Company… switches back.`],
    here: ["This Switchyard's own folder", "A new folder. Mentions of the old folder inside the company are pointed at the new one."],
    replace: [`In place of ${cur}`, `First ${cur} is exported whole to your Documents folder and its files are moved to a folder next to this one. Nothing is deleted. Then ${name} takes its place.`],
  };
  return <div className="im-sheet sp" role="dialog" aria-label="Restore a company">
    <header>
      <span className="sp-ico"><Icon name="archive" size={18} /></span>
      <div><h2>{done ? `${name} is back` : `Restore ${name}`}</h2>
        <p>{done ? (done.relaunch ? "Switchyard is reopening on it now." : "Everything is in place.") : `Exported ${new Date(exp.createdAt).toLocaleString(undefined, { dateStyle: "long", timeStyle: "short" })} · ${exp.summary.departments} departments · ${exp.summary.agents} agents · ${exp.summary.events.toLocaleString()} entries on the record · ${exp.files.toLocaleString()} files (${fmtBytes(exp.bytes)})`}</p></div>
      <button className="cn-x" onClick={closeImport} title="Close"><Icon name="x" size={16} /></button>
    </header>
    {err && <div className="sp-err">{err}</div>}
    {exp.problems.map((x) => <div className="sp-err" key={x}>{x}</div>)}
    {busy && <div className="im-busy"><i />{target === "replace" ? `Exporting ${cur}, then restoring ${name}…` : `Restoring ${name}…`}</div>}
    {!done && !busy && <>
      <p className="sp-note">Every file is checked against the export's own list before anything is written, nothing in it is run, and nothing starts working until you press Resume.{exp.current ? ` ${cur} is open in this window now, so choose where ${name} goes.` : ""}</p>
      <div className="im-where">
        {exp.targets.map((x) => <button key={x.id} className={`${target === x.id ? "on" : ""} ${x.id === "replace" ? "warn" : ""}`} disabled={!x.ok} onClick={() => { setTarget(x.id); setSure(false); }}>
          <b>{LABEL[x.id][0]}</b><code>{x.pretty}</code><span>{x.ok ? LABEL[x.id][1] : x.why}</span>
        </button>)}
      </div>
      {exp.history && exp.current && <label className="im-sure"><input type="checkbox" checked={history} onChange={(e) => setHistory(e.target.checked)} /><span>Bring back {name}'s session history too, so its agents pick up where they left off. The session history this install has now is set aside, not deleted.{exp.current.hasRuns ? ` ${cur} has work on record, so this is off unless you turn it on.` : ""}</span></label>}
      {target === "replace" && <label className="im-sure"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} /><span>Yes, put {name} in place of {cur}. {cur} is exported and moved aside first.</span></label>}
      <div className="im-acts">
        <button className="sp-btn quiet" onClick={closeImport}>Cancel</button>
        <button className="sp-btn primary" disabled={!t?.ok || exp.problems.length > 0 || (target === "replace" && !sure)} onClick={() => void go()}>Restore {name}</button>
      </div>
    </>}
    {done && <div className="im-done">
      <p className="sp-note">{done.written.toLocaleString()} files written to {done.pretty}{done.repointedFiles ? `; ${done.repointedFiles} files had the old folder's path pointed at the new one` : ""}.</p>
      {done.notes.map((n) => <p className="sp-note" key={n}>{n}</p>)}
      {!done.relaunch && <div className="im-acts"><span /><button className="sp-btn primary" onClick={() => { closeImport(); window.location.reload(); }}>Open {name}</button></div>}
    </div>}
  </div>;
}
