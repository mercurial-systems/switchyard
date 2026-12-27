/**
 * Switchyard components. Import everything from "../components". Styles in src/theme.css.
 * Props marked ? are optional.
 *
 * Atoms
 *   Dot        s?: Status|"data"|"off", p?: Presence (colours by PRESENCE_STATUS, default title = presence), title?
 *   Pill       s?: Status|"data", children, title?                       small mono chip; s="unknown" is dashed
 *   StatusTag  s: Status, label?                                          20 px status tag (GO / CAUTION / NO-GO / HOLD or label)
 *   Avatar     name, id?, p?: Presence, size? (28), title?               an agent's animated character (Character.tsx); others: initials in a presence ring
 *   Hash       v, head? (6), tail? (6), copy? (true)                     long ids middle-truncated with a copy button
 *   Time       ts: ISO|ms, abs? (also print the absolute time)            "4m ago", absolute local + UTC in the tooltip
 *   Icon       name, size? (18)                                           line icons (Icon.tsx)
 *
 * Containers
 *   Panel      title?, right?, status? (left stripe for caution/nogo/hold), foot?, className? ("flush"|"tight"), children
 *   ViewHead   title, sub?, right?                                        the 48 px header every view starts with (caps title)
 *   Section    children (label), right?                                   labelled divider between groups of panels
 *   KV         rows: [k, v][], plain?                                     key/value grid; values mono unless plain
 *   Empty      children                                                    "nothing here" line
 *   Tabs       tabs: {id, label, n?}[], active, onChange(id)              beUI pill tabs (count after the label)
 *   Drawer     title, sub?, right?, onClose, width? (520), children       right overlay under the top bar; esc / click outside closes
 *   Markdown   text, base? (path of the file, for relative links), onLink?(path)
 *              escaped HTML (raw HTML in the source is shown as text), http(s) links open in the browser, relative links
 *              resolve against `base` and go to onLink (default: open in the Library)
 *   ErrorBoundary name, children                                          one broken view never blanks the app
 *
 * Controls
 *   Button     tier? ("read" default ghost | "write" filled | "danger" arms on first click, runs on the second within 6 s |
 *              "primary" ice, form submits only), small?, icon?, title?, disabled?, onClick?() (may return a Promise:
 *              the button shows busy, then a 2 s done/failed flash; the error message goes in the tooltip), type?, children?
 *   Field      label, hint?, children                                     a labelled form row
 *   TextArea   all <textarea> props (rows default 4)
 *   Select     value, onChange(value), options: (string | {value, label})[], disabled?
 *
 * Hooks / helpers: useNow(ms), fmtAgo(ms), fmtAbs(ms), toMs(ISO|ms), initials(name)
 */
import { Component, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode, type TextareaHTMLAttributes } from "react";
import { Marked } from "marked";
import { navigate } from "../lib/routes";
import { PRESENCE_LABEL, PRESENCE_STATUS, presenceOf } from "../lib/select";
import { characterFor, MOOD_OF } from "../lib/characters";
import { useSnapshot, useTalking } from "../lib/store";
import { Character } from "./Character";
import type { Presence, Status } from "../lib/types";
import { Icon } from "./Icon";
import { Tabs as BeTabs, TabsList, TabsTrigger } from "@/components/motion/tabs";
import { TextReveal } from "@/components/motion/text-reveal";

export { Icon } from "./Icon";

// ------------------------------------------------------------------ time
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}
export const toMs = (v: string | number | null | undefined): number => (v == null ? NaN : typeof v === "number" ? v : Date.parse(v));
export function fmtAgo(ms: number, now = Date.now()): string {
  if (!Number.isFinite(ms)) return "—";
  const s = Math.round((now - ms) / 1000); const a = Math.abs(s); const sfx = s < 0 ? "from now" : "ago";
  if (a < 45) return s < 0 ? "in a moment" : "just now";
  if (a < 3600) return `${Math.round(a / 60)}m ${sfx}`;
  if (a < 86400) return `${Math.round(a / 3600)}h ${sfx}`;
  return `${Math.round(a / 86400)}d ${sfx}`;
}
export function fmtAbs(ms: number): string {
  if (!Number.isFinite(ms)) return "—";
  const d = new Date(ms); const same = new Date().toDateString() === d.toDateString();
  const hm = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
  return same ? hm : `${d.toLocaleDateString([], { day: "numeric", month: "short" })} ${hm}`;
}
export function Time({ ts, abs }: { ts?: string | number | null; abs?: boolean }) {
  const now = useNow(30000); const ms = toMs(ts);
  if (!Number.isFinite(ms)) return <span className="time dim">—</span>;
  return <span className="time" title={new Date(ms).toISOString().replace(".000Z", "Z")}>{abs ? `${fmtAbs(ms)} · ` : ""}{fmtAgo(ms, Math.max(now, Date.now()))}</span>;
}

