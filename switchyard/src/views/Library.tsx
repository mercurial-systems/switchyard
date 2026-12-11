// Library: the company's shared knowledge, read through main's switchyard:listDir / switchyard:readFile (SWITCHYARD_HOME only,
// text files only, secret-looking paths refused). Left: the shelves and a filter box; right: the document, Markdown
// rendered (relative links stay in the Library).
import { useEffect, useMemo, useState } from "react";
import { Button, Empty, Icon, Markdown, Panel, Time, ViewHead } from "../components";
import { api } from "../lib/api";
import { navigate } from "../lib/routes";
import { useSnapshot } from "../lib/store";
import type { FileContent } from "../lib/types";

type Entry = { path: string; label: string; missing?: boolean };
type Shelf = { id: string; title: string; entries: Entry[]; error?: string };
const TEXT = /\.(md|markdown|txt|json|jsonl)$/i;
const DEFAULT = "OPERATING-MODEL.md";

/** Text files under `dir` (relative to SWITCHYARD_HOME), labelled relative to it, `depth` folders deep. */
async function walk(dir: string, depth: number, root = dir): Promise<Entry[]> {
  const out: Entry[] = [];
  for (const e of await api.listDir(dir)) {
    if (e.dir) { if (depth > 1) out.push(...(await walk(e.path, depth - 1, root))); }
    else if (TEXT.test(e.name)) out.push({ path: e.path, label: e.path.slice(root.length + 1) });
  }
  return out;
}
const shelf = async (id: string, title: string, f: () => Promise<Entry[]>): Promise<Shelf> => {
  try { return { id, title, entries: await f() }; } catch (e) { return { id, title, entries: [], error: (e as Error).message }; }
};

