import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { AtSign, GitBranch } from "lucide-react";
import { Icon } from "../components/Icon";
import { code } from "./api";
import "./inspector.css";

type Tab = "files" | "changes";
type FileRef = { path: string; line?: number };
type Props = {
  projectId: string;
  onAttach: (path: string) => void;
  onBrowse: (path: string) => void;
  onClose: () => void;
  tab: Tab;
  revision: number;
  target?: { path?: string; seq: number };
};
type Change = Awaited<ReturnType<typeof code.changes>>["files"][number];

// Ignore superseded requests, and keep the last result visible during refresh.
// Debouncing before calling the bridge also avoids double scans in Strict Mode.
function useRead<T>(key: string, revision: number, read: () => Promise<T>, delay = 0) {
  const [state, set] = useState<{ key: string; data?: T; error?: string }>();
  useEffect(() => {
    let disposed = false;
    const timer = setTimeout(async () => {
      try {
        const data = await read();
        if (!disposed) set({ key, data });
      } catch (e) {
        if (!disposed) set({ key, error: e instanceof Error ? e.message : String(e) });
      }
    }, delay);
    return () => { disposed = true; clearTimeout(timer); };
  }, [key, revision, delay]);
  return state?.key === key ? state : undefined;
}

const statuses: Record<string, string> = {
  A: "Added", M: "Modified", D: "Deleted", R: "Renamed", U: "Conflict", "?": "Untracked",
};
function Status({ status }: { status?: string }) {
  if (!status) return null;
  const label = statuses[status] ?? status;
  return <span className="ci-status" data-status={status} aria-label={label} title={label}>{status}</span>;
}

function FileIcon({ path }: { path: string }) {
  const name = /\.(?:[cm]?[jt]sx?|py|rb|java|rs|swift|go|c|h|cpp|cs|html?|css|json|yml|yaml|sh|sql)$/i.test(path) ? "code" : "file";
  return <Icon name={name} size={16} />;
}

function FileLabel({ path }: { path: string }) {
  const slash = path.lastIndexOf("/");
  return <>
    <span className="ci-name">{path.slice(slash + 1)}</span>
    {slash >= 0 && <span className="ci-parent">{path.slice(0, slash)}</span>}
  </>;
}

type TreeProps = {
  id: string; revision: number; path: string;
  statuses: Map<string, string>; open: (file: FileRef) => void;
};
// Streamed assistant text should not redraw an expanded project tree.
const Tree = memo(function Folder(props: TreeProps) {
  const { id, revision, path, statuses, open } = props;
  const [expanded, setExpanded] = useState(new Set<string>());
  const result = useRead(path, revision, () => code.tree(id, path), 80);
  if (!result || result.error || !result.data?.length) return <div className="ci-note" role="status">
    {result?.error || (result ? "Empty folder" : "Loading files…")}
  </div>;
  return <ul className="ci-tree">{result.data.map(file => {
    const show = expanded.has(file.path);
    return <li key={file.path}>
      <button className="ci-row" data-path={file.path} title={file.path}
        aria-expanded={file.directory ? show : undefined}
        onClick={() => {
          if (!file.directory) return open({ path: file.path });
          const next = new Set(expanded);
          if (show) next.delete(file.path); else next.add(file.path);
          setExpanded(next);
        }}>
        {file.directory
          ? <><Icon name="chevron" className="ci-arrow" size={12} /><Icon name="folder" size={16} /></>
          : <FileIcon path={file.path} />}
        <span className="ci-name">{file.name}</span>
        <Status status={statuses.get(file.path)} />
      </button>
      {show && file.directory && <Tree {...props} path={file.path} />}
    </li>;
  })}</ul>;
});

const Results = memo(function Results({ id, query, revision, open }: Pick<TreeProps, "id" | "revision" | "open"> & {query: string}) {
  const result = useRead(query, revision, () => code.search(id, query), 300);
  const hits = result?.data;
  if (!hits?.length) return <div className="ci-note" role="status">{result?.error || (result ? "No matching lines" : "Searching…")}</div>;
  return <>
    {hits.map(hit => {
      const at = hit.text.indexOf(query);
      return <button key={hit.path + ":" + hit.line} className="ci-row ci-hit" data-path={hit.path}
        onClick={() => open(hit)} title={hit.path + ":" + hit.line}>
        <span><FileLabel path={hit.path} /><small>{hit.line}</small></span>
        <span className="ci-excerpt">{at < 0 ? hit.text : <>
          {at > 22 ? "…" : ""}{hit.text.slice(Math.max(0, at - 22), at)}<mark>{query}</mark>{hit.text.slice(at + query.length)}
        </>}</span>
      </button>;
    })}
    {hits.length === 80 && <div className="ci-note">Showing the first 80 matches</div>}
  </>;
});