// ------------------------------------------------------------------ atoms
const STATUS_LABEL: Record<Status, string> = { go: "GO", caution: "CAUTION", nogo: "NO-GO", hold: "HOLD", unknown: "—" };
export function Dot({ s, p, title }: { s?: Status | "data" | "off"; p?: Presence; title?: string }) {
  const cls = p ? PRESENCE_STATUS[p] : s ?? "unknown";
  return <span className={`dot ${cls}`} title={title ?? (p ? PRESENCE_LABEL[p] : undefined)} />;
}
export function Pill({ s, children, title }: { s?: Status | "data"; children: ReactNode; title?: string }) { return <span className={`pill ${s ?? ""}`} title={title}>{children}</span>; }
export function StatusTag({ s, label }: { s: Status; label?: ReactNode }) { return <span className={`tag ${s}`}><Dot s={s} />{label ?? STATUS_LABEL[s]}</span>; }
export const initials = (name: string) => name.split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
/** An AI agent (found by id, else by name) wears its animated character (Character.tsx), moving with its presence and
 * talking while one of its runs is live. Anyone else (the founder, the system) keeps the initials in a presence ring. */
export function Avatar({ name, id, p, size = 28, title }: { name: string; id?: string; p?: Presence; size?: number; title?: string }) {
  const s = useSnapshot();
  const agent = useMemo(() => s.roster.agents.find((a) => a.id === id) ?? s.roster.agents.find((a) => a.name === name), [s, id, name]);
  const talking = useTalking(agent?.id);
  const c = useMemo(() => agent && characterFor(agent), [agent]);
  if (agent && c) {
    const pres = p ?? presenceOf(s, agent.id);
    return <Character c={c} mood={talking ? "talking" : MOOD_OF[pres]} size={size} title={title ?? `${name} · ${agent.title} · ${talking ? "talking" : PRESENCE_LABEL[pres]}`} />;
  }
  return <span className={`avatar ${p ? PRESENCE_STATUS[p] : ""}`} style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.38)) }} title={title ?? (p ? `${name} · ${PRESENCE_LABEL[p]}` : name)}>{initials(name)}</span>;
}
export function Hash({ v, head = 6, tail = 6, copy = true }: { v?: string | null; head?: number; tail?: number; copy?: boolean }) {
  const [done, setDone] = useState(false);
  if (!v) return <span className="dim">—</span>;
  const short = v.length > head + tail + 3 ? `${v.slice(0, head)}…${v.slice(-tail)}` : v;
  return <span className="hash" title={v}><span>{short}</span>{copy && <button title="copy" onClick={(e) => { e.stopPropagation(); void navigator.clipboard.writeText(v).then(() => { setDone(true); setTimeout(() => setDone(false), 1200); }); }}><Icon name={done ? "check" : "copy"} size={12} /></button>}</span>;
}

