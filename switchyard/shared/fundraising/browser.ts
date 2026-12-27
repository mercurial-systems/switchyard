import { z } from "zod";

/** What the renderer sees of the agent browser. The pages themselves are native views owned by main. */
export interface BrowserTab {
    id: string;
    url: string;
    title: string;
    /** ID of the session that opened the tab; handback and submit outcomes go there. */
    sessionId: string | null;
    loading: boolean;
}

export interface BrowserLogEntry {
    id: number;
    at: number;
    actor: "agent" | "founder" | "runway";
    tabId: string | null;
    text: string;
    outcome: "ok" | "blocked" | "pending" | "error";
}

export interface SecurityNotice {
    id: number;
    at: number;
    tabId: string;
    url: string;
    /** The page text that looked like instructions to an AI. Shown to the founder, never obeyed. */
    excerpt: string;
}

export interface BrowserState {
    tabs: BrowserTab[];
    activeTabId: string | null;
    /** Who may act. While the founder holds it, every agent action is refused. */
    control: "agent" | "founder";
    /** Why the founder was asked to take over (CAPTCHA, password, …), until handback. */
    handoff: { kind: string; reason: string } | null;
    /** The agent action in flight, for the status bar. */
    action: string | null;
    log: BrowserLogEntry[];
    notices: SecurityNotice[];
}

export const emptyBrowserState: BrowserState = { tabs: [], activeTabId: null, control: "agent", handoff: null, action: null, log: [], notices: [] };

export const browserBoundsSchema = z.object({ x: z.number(), y: z.number(), width: z.number().min(0), height: z.number().min(0) }).nullable();
export type BrowserBounds = z.infer<typeof browserBoundsSchema>;