/** The founder's own file: founder/FOUNDER.md in a company made at setup, ceo/CEO.md in an older folder. */
const founderFile = (dir?: string) => (dir === "founder" ? { path: "founder/FOUNDER.md", label: "founder/FOUNDER.md — the founder" } : { path: `${dir ?? "ceo"}/CEO.md`, label: `${dir ?? "ceo"}/CEO.md — the founder's office` });
export default function Library({ path }: { path?: string }) {
  const s = useSnapshot();
  const current = (path || DEFAULT).replace(/^\.\//, "");
  const [shelves, setShelves] = useState<Shelf[] | null>(null);
  const [q, setQ] = useState("");
  const depts = s.roster.departments;

  useEffect(() => {
    let live = true;
    void (async () => {
    const hasInventory = await api.listDir("").then((es) => es.some((e) => e.dir && e.name === "inventory"), () => false);
    if (!live) return;
    void Promise.all([
      shelf("model", "Operating model", async () => [{ path: "OPERATING-MODEL.md", label: "OPERATING-MODEL.md" }, founderFile(s.roster.ceo.dir)]),
      shelf("company", "Company", () => walk("company", 3)),
      shelf("org", "Org", async () => (await walk("org", 1)).sort((a, b) => Number(b.label.endsWith(".md")) - Number(a.label.endsWith(".md")))),
      // only a company that keeps a source inventory has this shelf
      ...(!hasInventory ? [] : [shelf("inventory", "Inventory", async () => (await walk("inventory", 2)).sort((a, b) => Number(b.label === "00-INDEX.md") - Number(a.label === "00-INDEX.md")))]),
      shelf("charters", "Department charters", async () => {
        // only list folders that exist (main logs every refused listDir)
        const made = new Set((await api.listDir("departments").catch(() => [])).filter((e) => e.dir).map((e) => e.path));
        return Promise.all(depts.map(async (d) => {
          const has = made.has(d.dir) && (await api.listDir(d.dir).then((es) => es.some((e) => e.name === "DEPARTMENT.md"), () => false));
          return { path: `${d.dir}/DEPARTMENT.md`, label: d.name, missing: !has };
        }));
      }),
    ]).then((xs) => { if (live) setShelves(xs); });
    })();
    return () => { live = false; };
  }, [depts]);

  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const match = (...hay: string[]) => { const h = hay.join(" ").toLowerCase(); return words.every((w) => h.includes(w)); };

  const renderShelf = (sh: Shelf) => {
    const es = sh.entries.filter((e) => match(e.label, e.path));
    if (words.length && !es.length) return null;
    return <div key={sh.id} className="col gap-s">
      <span className="label">{sh.title} <span className="mono" style={{ letterSpacing: 0 }}>· {es.length}</span></span>
      {sh.error && <span className="small c-nogo">{sh.error}</span>}
      <div className="col" style={{ gap: 1 }}>{es.map((e) => <a key={e.path} href="#" className="vb-line click" style={{ padding: "3px 8px", ...(e.path === current ? { background: "var(--ink-4)" } : {}) }}
        onClick={(ev) => { ev.preventDefault(); navigate({ name: "library", path: e.path }); }} title={e.missing ? `${e.path} has not been written yet` : e.path}>
        <Icon name="file" size={13} /><span className="t" style={{ color: e.missing ? "var(--fg-2)" : undefined }}>{e.label}</span>{e.missing && <span className="m">not yet</span>}
      </a>)}</div>
    </div>;
  };

  return <div className="view">
    <ViewHead title="Library" sub="Company knowledge, the inventory, the operating model, the org and every department charter" />
    <div className="split" style={{ alignItems: "start" }}>
      <div style={{ position: "sticky", top: 0, maxHeight: "calc(100vh / var(--z) - 120px)", overflow: "auto", borderRadius: "var(--radius)" }}><Panel className="tight">
        <div className="col gap-m">
          <div className="row nowrap" style={{ position: "relative" }}>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter documents…" style={{ width: "100%", paddingLeft: 28 }} onKeyDown={(e) => { if (e.key === "Escape") setQ(""); }} />
            <span style={{ position: "absolute", left: 8, top: 7, color: "var(--fg-2)", display: "flex" }}><Icon name="search" size={14} /></span>
          </div>
          {!shelves ? <Empty>Reading the shelves…</Empty> : <>
            {shelves.filter((sh) => ["model", "company", "org"].includes(sh.id)).map(renderShelf)}
            {shelves.filter((sh) => !["model", "company", "org"].includes(sh.id)).map(renderShelf)}
            {words.length > 0 && shelves.every((sh) => !sh.entries.some((e) => match(e.label, e.path))) && <Empty>No document matches “{q}”.</Empty>}
          </>}
        </div>
      </Panel></div>
      <Viewer path={current} />
    </div>
  </div>;
}

function Viewer({ path }: { path: string }) {
  const [file, setFile] = useState<FileContent | null>(null); const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true; setErr(null);
    api.readFile(path).then((f) => { if (live) setFile(f); }, (e) => { if (live) { setFile(null); setErr((e as Error).message); } });
    return () => { live = false; };
  }, [path]);
  const body = useMemo(() => {
    if (!file) return null;
    if (/\.json$/i.test(file.path)) { try { return <pre style={{ maxHeight: "none" }}>{JSON.stringify(JSON.parse(file.text), null, 2)}</pre>; } catch { /* show as text */ } }
    if (/\.(json|jsonl|txt)$/i.test(file.path)) return <pre style={{ maxHeight: "none" }}>{file.text}</pre>;
    return <Markdown text={file.text} base={file.path} />;
  }, [file]);
  const reveal = () => api.openPath(file?.path ?? path);
  return <Panel title={<span className="ellipsis" style={{ textTransform: "none", letterSpacing: 0, fontFamily: "var(--mono)", fontSize: 11.5, color: "var(--fg-1)", fontWeight: 400 }}>{file?.path ?? path}</span>}
    right={<>{file && <span>{(file.size / 1024).toFixed(1)} KB · <Time ts={file.mtime} /></span>}<Button small icon="folder" title="reveal in Finder" onClick={reveal}>Reveal</Button></>}>
    {err ? <div className="banner caution"><span className="dot caution" /><div className="txt">{err}{/not found/i.test(err) && /DEPARTMENT\.md$/.test(path) ? " (this department's charter has not been written yet)" : ""}</div></div>
      : !file ? <Empty>Opening…</Empty> : body}
  </Panel>;
}
