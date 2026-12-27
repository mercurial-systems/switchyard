import {Action} from "@fund/controls";
import { Button } from "@fund/controls";
import { useLayoutEffect, useRef, useState } from "react";
import { Globe, Hand, ShieldAlert, Undo2, X } from "lucide-react";
import type { BrowserLogEntry, BrowserState } from "@shared/browser";
import { useBrowser } from "../state/browserStore";

/**
 * The agent's browser: status bar, tabs, the live page (a native view main places over the
 * `data-browser-viewport` box), security notices and the action log. `hidden` lifts the native
 * view away so overlays like the command palette are not covered by it.
 */
export function BrowserPane({ variant, hidden = false }: { variant: "docked" | "page"; hidden?: boolean }) {
    const browser = useBrowser();
    const active = browser.tabs.find((tab) => tab.id === browser.activeTabId) ?? null;
    return (
        <div className={`flex min-h-0 min-w-0 flex-1 ${variant === "page" ? "flex-row" : "flex-col"} bg-canvas`}>
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                <StatusBar browser={browser} />
                {browser.tabs.length > 1 ? <Tabs browser={browser} /> : null}
                {active ? (
                    <div className="flex items-center gap-2 border-b border-line px-3 py-1.5 font-mono text-[10px] text-ink-3">
                        <Globe size={11} className="shrink-0" />
                        <span className="truncate" title={active.url}>{active.url}</span>
                        {active.loading ? <span className="ml-auto shrink-0 text-ink-2">loading…</span> : null}
                        {browser.tabs.length === 1 ? <Action className="ml-auto shrink-0 text-ink-3 hover:text-ink" onClick={() => void window.runway.browserCloseTab(active.id)} aria-label="Close tab"><X size={11} /></Action> : null}
                    </div>
                ) : null}
                <Notices browser={browser} />
                {active ? <Viewport hidden={hidden} /> : <EmptyBrowser />}
                {variant === "docked" ? <ActionLog entries={browser.log.slice(0, 4)} compact /> : null}
            </div>
            {variant === "page" ? (
                <aside className="flex w-[300px] shrink-0 flex-col border-l border-line bg-panel">
                    <div className="px-4 pb-2 pt-4 text-[9px] uppercase tracking-[0.16em] text-ink-3">Action log</div>
                    <ActionLog entries={browser.log} />
                </aside>
            ) : null}
        </div>
    );
}

function StatusBar({ browser }: { browser: BrowserState }) {
    const founder = browser.control === "founder";
    const acting = !founder && !!browser.action;
    const text = founder
        ? browser.handoff ? `Your turn: ${browser.handoff.reason}` : "You have control. The agent is paused."
        : browser.action ?? (browser.tabs.length ? "Agent has control" : "Agent browser");
    return (
        <div className={`flex min-h-10 items-center gap-2.5 border-b px-3 ${founder && browser.handoff ? "border-ember/30 bg-ember/[0.06]" : "border-line bg-panel"}`} data-browser-status>
            <span className={founder ? "size-1.5 shrink-0 rounded-full bg-ember" : acting ? "signal-dot shrink-0" : "size-1.5 shrink-0 rounded-full bg-ink-3"} />
            <span className={`min-w-0 flex-1 truncate text-[11px] ${founder && browser.handoff ? "text-ember" : acting ? "text-ink" : "text-ink-2"}`} title={text}>{text}</span>
            {browser.tabs.length ? (founder ? (
                <Button size="sm" variant="default" onClick={() => void window.runway.browserHandBack()}><Undo2 size={12} /> Hand back</Button>
            ) : (
                <Button size="sm" variant="outline" onClick={() => void window.runway.browserTakeOver()}><Hand size={12} /> Take over</Button>
            )) : null}
        </div>
    );
}

function Tabs({ browser }: { browser: BrowserState }) {
    return (
        <div className="flex gap-1 overflow-x-auto border-b border-line px-2 py-1.5" role="tablist" aria-label="Browser tabs">
            {browser.tabs.map((tab) => (
                <div key={tab.id} role="tab" aria-selected={tab.id === browser.activeTabId} className={`group flex max-w-[180px] shrink-0 items-center gap-1.5 rounded-md border px-2 py-1 text-[10px] ${tab.id === browser.activeTabId ? "border-line-strong bg-raised text-ink" : "border-transparent text-ink-3 hover:bg-card"}`}>
                    <Action className="truncate" onClick={() => void window.runway.browserSelectTab(tab.id)} title={tab.url}>{tab.title || hostOf(tab.url)}</Action>
                    <Action className="shrink-0 opacity-50 hover:opacity-100" onClick={() => void window.runway.browserCloseTab(tab.id)} aria-label={`Close ${tab.title || "tab"}`}><X size={10} /></Action>
                </div>
            ))}
        </div>
    );
}

