// Company memory (core/lessons.mjs): what the company has learned, where each lesson came from, and who sees it. Every
// "changes requested" review lands here by itself; agents add what they learn doing the work; the founder adds what they
// want. Near-duplicates merge on their own. The founder can rewrite or retire any lesson.
import { useMemo, useState } from "react";
import { append, useSnapshot } from "../lib/store";
import { openTask } from "../lib/routes";
import { Icon } from "../components/Icon";
import { Time } from "../components";
import type { Lesson, LessonSource, MemoryReview, Snapshot } from "../lib/types";
import type { ReviewCounts } from "../lib/memory";
import { memoryControls, useMemoryControls, type MemoryState } from "../lib/memory";
import "../settings.css";
import "./memory.css";

const HOW: Record<Lesson["how"], { label: string; icon: string; note: string }> = {
  told: { label: "Told", icon: "message", note: "Someone said it" },
  correction: { label: "Correction", icon: "review", note: "A review sent work back" },
  outcome: { label: "Learned", icon: "spark", note: "An agent learned it doing the work" },
  inferred: { label: "Inferred", icon: "eye", note: "Read between the lines" },
};

function whereOf(s: Snapshot, l: Lesson): string {
  if (l.scope === "company") return "Everyone";
  if (l.scope === "person") return l.personId === s.founderId ? "How to work with you" : `How to work with ${s.roster.agents.find((a) => a.id === l.personId)?.name ?? l.personId}`;
  if (l.scope === "agent") return `${s.roster.agents.find((a) => a.id === l.agentId)?.name ?? l.agentId} only`;
  return s.roster.departments.find((d) => d.id === l.department)?.name ?? l.department ?? "";
}
const KIND: Record<string, string> = { message: "messages", directive: "directives", decision: "decisions", resolution: "cleared reviews", approval: "approvals", outcome: "finished or failed runs", chat: "of your assistant chat", app: "app feeds" };
const KIND_SINGLE: Record<string, string> = { message: "message", directive: "directive", decision: "decision", resolution: "cleared review", approval: "approval", outcome: "finished or failed run", app: "app feed" };
const KIND_ONE: Record<string, string> = { message: "said in", directive: "directive", decision: "decided in", resolution: "cleared", approval: "approved", outcome: "from a", chat: "you said in", app: "read in" };
function sourceLine(x: LessonSource): string { return x.where ? `${KIND_ONE[x.kind ?? ""] ?? "from"} ${x.where}` : ""; }
function readLine(r: MemoryReview): string {
  const parts = Object.entries(r.sources ?? {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([k, n]) => k === "chat" ? `${n} line${n === 1 ? "" : "s"} ${KIND[k]}` : `${n} ${n === 1 ? (KIND_SINGLE[k] ?? KIND[k] ?? k) : KIND[k] ?? k}`);
  return parts.length ? `Read ${parts.join(", ")}.` : "Nothing new to read.";
}
function changedLine(r: MemoryReview): string {
  const p = [r.added && `${r.added} new`, r.merged && `${r.merged} merged`, r.rewritten && `${r.rewritten} rewritten`, r.retired && `${r.retired} retired`, r.repeats && `${r.repeats} confirmed again`].filter(Boolean);
  return p.length ? p.join(" · ") : "No changes";
}
const who = (s: Snapshot, id?: string | null) => (!id ? "" : id === s.founderId ? "you" : id === "system" ? "Switchyard" : s.roster.agents.find((a) => a.id === id)?.name ?? id);

export default function Memory() {
  const s = useSnapshot();
  const [filter, setFilter] = useState("all");
  const [text, setText] = useState(""); const [scope, setScope] = useState("company");
  const [editing, setEditing] = useState<string | null>(null); const [draft, setDraft] = useState("");
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const run = async (f: () => Promise<unknown>) => { setErr(null); setBusy(true); try { await f(); } catch (e) { setErr((e as Error).message); } setBusy(false); };

  const [mc, setMc] = useMemoryControls();
  const [reviewing, setReviewing] = useState(false);
  const reviews = s.memoryReviews ?? [];
  // The last review that read or changed something; empty checks after it would hide what memory actually did.
  const last = [...reviews].reverse().find((r) => (r.items ?? 0) > 0 || r.added || r.merged || r.rewritten || r.retired || r.repeats) ?? reviews.at(-1) ?? null;
  const [result, setResult] = useState<ReviewCounts | null>(null);
  const reviewNow = () => {
    setErr(null); setResult(null); setReviewing(true);
    void memoryControls.review().then((r) => setResult(r)).catch((e) => setErr((e as Error).message)).finally(() => setReviewing(false));
  };
  const lessons = s.lessons ?? [];
  const live = useMemo(() => lessons.filter((l) => l.status === "active").sort((a, b) => Number(b.needsRewrite) - Number(a.needsRewrite) || b.repeats - a.repeats || b.seq - a.seq), [lessons]);
  const stats = {
    live: live.length,
    corrections: lessons.filter((l) => l.how === "correction").length,
    repeats: lessons.reduce((n, l) => n + l.repeats, 0),
    merged: lessons.filter((l) => l.mergedInto).length,
    learned: lessons.filter((l) => l.how === "inferred" || (l.how !== "correction" && l.createdBy === "system")).length,
    rewrite: live.filter((l) => l.needsRewrite).length,
  };
  const depts = s.roster.departments.filter((d) => live.some((l) => l.department === d.id));
  const retired = useMemo(() => lessons.filter((l) => l.status === "retired").sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 60), [lessons]);
  const shown = filter === "retired" ? retired : live.filter((l) => filter === "all" ? true : filter === "rewrite" ? l.needsRewrite : filter === "company" ? l.scope === "company" || l.scope === "person" : l.department === filter);
  const scopes = [{ v: "company", label: "Everyone in the company" }, { v: "person", label: "How to work with me" }, ...s.roster.departments.map((d) => ({ v: `dept:${d.id}`, label: d.name }))];

  const save = () => run(async () => {
    const data = scope.startsWith("dept:") ? { text, scope: "department", department: scope.slice(5) } : { text, scope };
    await append("lesson.recorded", { ...data, how: "told" }); setText("");
  });
  const taskTitle = (id?: string) => (id ? s.tasks.find((t) => t.id === id)?.title ?? id : "");

  return <div className="sp"><div className="sp-col wide">
    <h1>Company memory</h1>
    <p className="sp-lede">Every correction your team makes is kept here and shown to the agents it applies to, so nobody makes the same mistake twice. Agents add what they learn doing the work, and lessons that say the same thing merge on their own.</p>

    <div className="mem-stats">
      <div><b>{stats.live}</b><span>lessons in use</span></div>
      <div><b>{stats.corrections}</b><span>learned from corrections</span></div>
      <div><b>{stats.repeats}</b><span>repeats caught</span></div>
      <div><b>{stats.learned}</b><span>picked up from conversations</span></div>
      <div><b>{stats.merged}</b><span>duplicates merged</span></div>
    </div>

    <div className="mem-review">
      <div className="mem-review-ico"><Icon name="spark" size={18} /></div>
      <div className="mem-review-t">
        <b>Memory review {last ? <span className="mem-when">· <Time ts={last.ts} /></span> : null}</b>
        <span>{last ? (!(last.items ?? 0) && changedLine(last) === "No changes"
          ? <>Up to date: nothing new was said or decided since the review before. <i>{stats.live} lessons in use; the next review runs on its own within a day.</i></>
          : <>{last.note || changedLine(last)} <i>{readLine(last)}{last.note ? ` ${changedLine(last)}.` : ""}</i></>) : "Once a day a model reads everything said and decided since the last review, then merges, rewrites, retires and adds lessons so memory stays true and short. Every lesson links back to where it came from."}</span>
      </div>
      <button className="sp-btn" disabled={reviewing || mc?.running || !memoryControls.available()} onClick={reviewNow}>{reviewing || mc?.running ? "Reviewing…" : "Review now"}</button>
    </div>
    {reviewing && <div className="mem-result busy"><span className="mem-spin" />{(s.memoryReviews ?? []).length ? "Reading what was said and decided since the last review, then checking every lesson against the others. This takes about half a minute." : "Reading the last two weeks of conversations, decisions and work. This takes about half a minute."}</div>}
    {result && !reviewing && <div className="mem-result">
      <b>{result.tidy ? `Tidied ${result.lessons ?? stats.live} lessons` : result.items ? `Read ${result.items} new ${result.items === 1 ? "thing" : "things"}` : "Done"}</b>
      <span>{changedLine(result as unknown as MemoryReview)}{result.note ? ` · ${result.note}` : ""}</span>
      <button className="mem-x" onClick={() => setResult(null)} aria-label="Dismiss">×</button>
    </div>}
    {mc?.lastError && !reviewing && <div className="sp-err">The last review did not finish: {mc.lastError}</div>}
    {mc && <Sources mc={mc} set={setMc} />}

    <div className="mem-add">
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} maxLength={400} placeholder="Teach the company something, in one sentence. E.g. “Always loop in engineering when a customer reports a bug.”" />
      <div className="mem-add-row">
        <select value={scope} onChange={(e) => setScope(e.target.value)}>{scopes.map((x) => <option key={x.v} value={x.v}>{x.label}</option>)}</select>
        <span className="mem-hint">{text.length}/400</span>
        <button className="sp-btn primary" disabled={busy || text.trim().length < 8} onClick={() => void save()}>Save lesson</button>
      </div>
    </div>
    {err && <div className="sp-err">{err}</div>}

    <div className="mem-tabs">
      {[{ id: "all", label: "All", n: live.length }, ...(stats.rewrite ? [{ id: "rewrite", label: "Needs a rewrite", n: stats.rewrite }] : []), { id: "company", label: "Everyone", n: live.filter((l) => l.scope === "company" || l.scope === "person").length },
        ...depts.map((d) => ({ id: d.id, label: d.name, n: live.filter((l) => l.department === d.id).length })), ...(retired.length ? [{ id: "retired", label: "Retired", n: retired.length }] : [])].map((t) =>
        <button key={t.id} className={filter === t.id ? "on" : ""} onClick={() => setFilter(t.id)}>{t.label}<i>{t.n}</i></button>)}
    </div>

    {!shown.length ? <div className="mem-empty">
      <Icon name="spark" size={20} />
      <b>{live.length ? "Nothing here." : "Nothing learned yet."}</b>
      <span>{live.length ? "Try another tab." : "When you or a manager sends work back with “changes requested”, the note becomes a lesson by itself. You can also teach the company something above."}</span>
    </div> : <div className="sp-group">
      {shown.map((l) => { const h = HOW[l.how] ?? HOW.told; const src = l.sources.find((x) => x.taskId); const other = l.sources.filter((x) => !x.taskId && x.where); const off = l.status !== "active"; return <div key={l.id} className="sp-row mem-row">
        <div className="sp-ico" title={h.note}><Icon name={h.icon} size={16} /></div>
        <div className="sp-t">
          {editing === l.id
            ? <textarea className="mem-edit" value={draft} autoFocus rows={2} maxLength={400} onChange={(e) => setDraft(e.target.value)} />
            : <b className="mem-text">{l.text}</b>}
          <i className="mem-meta">
            <span className="sp-tag">{whereOf(s, l)}</span>
            <span>{h.label}{l.how === "correction" && src?.by ? ` by ${who(s, src.by)}` : l.createdBy === "system" ? " in the memory review" : l.createdBy && l.how !== "correction" ? ` by ${who(s, l.createdBy)}` : ""}</span>
            {src && <a href="#" onClick={(e) => { e.preventDefault(); openTask(src.taskId!); }}>on “{taskTitle(src.taskId)}”</a>}
            {!src && other[0] && <span className="mem-src" title={other.map(sourceLine).join("\n")}>{sourceLine(other[0])}{other.length > 1 ? ` +${other.length - 1} more` : ""}</span>}
            {off && <span className="mem-flag off">{l.retiredNote || "retired"}</span>}
            {l.repeats > 0 && <span className="mem-rep" title="The same correction came up again: the lesson is shown more prominently, and flagged for a clearer rewrite">came up {l.repeats + 1}×</span>}
            {l.needsRewrite && <span className="mem-flag" title="Still in the reviewer's own words. The agent who fixes the work rewrites it as a general rule, or you can.">raw correction</span>}
            <span className="mem-when"><Time ts={l.updatedAt} /></span>
          </i>
        </div>
        <div className="sp-acts">
          {off ? null : editing === l.id
            ? <><button className="sp-btn quiet" onClick={() => setEditing(null)}>Cancel</button><button className="sp-btn primary" disabled={busy || draft.trim().length < 8} onClick={() => void run(async () => { await append("lesson.rewritten", { id: l.id, text: draft }); setEditing(null); })}>Save</button></>
            : <><button className="sp-btn quiet" title="Rewrite this lesson" onClick={() => { setEditing(l.id); setDraft(l.text); }}>Rewrite</button>
              <button className="sp-btn quiet danger" title="Retire: agents stop seeing it" disabled={busy} onClick={() => void run(() => append("lesson.retired", { id: l.id, note: "retired by the founder" }))}>Retire</button></>}
        </div>
      </div>; })}
    </div>}
    <p className="mem-foot">Who sees what: lessons for <b>everyone</b> and <b>how to work with you</b> reach every agent; a department's lessons reach that department; an agent's own reach only them. When two disagree, the more explicit one wins: told, then a correction, then something learned.</p>
  </div></div>;
}

