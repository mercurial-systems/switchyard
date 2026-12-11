// Computer: where the company's agents browse the web and keep their files. It is a fenced space inside this app (its
// own browser with its own cookie jar, and one folder: the drive), not a second machine and nothing to deploy.
// Browser: one tab per agent that is browsing, drawn by the app itself; the founder watches, types an address, or closes it.
// Files: the drive (each agent's desk, the shared folder, imports, browser saves). Imports: what the founder brought in.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "../components/Icon";
import { archive, browser, drive, fmtBytes, hasComputer, openImport, useBrowser, useImports, type BrowserSettings, type BrowserTab, type DriveEntry, type DriveFile, type ExportDone } from "../lib/computer";
import { navigate, type Route } from "../lib/routes";
import { useSnapshot } from "../lib/store";
import "../settings.css";

const TABS = [{ id: "browser", label: "Browser", icon: "globe" }, { id: "files", label: "Files", icon: "folder" }, { id: "imports", label: "Imports", icon: "upload" }];
const host = (u: string) => { try { return new URL(u).host.replace(/^www\./, ""); } catch { return ""; } };
const ago = (ms: number) => { const s = Math.max(0, Math.round((Date.now() - ms) / 1000)); return s < 60 ? "now" : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d`; };
const OP: Record<string, string> = { open: "opened", search: "searched", read: "read", links: "looked over", click: "clicked on", type: "filled in", back: "went back on", forward: "went forward on", reload: "reloaded", shot: "pictured", pdf: "saved a PDF of", save: "saved", where: "checked", key: "pressed keys on", hover: "pointed at", scroll: "scrolled", wait: "waited on", upload: "attached a file on", download: "downloaded from", downloads: "checked downloads on", tabs: "listed tabs on", tab: "switched to", newtab: "opened a tab on", closetab: "closed a tab on", "download done": "downloaded", "download failed": "could not download", "download refused": "was refused a download from" };

export default function Computer({ route }: { route: Extract<Route, { name: "computer" }> }) {
  const tab = TABS.some((t) => t.id === route.tab) ? route.tab! : "browser";
  if (!hasComputer()) return <div className="sp"><div className="sp-col"><h1>Computer</h1><p className="sp-lede">The agents' browser and drive live in the desktop app.</p></div></div>;
  return <div className="pc">
    <div className="pc-top">
      <h1>Computer</h1>
      <nav>{TABS.map((t) => <button key={t.id} className={tab === t.id ? "on" : ""} onClick={() => navigate({ name: "computer", tab: t.id })}><Icon name={t.icon} size={15} />{t.label}</button>)}</nav>
      <span className="grow" />
      <ExportButton /><button className="sp-btn" onClick={() => openImport()}><Icon name="upload" size={15} />Import</button>
    </div>
    {tab === "browser" ? <Browser /> : tab === "files" ? <Files /> : <Imports />}
  </div>;
}

// ------------------------------------------------------------------ browser
const SETS: [keyof BrowserSettings, string, string][] = [
  ["downloads", "Downloads", "Agents may download files. They land in each agent's own downloads folder in the drive and are never run."],
  ["signIn", "Sign-ins", "Agents may type passwords and codes, so they can sign in to the accounts they are given."],
  ["payments", "Cards and keys", "Agents may type card numbers, bank details and wallet keys. Off unless you are sure."],
  ["localNetwork", "This computer's network", "Agents may open addresses on this computer and its private network."],
];
function Browser() {
  const st = useBrowser();
  const s = useSnapshot();
  const [sel, setSel] = useState<string | null>(null);
  const [addr, setAddr] = useState(""); const [err, setErr] = useState<string | null>(null); const [sets, setSets] = useState(false);
  const editing = useRef(false);
  const stage = useRef<HTMLDivElement>(null);
  const tabs = st?.tabs ?? [];
  const cur: BrowserTab | null = tabs.find((t) => t.id === sel) ?? tabs[0] ?? null;
  useEffect(() => { if (cur && !editing.current) setAddr(cur.url); if (!cur) setAddr(""); }, [cur?.id, cur?.url]); // eslint-disable-line react-hooks/exhaustive-deps

  // The page itself is drawn by the app over this box: report where the box is, and hide the page whenever something
  // of ours (a drawer, a dialog, the import sheet) is on top of it or this view goes away.
  useLayoutEffect(() => {
    const el = stage.current; let last = "";
    const report = () => {
      if (!el || !cur) { if (last !== "none") { last = "none"; void browser.show(null, null); } return; }
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      const covered = !top || !el.contains(top) || r.width < 40 || r.height < 40 || document.hidden;
      const key = covered ? "none" : `${cur.id}:${Math.round(r.left)}:${Math.round(r.top)}:${Math.round(r.width)}:${Math.round(r.height)}`;
      if (key === last) return; last = key;
      void browser.show(covered ? null : cur.id, covered ? null : { x: r.left, y: r.top, width: r.width, height: r.height });
    };
    report();
    const ro = new ResizeObserver(report); if (el) ro.observe(el);
    const t = window.setInterval(report, 250);
    window.addEventListener("resize", report);
    return () => { ro.disconnect(); window.clearInterval(t); window.removeEventListener("resize", report); void browser.show(null, null); };
  }, [cur?.id]);

  const go = async () => { setErr(null); editing.current = false; const r = await browser.go(cur?.owner === "founder" ? cur.id : null, addr).catch((e) => ({ ok: false, tab: "", error: (e as Error).message })); if (r.tab) setSel(r.tab); if (!r.ok) setErr(r.error ?? "The page did not open."); };
  const person = (t: BrowserTab) => s.roster.agents.find((a) => a.id === t.owner);

  return <div className="pc-browser">
    <div className="pc-tabs">
      {tabs.map((t) => <button key={t.id} className={`pc-tab ${cur?.id === t.id ? "on" : ""}`} onClick={() => setSel(t.id)} title={t.url}>
        <i style={{ background: t.color }} className={t.loading ? "load" : ""} />
        <span><b>{t.name}</b><em>{t.title || host(t.url) || "new tab"}</em></span>
        <span className="pc-x" role="button" title="Close this tab" onClick={(e) => { e.stopPropagation(); void browser.close(t.id); }}><Icon name="x" size={12} /></span>
      </button>)}
      <button className="pc-new" title="Open a new tab of your own" onClick={() => void browser.newTab().then((r) => setSel(r.tab))}><Icon name="plus" size={13} /></button>
      {!tabs.length && <span className="pc-none">No one is browsing</span>}
      <span className="grow" />
      <button className={`pc-gear ${sets ? "on" : ""}`} onClick={() => setSets((x) => !x)} title="What agents may do in their browser"><Icon name="settings" size={14} /><span>Browser settings</span></button>
      <label className="pc-switch" title="When off, agents cannot open pages. Your own tab still works."><span>Agents may browse</span>
        <button className={`cn-switch ${st?.enabled ? "on" : ""}`} onClick={() => void browser.enable(!st?.enabled)} aria-pressed={!!st?.enabled}><i /></button></label>
    </div>
    {sets && st?.settings && <div className="pc-sets">
      {SETS.map(([k, label, hint]) => <label key={k} title={hint}><button className={`cn-switch ${st.settings![k] ? "on" : ""}`} onClick={() => void browser.set(k, !st.settings![k])} aria-pressed={st.settings![k]}><i /></button><span><b>{label}</b><em>{hint}</em></span></label>)}
      <button className="sp-btn quiet" onClick={() => void browser.clear().then(() => setErr(null))} title="Clears every agent's cookies and site data. They will have to sign in again.">Sign every agent out</button>
    </div>}
    <div className="pc-bar">
      <button className="icon ghost" disabled={!cur?.canBack} onClick={() => cur && void browser.nav(cur.id, "back")} title="Back"><Icon name="back" size={15} /></button>
      <button className="icon ghost" disabled={!cur?.canForward} onClick={() => cur && void browser.nav(cur.id, "forward")} title="Forward"><Icon name="forward" size={15} /></button>
      <button className="icon ghost" disabled={!cur} onClick={() => cur && void browser.nav(cur.id, cur.loading ? "stop" : "reload")} title={cur?.loading ? "Stop" : "Reload"}><Icon name={cur?.loading ? "x" : "refresh"} size={15} /></button>
      <form onSubmit={(e) => { e.preventDefault(); void go(); }}>
        <Icon name={cur?.url.startsWith("https:") ? "lock" : "globe"} size={13} />
        <input value={addr} placeholder="Type an address or search to open your own tab" spellCheck={false} onFocus={(e) => { editing.current = true; e.currentTarget.select(); }} onBlur={() => { editing.current = false; }} onChange={(e) => setAddr(e.target.value)} />
      </form>
      {cur && cur.owner !== "founder" && <span className="pc-who" style={{ borderColor: cur.color }}>{person(cur)?.name ?? cur.name} is driving{cur.lastOp ? ` · ${ago(cur.lastOp.at)}` : ""}</span>}
    </div>
    {err && <div className="sp-err pc-err">{err}</div>}
    <div className="pc-stage" ref={stage}>
      {!cur && <div className="pc-empty">
        <Icon name="globe" size={30} />
        <b>The agents' browser</b>
        <p>A full browser for your agents. Each one has a profile of their own, with their own sign-ins and tabs, kept between runs and apart from your real browser. They click, type, sign in, download into the company drive and attach files from it, and you can watch any tab or take it over.</p>
        <p>Card numbers, wallet keys and this computer's own network stay closed to agents until you open them in Browser settings. Nothing an agent downloads is ever run.</p>
        <p>Type an address above to open a tab of your own.</p>
      </div>}
    </div>
    {st?.downloads && st.downloads.length > 0 && <div className="pc-log pc-dl"><Icon name="download" size={13} />{st.downloads.slice(0, 5).map((d) => <button key={d.id} onClick={() => void drive.reveal(d.rel)} title={`${d.name} · saved in the drive at ${d.rel}. Click to show it in Finder.`}><b>{d.name}</b> {d.state === "downloading" ? `${fmtBytes(d.bytes)}${d.total ? ` of ${fmtBytes(d.total)}` : ""}…` : d.state === "done" ? fmtBytes(d.bytes) : d.state} <em>{s.roster.agents.find((a) => a.id === d.owner)?.name ?? (d.owner === "founder" ? "you" : d.owner)}</em></button>)}</div>}
    {st && st.log.length > 0 && <div className="pc-log">{st.log.slice(0, 6).map((l, i) => <span key={i}><b>{l.name}</b> {OP[l.op] ?? l.op} {host(l.url) || "a page"} <em>{ago(Date.parse(l.ts))}</em></span>)}</div>}
  </div>;
}

// ------------------------------------------------------------------ files
const PLACES: Record<string, string> = { desks: "Each agent's own files", shared: "Files every agent may write", imports: "What you brought in", browser: "Pictures and pages the browser saved" };
function Files() {
  const [path, setPath] = useState(""); const [list, setList] = useState<DriveEntry[] | null>(null); const [file, setFile] = useState<DriveFile | null>(null);
  const [usage, setUsage] = useState<{ files: number; bytes: number; root: string } | null>(null); const [err, setErr] = useState<string | null>(null);
  const s = useSnapshot();
  useEffect(() => { let live = true; setErr(null); drive.list(path).then((r) => { if (live) setList(r.entries); }, (e) => { if (live) { setList([]); setErr((e as Error).message); } }); return () => { live = false; }; }, [path]);
  useEffect(() => { void drive.usage().then(setUsage, () => {}); }, []);
  const open = (e: DriveEntry) => { if (e.dir) { setPath(e.path); setFile(null); } else drive.open(e.path).then(setFile, (x) => setErr((x as Error).message)); };
  const parts = path ? path.split("/") : [];
  const label = (e: DriveEntry) => (parts[0] === "desks" && parts.length === 1 ? s.roster.agents.find((a) => a.id === e.name)?.name ?? e.name : e.name);
  return <div className="pc-files">
    <div className="pc-crumbs">
      <button onClick={() => { setPath(""); setFile(null); }}><Icon name="computer" size={14} />Drive</button>
      {parts.map((p, i) => <button key={i} onClick={() => { setPath(parts.slice(0, i + 1).join("/")); setFile(null); }}><Icon name="chevron" size={11} />{i === 1 && parts[0] === "desks" ? s.roster.agents.find((a) => a.id === p)?.name ?? p : p}</button>)}
      <span className="grow" />
      {usage && <span className="pc-usage">{usage.files.toLocaleString()} files · {fmtBytes(usage.bytes)}</span>}
      <button className="sp-btn quiet" onClick={() => void drive.reveal(path)} title={usage?.root}>Show in Finder</button>
    </div>
    {err && <div className="sp-err">{err}</div>}
    <div className="pc-split">
      <div className="pc-list">
        {list === null ? <div className="empty">Reading the drive…</div> : !list.length ? <div className="pc-empty small"><Icon name="folder" size={24} /><b>{path ? "Empty" : "The drive is empty"}</b><p>{path ? "Nothing here yet." : "Agents write here as they work, and what you import lands here."}</p></div>
          : list.map((e) => <button key={e.path} className={`pc-file ${file?.path === e.path ? "on" : ""}`} onClick={() => open(e)}>
            <Icon name={e.dir ? "folder" : e.kind === "image" ? "image" : "file"} size={16} />
            <span><b>{label(e)}</b>{!path && PLACES[e.name] && <em>{PLACES[e.name]}</em>}</span>
            <i>{e.dir ? "" : fmtBytes(e.size ?? 0)}</i><i>{ago(e.mtime)}</i>
          </button>)}
      </div>
      <div className="pc-view">
        {!file ? <div className="pc-empty small"><Icon name="file" size={24} /><p>Choose a file to look at it.</p></div>
          : <><div className="pc-view-h"><b>{file.path.split("/").pop()}</b><span>{fmtBytes(file.size)}</span><span className="grow" /><button className="sp-btn quiet" onClick={() => void drive.reveal(file.path)}>Show in Finder</button></div>
            {file.kind === "image" ? <div className="pc-img"><img src={file.data} alt="" /></div> : file.kind === "text" ? <pre>{file.text}{file.cut ? "\n… (the rest is not shown)" : ""}</pre> : <div className="pc-empty small"><p>This kind of file opens in its own app. Use Show in Finder.</p></div>}</>}
      </div>
    </div>
  </div>;
}

// ------------------------------------------------------------------ imports
function Imports() {
  const rows = useImports();
  return <div className="sp pc-imports"><div className="sp-col wide">
    <p className="sp-lede">Everything you brought in. Each import is checked on the way in: nothing is run, and programs, keys and unsafe archives are left out. Open one to see what was taken and to hand it to the team.</p>
    {!rows.length ? <button className="im-drop" onClick={() => openImport()}><Icon name="upload" size={26} /><b>Import your first files</b><span>Documents, spreadsheets, pictures, folders, a zip, or a GitHub repository. Or drop them anywhere in this window.</span></button>
      : <div className="sp-group">{rows.map((r) => <button key={r.id} className="pc-import" onClick={() => openImport({ id: r.id })}>
        <span className="sp-ico"><Icon name="archive" size={17} /></span>
        <span className="sp-t"><b>{r.name}</b><span>{r.files} {r.files === 1 ? "file" : "files"} · {fmtBytes(r.bytes)} · {new Date(r.at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}{r.skipped ? ` · ${r.skipped} left out` : ""}</span></span>
        {r.applied ? <span className="sp-tag on">handed out · {r.applied.tasks.length} {r.applied.tasks.length === 1 ? "task" : "tasks"}</span> : <span className="sp-tag warn">not handed out yet</span>}
        <Icon name="chevron" size={14} />
      </button>)}</div>}
  </div></div>;
}

// The whole company in one file (File > Export Company… does the same): for a backup, a clean install or another computer.
function ExportButton() {
  const [busy, setBusy] = useState(false); const [done, setDone] = useState<ExportDone | null>(null); const [err, setErr] = useState<string | null>(null);
  const run = async () => { setBusy(true); setErr(null); setDone(null); try { setDone(await archive.export()); } catch (e) { setErr((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "")); } setBusy(false); };
  return <>
    {err && <span className="pc-export-note bad" title={err}>The export did not finish: {err}</span>}
    {done && <button className="pc-export-note" onClick={() => void archive.reveal(done.file)} title={done.file}>Exported {done.files.toLocaleString()} files ({fmtBytes(done.bytes)}) · Show in Finder</button>}
    <button className="sp-btn quiet" disabled={busy} onClick={() => void run()} title="Save the whole company (departments, agents, the record, files) as one zip. A new Switchyard restores it from its first screen."><Icon name="download" size={14} />{busy ? "Exporting…" : "Export company"}</button>
  </>;
}