function Notices({ browser }: { browser: BrowserState }) {
    const [dismissed, setDismissed] = useState(0);
    const active = browser.tabs.find((tab) => tab.id === browser.activeTabId);
    const notices = browser.notices.filter((notice) => notice.id > dismissed && notice.tabId === active?.id && notice.url === active.url);
    if (!notices.length) return null;
    return (
        <div role="alert" className="border-b border-ember/25 bg-ember/[0.05] px-3 py-2 text-[11px]">
            <div className="mb-1 flex items-center gap-2 text-ember">
                <ShieldAlert size={12} />
                <span className="flex-1">This page contains text aimed at AI agents. Raise showed it to you and told the agent not to follow it.</span>
                <Action className="text-ink-3 hover:text-ink" onClick={() => setDismissed(Math.max(...notices.map((notice) => notice.id)))} aria-label="Dismiss security notice"><X size={11} /></Action>
            </div>
            <ul className="space-y-1 pl-5">
                {notices.slice(0, 3).map((notice) => <li key={notice.id} className="list-disc font-mono text-[10px] leading-4 text-ink">“{notice.excerpt}”</li>)}
            </ul>
        </div>
    );
}

/** Reports its box to main, which lays the native page view exactly over it. */
function Viewport({ hidden }: { hidden: boolean }) {
    const ref = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const element = ref.current;
        if (!element) return;
        let last = "";
        const report = () => {
            const rect = element.getBoundingClientRect();
            // A native research tab floats above the shell. Hide it for both
            // Switchyard overlays and the menus in this page.
            const overlay = document.querySelector(".scrim,.palette,[data-overlay],.sy-veil,dialog[open],[role=dialog],[role=menu],:popover-open");
            const bounds = hidden || overlay || !rect.width || !rect.height ? null
                : { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
            const key = JSON.stringify(bounds);
            if (key === last) return;
            last = key;
            void window.runway.setBrowserBounds(bounds);
        };
        report();
        const observer = new ResizeObserver(report);
        observer.observe(element);
        const overlays = new MutationObserver(report);
        overlays.observe(document.body, {subtree:true, childList:true, attributes:true, attributeFilter:["open","data-overlay"]});
        document.addEventListener("toggle", report, true);
        window.addEventListener("resize", report);
        window.addEventListener("scroll", report, true);
        return () => {
            observer.disconnect();
            window.removeEventListener("resize", report);
            overlays.disconnect();
            document.removeEventListener("toggle", report, true);
            window.removeEventListener("scroll", report, true);
            void window.runway.setBrowserBounds(null);
        };
    }, [hidden]);
    return <div ref={ref} data-browser-viewport className="min-h-0 flex-1 bg-card" />;
}

function EmptyBrowser() {
    return (
        <div className="flex min-h-0 flex-1 items-center justify-center px-8">
            <div className="max-w-xs text-center">
                <Globe className="mx-auto mb-3 text-ink-3" size={22} strokeWidth={1.2} />
                <p className="text-xs leading-5 text-ink-2">The agent's browser opens here when it starts browsing.</p>
                <p className="mt-2 text-[10px] leading-4 text-ink-3">Its own profile, separate from Raise. Submits wait for your approval; logins and CAPTCHAs come to you.</p>
            </div>
        </div>
    );
}

function ActionLog({ entries, compact = false }: { entries: BrowserLogEntry[]; compact?: boolean }) {
    if (!entries.length) return compact ? null : <p className="px-4 text-[11px] text-ink-3">No browser actions yet.</p>;
    return (
        <ol className={compact ? "border-t border-line px-3 py-1.5" : "min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-3"} aria-label="Browser action log">
            {entries.map((entry) => (
                <li key={entry.id} className={`flex items-baseline gap-2 rounded px-2 ${compact ? "py-0.5" : "py-1.5 hover:bg-card"} text-[10px]`}>
                    <span className={`size-1.5 shrink-0 translate-y-[-1px] rounded-full ${dot(entry.outcome)}`} />
                    <span className="w-11 shrink-0 font-mono text-[9px] text-ink-3">{entry.actor === "founder" ? "you" : entry.actor}</span>
                    <span className={`min-w-0 flex-1 ${compact ? "truncate" : "break-words"} text-ink`} title={entry.text}>{entry.text}</span>
                    {!compact ? <time className="shrink-0 font-mono text-[9px] text-ink-3">{new Date(entry.at).toLocaleTimeString()}</time> : null}
                </li>
            ))}
        </ol>
    );
}

function dot(outcome: BrowserLogEntry["outcome"]): string {
    return outcome === "ok" ? "bg-signal/70" : outcome === "pending" ? "bg-ember" : outcome === "blocked" ? "bg-gold" : "bg-danger";
}

function hostOf(url: string): string {
    try { return new URL(url).host; } catch { return url; }
}