type Line = { text: string; kind?: "add" | "remove" | "hunk"; old?: number; next?: number };
function lines(text: string, diff: boolean): Line[] {
  let old = 0, next = 0, inHunk = false;
  const rows = text.split(/\r?\n/);
  if (!rows.at(-1)) rows.pop();
  return rows.map((text, i) => {
    if (!diff) return { text, next: i + 1 };
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (hunk) {
      old = Number(hunk[1]); next = Number(hunk[2]); inHunk = true;
      return { text, kind: "hunk" };
    }
    if (inHunk && text.startsWith("+")) return { text, kind: "add", next: next++ };
    if (inHunk && text.startsWith("-")) return { text, kind: "remove", old: old++ };
    if (inHunk && text.startsWith(" ")) return { text, old: old++, next: next++ };
    return { text };
  });
}

const Source = memo(function Source({ rows, diff, line }: { rows: Line[]; diff: boolean; line?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  // A small UTF-8 source file can still contain hundreds of thousands of lines.
  const list = useVirtualizer({ count: rows.length, getScrollElement: () => ref.current, estimateSize: () => 21, overscan: 15 });
  useLayoutEffect(() => {
    if (line) list.scrollToIndex(line - 1, { align: "center" });
  }, [line, list]);
  return <div className="ci-source" data-code="preview" ref={ref} tabIndex={0} aria-label={diff ? "File diff" : "File contents"}>
    <div style={{ height: list.getTotalSize() }}>
      {list.getVirtualItems().map(item => {
        const row = rows[item.index];
        return <div key={item.index} className="ci-line" style={{ top: item.start }}
          data-kind={row.kind} data-selected={line === item.index + 1 || undefined}>
          <span className="ci-gutter" aria-hidden="true">{diff && <span>{row.old}</span>}<span>{row.next}</span></span>
          <span>{row.text}</span>
        </div>;
      })}
    </div>
  </div>;
});

function Preview({ id, file, revision, tab, back, attach, browse }: {
  id: string; file: FileRef; revision: number; tab: Tab; back: () => void; attach: () => void; browse: () => void;
}) {
  const diff = tab === "changes";
  const state = useRead(file.path, revision, () => diff ? code.diff(id, file.path) : code.read(id, file.path), 80);
  const [copy, setCopy] = useState("");
  const text = state?.data?.text;
  const rows = useMemo(() => lines(text || "", diff), [text, diff]);
  useEffect(() => {
    if (!copy) return;
    const timer = setTimeout(() => setCopy(""), 1800);
    return () => clearTimeout(timer);
  }, [copy]);
  return <>
    <div className="ci-path">
      <button className="ci-icon" data-code="back" onClick={back} title="Back (Esc)" aria-label="Back to list">
        <Icon name="back" size={16} />
      </button>
      <span title={file.path} className="ci-name"><bdi>{file.path}</bdi></span>
      {text && /\.html?$/i.test(file.path) && <button className="ci-icon" title="Open in Browser" aria-label="Open in Browser" onClick={browse}>
        <Icon name="globe" size={16}/>
      </button>}
      {text && <button className="ci-icon" title={copy || "Copy " + (diff ? "diff" : "file contents")} aria-label={copy || "Copy contents"}
        onClick={async () => {
          try { await navigator.clipboard.writeText(text); setCopy("Copied"); }
          catch { setCopy("Copy failed"); }
        }}><Icon name={copy === "Copied" ? "check" : copy ? "alert" : "copy"} size={16} /></button>}
      <button className="ci-icon" data-code="attach" title="Mention file in prompt" aria-label="Mention file in prompt" onClick={attach}>
        <AtSign size={15} strokeWidth={1.5} />
      </button>
    </div>
    {rows.length ? <Source rows={rows} line={file.line} diff={diff} />
      : <div className="ci-note" role="status">{state?.error || (!state ? "Loading…" : diff ? "No text changes" : "Empty file")}</div>}
    {state?.data?.truncated && <div className="ci-note">
      {file.line && file.line > rows.length ? "The matching line is beyond the preview limit." : "This preview is truncated."}
    </div>}
  </>;
}

const Changes = memo(function Changes({ files, open }: { files: Change[]; open: TreeProps["open"] }) {
  return files.map(file => <button key={file.path} className="ci-row" data-path={file.path}
    onClick={() => open(file)} title={file.path}>
    <FileIcon path={file.path} />
    <FileLabel path={file.path} />
    <Status status={file.status} />
  </button>);
});

export default function Inspector({projectId:id, onAttach, onBrowse, onClose, tab, revision, target}: Props) {
  const [file, setFile] = useState<FileRef | undefined>(() => target?.path ? {path: target.path} : undefined);
  const [query, setQuery] = useState("");
  const [refresh, setRefresh] = useState(0);
  const tick = revision + refresh;
  const changes = useRead(id, tick, () => code.changes(id), 160);
  const repo = changes?.data;
  const statuses = useMemo(() => new Map(repo?.files.map(f => [f.path, f.status])), [repo]);
  const panel = useRef<HTMLElement>(null);
  const last = useRef<HTMLElement | null>(null);
  const seen = useRef(target?.seq);

  // Activity restores effects on return to Code. A past request to show the
  // tree should not displace the file the user subsequently opened there.
  useEffect(() => {
    if (!target || seen.current === target.seq) return;
    seen.current = target.seq;
    last.current = null;
    setFile(target.path ? { path: target.path } : undefined);
  }, [target]);
  useLayoutEffect(() => {
    if (file) panel.current?.querySelector<HTMLButtonElement>('[data-code="back"]')?.focus({ preventScroll: true });
  }, [file]);

  const open = useCallback((next: FileRef) => {
    last.current = document.activeElement as HTMLElement;
    setFile(next);
  }, []);
  function back() {
    setFile(undefined);
    requestAnimationFrame(() => { if (last.current?.isConnected) last.current.focus({ preventScroll: true }); });
  }
  function keyDown(e: KeyboardEvent<HTMLElement>) {
    if (e.nativeEvent.isComposing || e.defaultPrevented) return;
    const el = e.target as HTMLElement;
    if (e.key === "Escape") {
      e.stopPropagation();
      if (file) back(); else if (tab === "files" && query) setQuery(""); else onClose();
    } else if (e.key === "ArrowLeft" && e.altKey && file) {
      e.preventDefault(); back();
    } else if (el.matches(".ci-tree .ci-row") && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      const left = e.key === "ArrowLeft";
      if (el.getAttribute("aria-expanded") === String(left)) el.click();
      else if (left) el.closest("ul")?.parentElement?.querySelector<HTMLElement>(":scope > .ci-row")?.focus();
      else el.nextElementSibling?.querySelector<HTMLElement>(".ci-row")?.focus();
    } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && (el.matches(".ci-row") || el.tagName === "INPUT")) {
      const rows = Array.from(panel.current!.querySelectorAll<HTMLElement>(".ci-row"));
      const index = rows.indexOf(el) + (e.key === "ArrowDown" ? 1 : -1);
      if (rows[index]) { e.preventDefault(); rows[index].focus(); }
      else if (index === -1) panel.current?.querySelector<HTMLInputElement>("input")?.focus();
    }
  }

  return <aside className="code-inspector beui" ref={panel} aria-label="Project inspector" onKeyDown={keyDown}>
    <div className="ci-list" hidden={!!file}>
      {tab === "files" ? <>
        <div className="ci-search" role="search">
          <Icon name="search" size={16} />
          <input data-code="search" aria-label="Search file contents" placeholder="Search file contents" spellCheck={false}
            title="Search file contents (case-sensitive, up to 80 matches)" maxLength={300}
            value={query} onChange={e => setQuery(e.target.value)} />
          {query && <button className="ci-icon" aria-label="Clear search" onClick={() => setQuery("")}><Icon name="x" size={16} /></button>}
        </div>
        <div className="ci-scroll">
          {query.trim() ? <Results id={id} query={query} revision={tick} open={open} /> :
            <Tree id={id} revision={tick} path="" statuses={statuses} open={open} />}
        </div>
      </> : <div className="ci-scroll">
        {repo?.files.length ? <Changes files={repo.files} open={open} /> :
          <div className="ci-note" role="status">{changes?.error || (!repo ? "Checking changes…" : repo.git ? "No changes" : "This folder isn’t a Git repository.")}</div>}
        {repo?.truncated && <div className="ci-note">Some changes are omitted.</div>}
      </div>}
    </div>
    {file && <Preview key={tab + ":" + file.path} id={id} file={file} revision={tick} tab={tab} back={back} browse={()=>onBrowse(file.path)} attach={() => onAttach(file.path)} />}
    <div className="ci-branch">
      {repo?.git && <><GitBranch size={14} strokeWidth={1.5}/><span className="ci-name">{repo.branch || "Git"}</span>
        <small>{repo.files.length}{repo.truncated && "+"} {repo.files.length===1 ? "change" : "changes"}</small></>}
      <button className="ci-icon" data-code="refresh" title="Refresh" aria-label="Refresh" onClick={()=>setRefresh(i => i + 1)}>
        <Icon key={refresh} className={refresh ? "ci-spin" : ""} name="refresh" size={15} />
      </button>
    </div>
  </aside>;
}
