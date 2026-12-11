// The Harness as the renderer sees it: the engine's status (pushed by electron/harness.cjs) and the Workbench's notices
// (a session waiting on a person, a turn finished). Main owns the engine, the token and the Workbench view.
import { useSyncExternalStore } from "react";
import { api } from "./api";
import type { HarnessNotice, HarnessStatus } from "./types";

let status: HarnessStatus | null = null;
let notices: HarnessNotice[] = [];   // newest per session; kind "question" = that session waits on a person
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
let started = false;
function start() {
  if (started) return; started = true;
  void api.harnessStatus().then((s) => { status = s; emit(); }, () => {});
  api.onHarnessState((s) => { status = s; emit(); });
  api.onHarnessNotice((n) => { notices = [...notices.filter((x) => x.sessionId !== n.sessionId), n].slice(-100); emit(); });
}
const subscribe = (f: () => void) => { start(); subs.add(f); return () => { subs.delete(f); }; };

/** The engine's status, or null before main answers (or in a plain browser). */
export function useHarness(): HarnessStatus | null { return useSyncExternalStore(subscribe, () => status); }
/** Sessions whose latest notice is a question: they wait on a person. */
export function useWaiting(): HarnessNotice[] { return useSyncExternalStore(subscribe, () => notices).filter((n) => n.kind === "question"); }

/** The Workbench deep link for one session (engine agent id), or all sessions. */
export const sessionHash = (sessionId?: string | null) => (sessionId ? `#/session/${encodeURIComponent(sessionId)}` : "#/sessions");