// ------------------------------------------------------------------ containers
export function Panel({ title, right, status, foot, className, children }: { title?: ReactNode; right?: ReactNode; status?: Status; foot?: ReactNode; className?: string; children: ReactNode }) {
  const st = status && status !== "unknown" && status !== "go" ? status : "";
  return <section className={`panel ${st} ${className ?? ""}`}>
    {st && <span className="stripe" />}
    {(title != null || right != null) && <h3>{st && <Dot s={status} />}{title}{right != null && <span className="right">{right}</span>}</h3>}
    {children}
    {foot != null && <div className="foot">{foot}</div>}
  </section>;
}
export function ViewHead({ title, sub, right }: { title: ReactNode; sub?: ReactNode; right?: ReactNode }) {
  return <div className="view-head"><h1>{typeof title === "string" ? <TextReveal key={title} text={title} stagger={0.02} /> : title}</h1>{sub != null && <span className="sub" title={typeof sub === "string" ? sub : undefined}>{sub}</span>}{right != null && <div className="right">{right}</div>}</div>;
}
export function Section({ children, right }: { children: ReactNode; right?: ReactNode }) { return <div className="section"><span className="label">{children}</span>{right}</div>; }
export function KV({ rows, plain }: { rows: [ReactNode, ReactNode][]; plain?: boolean }) {
  return <div className="kv">{rows.map(([k, v], i) => <KVRow key={i} k={k} v={v} plain={plain} />)}</div>;
}
function KVRow({ k, v, plain }: { k: ReactNode; v: ReactNode; plain?: boolean }) { return <><span className="k">{k}</span><span className={`v ${plain ? "plain" : ""}`}>{v}</span></>; }
export function Empty({ children }: { children: ReactNode }) { return <div className="empty">{children}</div>; }
/** beUI pill tabs; `.beui` keeps the Switchyard button rules off them (theme.css). */
export function Tabs({ tabs, active, onChange }: { tabs: { id: string; label: ReactNode; n?: number }[]; active: string; onChange: (id: string) => void }) {
  return <div className="beui"><BeTabs value={active} onValueChange={onChange} variant="pill"><TabsList>{tabs.map((t) => <TabsTrigger key={t.id} value={t.id}>{t.label}{t.n != null && <span className="ml-1.5 font-mono text-[11px] opacity-60">{t.n}</span>}</TabsTrigger>)}</TabsList></BeTabs></div>;
}
export function Drawer({ title, sub, right, onClose, width = 520, children }: { title: ReactNode; sub?: ReactNode; right?: ReactNode; onClose: () => void; width?: number; children: ReactNode }) {
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, [onClose]);
  return <div className="scrim" onClick={onClose}><aside className="drawer" style={{ width }} onClick={(e) => e.stopPropagation()} role="dialog" aria-label={typeof title === "string" ? title : undefined}>
    <header><h2>{title}</h2>{sub != null && <span className="sub">{sub}</span>}<span className="right">{right}<button className="icon ghost" title="close (esc)" onClick={onClose}><Icon name="x" size={16} /></button></span></header>
    <div className="body">{children}</div>
  </aside></div>;
}
export class ErrorBoundary extends Component<{ name: string; children: ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) { return { err }; }
  componentDidUpdate(prev: { name: string }) { if (prev.name !== this.props.name && this.state.err) this.setState({ err: null }); }
  render() {
    if (!this.state.err) return this.props.children;
    return <div className="view"><div className="banner nogo"><span className="dot nogo" /><div className="txt"><b>{this.props.name} failed to render.</b> The rest of the Switchyard is unaffected.<pre className="small">{String(this.state.err.stack ?? this.state.err.message).slice(0, 1200)}</pre><button className="small" onClick={() => this.setState({ err: null })}>retry</button></div></div></div>;
  }
}

// ------------------------------------------------------------------ markdown
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const md = new Marked({
  gfm: true,
  renderer: {
    html: (t) => esc(t.text),                                        // raw HTML in a file is shown, never rendered
    image: (t) => `<span class="dim">[image: ${esc(t.text || t.href)}]</span>`,
  },
  walkTokens: (t) => { if (t.type === "link" && /^\s*(javascript|data|vbscript|file):/i.test(t.href)) t.href = "#"; },
});
/** Resolve `href` against the folder of `base` (both relative to SWITCHYARD_HOME); absolute paths pass through. */
export function resolvePath(base: string | undefined, href: string): string {
  const clean = decodeURIComponent(href.split("#")[0]);
  if (clean.startsWith("/")) return clean;
  const parts = (base ?? "").split("/").slice(0, -1);
  for (const seg of clean.split("/")) { if (seg === "..") parts.pop(); else if (seg && seg !== ".") parts.push(seg); }
  return parts.join("/");
}
type LaunchCard = import("../code/api").LaunchCard;