/** What the memory review reads besides the record: the founder's assistant chat and feeds in connected apps. */
function Sources({ mc, set }: { mc: MemoryState; set: (s: MemoryState) => void }) {
  const [open, setOpen] = useState(false);
  const [app, setApp] = useState(""); const [tool, setTool] = useState(""); const [label, setLabel] = useState(""); const [args, setArgs] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const save = (change: Parameters<typeof memoryControls.set>[0]) => { setErr(null); void memoryControls.set(change).then(set, (e) => setErr((e as Error).message)); };
  const pick = mc.apps.find((a) => a.id === app);
  const add = () => {
    let a: Record<string, unknown> = {};
    if (args.trim()) { try { a = JSON.parse(args); } catch { setErr("The details must be JSON, e.g. {\"channel\": \"support\"}"); return; } }
    save({ feeds: [...mc.feeds, { id: "", connection: app, tool, label, args: a }] }); setTool(""); setLabel(""); setArgs("");
  };
  const name = (id: string) => mc.apps.find((a) => a.id === id)?.name ?? id;
  return <div className="mem-sources">
    <button className="mem-sources-head" onClick={() => setOpen(!open)}>
      <span>What it learns from</span>
      <i>Team channels and task threads · decisions and their reasons · cleared reviews · approvals · finished and failed work{mc.chat ? " · your assistant chat" : ""}{mc.feeds.length ? ` · ${mc.feeds.length} app feed${mc.feeds.length > 1 ? "s" : ""}` : ""}</i>
      <span className={`mem-chev${open ? " up" : ""}`}><Icon name="chevron" size={14} /></span>
    </button>
    {open && <div className="mem-sources-body">
      <label className="mem-check"><input type="checkbox" checked={mc.chat} onChange={(e) => save({ chat: e.target.checked })} /> <span><b>Your conversation with your assistant</b><i>Only your own lines. Preferences you mention there become “how to work with you”.</i></span></label>
      <div className="mem-feeds">
        <b>Feeds in connected apps</b>
        <i>Each review calls the tool you pick and reads the answer, like a channel's recent messages or the support inbox. Only tools that cannot change anything are offered.</i>
        {mc.feeds.map((f) => <div key={f.id} className="mem-feed"><span>{name(f.connection)} · {f.label || f.tool}</span><code>{f.tool}{Object.keys(f.args ?? {}).length ? ` ${JSON.stringify(f.args)}` : ""}</code><button className="sp-btn quiet danger" onClick={() => save({ feeds: mc.feeds.filter((x) => x.id !== f.id) })}>Remove</button></div>)}
        {mc.apps.length ? <div className="mem-feed-add">
          <select value={app} onChange={(e) => { setApp(e.target.value); setTool(""); }}><option value="">Pick an app…</option>{mc.apps.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
          <select value={tool} disabled={!pick} onChange={(e) => setTool(e.target.value)}><option value="">Pick what to read…</option>{pick?.tools.map((t) => <option key={t.name} value={t.name} title={t.description}>{t.name}</option>)}</select>
          <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Name, e.g. #support" maxLength={60} />
          <input value={args} onChange={(e) => setArgs(e.target.value)} placeholder='Details (optional JSON), e.g. {"channel":"support"}' />
          <button className="sp-btn" disabled={!app || !tool || mc.feeds.length >= 6} onClick={add}>Add feed</button>
        </div> : <span className="mem-none">No apps connected yet. Connect one in Connections to read from it here.</span>}
        {err && <div className="sp-err">{err}</div>}
      </div>
    </div>}
  </div>;
}
