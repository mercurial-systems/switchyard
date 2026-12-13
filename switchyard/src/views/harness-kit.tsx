// Harness pieces shared by the Harness space and the Agent profile: the frame the Workbench view is placed over, the
// engine's state, and the Claude / Codex sign-ins on this Mac.
import { useEffect, useRef, useState } from "react";
import { Button, Dot, Pill } from "../components";
import { api } from "../lib/api";
import { useHarness } from "../lib/harness";
import type { HarnessStatus, ProviderStatus } from "../lib/types";

/**
 * Where the Workbench shows. The Workbench is a separate view main lays over this window, so this box reports its
 * on-screen rectangle (clipped to the stage) every frame it changes, and hides the view while the task drawer or the
 * ⌘K palette covers the stage (a native view would sit on top of them) or when the box is scrolled out of sight.
 */
export function HarnessFrame({ hash, height, className = "" }: { hash: string; height?: number; className?: string }) {
  const ref = useRef<HTMLDivElement>(null); const st = useHarness();
  const ready = st?.state === "ready" && Boolean(st.workbench);
  useEffect(() => {
    if (!ready) { api.harnessHide(); return; }
    let raf = 0, last = "";
    const tick = () => {
      const el = ref.current; const stage = document.querySelector(".stage");
      let b: { x: number; y: number; width: number; height: number } | null = null;
      if (el && stage && !document.querySelector(".scrim, .palette, [data-overlay]")) {
        // Inside the frame's hairline, so the Switchyard outlines the Workbench instead of the view covering the outline.
        // getBoundingClientRect is in on-screen px, but clientLeft/clientWidth are layout px before the app's CSS zoom
        // (theme.css html { zoom: .78 }): scale them, or the view comes out 1/0.78 too big and spills over the page.
        const o = el.getBoundingClientRect(), s = stage.getBoundingClientRect();
        const k = el.offsetWidth ? o.width / el.offsetWidth : 1;
        const r = { left: o.left + el.clientLeft * k, top: o.top + el.clientTop * k, right: o.left + (el.clientLeft + el.clientWidth) * k, bottom: o.top + (el.clientTop + el.clientHeight) * k };
        const x = Math.max(r.left, s.left), y = Math.max(r.top, s.top), w = Math.min(r.right, s.right) - x, h = Math.min(r.bottom, s.bottom) - y;
        if (w >= 240 && h >= 120) b = { x, y, width: w, height: h };
      }
      const key = b ? `${Math.round(b.x)},${Math.round(b.y)},${Math.round(b.width)},${Math.round(b.height)}` : "hidden";
      if (key !== last) { last = key; if (b) api.harnessShow(b, hash); else api.harnessHide(); }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); api.harnessHide(); };
  }, [hash, ready]);
  // The Workbench wears its own look. The native view is a plain rectangle, so the frame is square
  // (a rounded hairline would leave the view's corners poking past it), and behind the view is the Workbench's dark
  // backdrop (workbench theme.css --groupped-background), so a resize that lags a frame shows no switchyard ink.
  return <div ref={ref} className={`harness-frame ${className}`} style={{ borderRadius: 0, ...(ready ? { background: "#1e1e1e" } : {}), ...(height ? { height } : {}) }}>
    {!ready && <div className="harness-off"><EngineLine st={st} /></div>}
  </div>;
}

const STATE: Record<HarnessStatus["state"], { s: "go" | "caution" | "nogo" | "hold" | "unknown"; label: string }> = {
  ready: { s: "go", label: "engine running" }, starting: { s: "hold", label: "engine starting" }, down: { s: "nogo", label: "engine down" },
  missing: { s: "nogo", label: "no engine" }, off: { s: "unknown", label: "engine off" },
};
/** One line: the engine's state, and why when it is not running, with a restart. */
export function EngineLine({ st }: { st: HarnessStatus | null }) {
  const [busy, setBusy] = useState(false);
  if (!st) return <span className="muted small">The Harness runs only in the desktop app.</span>;
  const x = STATE[st.state];
  return <span className="row nowrap" style={{ gap: 8, minWidth: 0 }}>
    <Dot s={x.s} /><span className="small" style={{ color: "var(--fg)" }}>{x.label}</span>
    {st.state === "ready" && !st.workbench && <span className="small c-caution">the Workbench bundle is missing (npm run workbench)</span>}
    {st.error && <span className="small muted ellipsis" title={st.error}>{st.error}</span>}
    {st.state !== "ready" && st.state !== "starting" && <Button small disabled={busy} onClick={() => { setBusy(true); void api.harnessRestart().finally(() => setBusy(false)); }}>Start engine</Button>}
  </span>;
}

const SIGN_IN: Record<ProviderStatus["providerId"], { name: string; how: string }> = {
  claude: { name: "Claude Code", how: "In Terminal: run claude, then /login (a Pro or Max plan)" },
  codex: { name: "Codex", how: "In Terminal: run codex login (ChatGPT sign-in)" },
};
/** A signed-in account's plan windows as one line: "5-hour 24% · week 68%", "week 23%" (a Codex Pro plan
 * reports only its week), or plainly that the subscription has not reported them since the engine started. */
export function planText(p: ProviderStatus): string {
  const parts = [p.fiveHour != null && `5-hour ${Math.round(p.fiveHour)}%`, p.weekly != null && `week ${Math.round(p.weekly)}%`].filter(Boolean);
  if (parts.length) return parts.join(" · ");
  return p.reported === false || p.reported === undefined ? `signed in · plan windows not reported by ${p.providerId === "codex" ? "Codex" : "Claude"} yet` : "signed in";
}
/** Whether this Mac has a Claude Code and a Codex sign-in (existence only; the Switchyard never handles credentials). */
export function SignIns() {
  const st = useHarness(); const [ps, setPs] = useState<ProviderStatus[] | null>(null); const [err, setErr] = useState<string | null>(null);
  const ready = st?.state === "ready";
  useEffect(() => { if (!ready) return; let on = true; api.harnessProviders().then((p) => { if (on) { setPs(p); setErr(null); } }, (e: Error) => { if (on) setErr(e.message); }); return () => { on = false; }; }, [ready]);
  if (!ready) return <span className="muted small">Sign-ins show once the engine runs.</span>;
  if (err) return <span className="small c-caution">{err}</span>;
  if (!ps) return <span className="muted small">Checking sign-ins…</span>;
  return <span className="row" style={{ gap: 14 }}>{ps.map((p) => { const k = SIGN_IN[p.providerId]; const on = p.credentials === "available"; return <span key={p.providerId} className="row nowrap" style={{ gap: 6 }} title={on ? `${k.name}: signed in on this Mac${p.enabled ? "" : " (turned off in the engine)"}` : k.how}>
    <Dot s={on ? "go" : "caution"} /><span className="small" style={{ color: "var(--fg)" }}>{k.name}</span>
    {on ? <Pill>{planText(p)}</Pill> : <span className="small c-caution">{k.how}</span>}
  </span>; })}</span>;
}