function withLaunchCard(html:string,card:LaunchCard) {
  const template=document.createElement("template");
  template.innerHTML=html;
  const link=Array.from(template.content.querySelectorAll<HTMLAnchorElement>("a[href]")).find(a=>a.href===card.url);
  if(!link || !/^https?:\/\//i.test(card.url)) return html;
  const preview=document.createElement("a");
  preview.href=card.url;
  preview.className="tf-launch";
  preview.setAttribute("aria-label","Open "+card.title);
  if(card.image?.startsWith("data:image/jpeg;base64,")) {
    const img=document.createElement("img");
    img.alt="";
    img.src=card.image;
    img.decoding="async";
    preview.append(img);
  }
  const label=document.createElement("span");
  label.textContent=card.title;
  if(!card.image && card.icon && /^data:image\/(?:svg\+xml|png|x-icon|webp);base64,/.test(card.icon)){
    const icon=document.createElement("img");
    icon.alt="";
    icon.className="tf-site-icon";
    icon.src=card.icon;
    label.prepend(icon);
  }
  preview.append(label);
  if(!card.image && card.description) {
    const description=document.createElement("div");
    description.className="tf-site-description";
    description.textContent=card.description;
    preview.append(description);
  }
  const line=link.closest("p,li,h1,h2,h3,h4,blockquote") || link;
  if(line.matches("li")) line.prepend(preview);
  else line.before(preview);
  return template.innerHTML;
}

export function Markdown({ text, base, onLink, card }: { card?:LaunchCard; text: string; base?: string; onLink?: (path: string) => void }) {
  const html = useMemo(() => {
    const body=md.parse(text ?? "", { async: false }) as string;
    return card ? withLaunchCard(body,card) : body;
  }, [text,card]);
  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const a = (e.target as HTMLElement).closest("a"); if (!a) return;
    const href = a.getAttribute("href") ?? ""; e.preventDefault();
    if (/^https?:/i.test(href)) { window.open(href, "_blank"); return; }
    if (!href || href.startsWith("#") || /^[a-z]+:/i.test(href)) return;
    const p = resolvePath(base, href); if (onLink) onLink(p); else navigate({ name: "library", path: p });
  };
  return <div className="md" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />;
}

// ------------------------------------------------------------------ controls
export function Button({ tier = "read", small, icon, title, disabled, onClick, type = "button", children }: {
  tier?: "read" | "write" | "danger" | "primary"; small?: boolean; icon?: string; title?: string; disabled?: boolean;
  onClick?: () => unknown; type?: "button" | "submit"; children?: ReactNode;
}) {
  const [armed, setArmed] = useState(0); const [busy, setBusy] = useState(false); const [flash, setFlash] = useState<{ k: "done" | "failed"; err?: string } | null>(null);
  const live = useRef(true); useEffect(() => () => { live.current = false; }, []);
  useEffect(() => { if (!armed) return; const t = setTimeout(() => setArmed(0), 6000); return () => clearTimeout(t); }, [armed]);
  const click = async (e: MouseEvent) => {
    e.stopPropagation();
    if (tier === "danger" && !armed) { setArmed(Date.now()); return; }
    if (tier === "danger" && Date.now() - armed < 400) return;            // the second half of a double-click never confirms
    setArmed(0);
    const r = onClick?.(); if (!(r instanceof Promise)) return;
    setBusy(true);
    try { await r; if (live.current) setFlash({ k: "done" }); } catch (err) { if (live.current) setFlash({ k: "failed", err: (err as Error).message }); }
    finally { if (live.current) { setBusy(false); setTimeout(() => live.current && setFlash(null), 2000); } }
  };
  const cls = [tier === "read" ? "" : tier, small ? "small" : "", icon && children == null ? "icon" : "", armed ? "armed" : "", flash ? `flash-${flash.k}` : ""].filter(Boolean).join(" ");
  return <button type={type} className={cls} title={flash?.err ?? title} disabled={disabled || busy} onClick={type === "submit" && tier !== "danger" ? undefined : click}>
    {icon && <Icon name={icon} size={small ? 13 : 14} />}{armed ? <>confirm{children != null && <> {children}</>}</> : children}
  </button>;
}
export function Field({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return <label className="field"><span className="label">{label}</span>{children}{hint != null && <span className="hint">{hint}</span>}</label>;
}
export function TextArea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) { return <textarea rows={4} {...props} />; }
export function Select({ value, onChange, options, disabled }: { value: string; onChange: (v: string) => void; options: (string | { value: string; label: string })[]; disabled?: boolean }) {
  return <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>{options.map((o) => typeof o === "string" ? <option key={o} value={o}>{o}</option> : <option key={o.value} value={o.value}>{o.label}</option>)}</select>;
}
