// One shared snapshot for the whole renderer. Loaded once, reloaded whenever main pushes switchyard:changed (the event
// log changed: an agent's CLI, a run, or our own append). Reloads coalesce: at most one in flight plus one queued.
import { useSyncExternalStore } from "react";
import { api, normalize, type RunOpts } from "./api";
import type { SwitchyardEvent, LiveRun, Snapshot } from "./types";

type State = { snapshot: Snapshot | null; loading: boolean; error: string | null; loadedAt: number | null; /** no company in this folder yet */ setup: boolean };
let state: State = { snapshot: null, loading: true, error: null, loadedAt: null, setup: false };
const subs = new Set<() => void>();
const emit = (next: Partial<State>) => { state = { ...state, ...next }; subs.forEach((f) => f()); };

// IPC returns a fresh JSON tree even for an unrelated event. Preserve the
// roster identity so a new log line does not regenerate every Workbench PNG.
let rosterKey: string | undefined;
let inflight: Promise<void> | null = null; let again = false;
/** Re-read the log now. Safe to call often. */
export function reload(): Promise<void> {
  if (inflight) { again = true; return inflight; }
  inflight = (async () => {
    do {
      again = false;
      try {
        const snapshot = await api.load();
        const key = JSON.stringify(snapshot.roster);
        if (state.snapshot && key === rosterKey) snapshot.roster = state.snapshot.roster;
        rosterKey = key;
        emit({ snapshot, error: null, loading: false, loadedAt: Date.now(), setup: false });
      }
      catch (e) {
        // A folder with no company is not an error: it is a founder who has not set up yet.
        const fresh = !state.snapshot && Boolean((await api.info().catch(() => null))?.needsSetup);
        emit(fresh ? { setup: true, error: null, loading: false } : { error: (e as Error).message, loading: false });
      }
    } while (again);
  })().finally(() => { inflight = null; });
  return inflight;
}

// switchyard:changed fires once per appended line. With many agents writing that is many per second, and each reload
// re-reads the whole log and re-renders every view (the window churned and shook with ~16 live runs). Pushed changes are
// therefore throttled: at most one re-read every CHANGED_GAP_MS (leading + trailing, so the newest line always lands).
// The founder's own writes (append, startQueue, stopAll) still call reload() directly and land at once.
const CHANGED_GAP_MS = 400;
let changedTimer: ReturnType<typeof setTimeout> | null = null; let changedAt = 0;
function onChangedPushed() {
  if (changedTimer) return;
  const wait = Math.max(0, changedAt + CHANGED_GAP_MS - Date.now());
  changedTimer = setTimeout(() => { changedTimer = null; changedAt = Date.now(); void reload(); void refreshRuns(); }, wait);
}

let started = false;
function start() { if (started) return; started = true; void reload(); api.onChanged(onChangedPushed); }
const subscribe = (f: () => void) => { start(); subs.add(f); return () => { subs.delete(f); }; };

/** Append one event as the founder, then reload. Throws the plain rule reason when core refuses it. */
export async function append(type: string, data: Record<string, unknown>): Promise<SwitchyardEvent> {
  const ev = await api.append(type, data); await reload(); return ev;
}

/** { snapshot (null until the first load), loading, error, loadedAt, append, reload } */
export function useSwitchyard() {
  const s = useSyncExternalStore(subscribe, () => state);
  return { ...s, append, reload };
}

export const EMPTY: Snapshot = normalize({});
/** The snapshot, never null (EMPTY before the first load). App renders views only after a load, so views can use this. */
export function useSnapshot(): Snapshot { return useSyncExternalStore(subscribe, () => state.snapshot ?? EMPTY); }

// ------------------------------------------------------------------ live runs (main-process runtime)
// ponytail: renderer memory, newest 400 lines per run; the full raw stream is state/runs/<runId>.jsonl.
let runs: LiveRun[] = []; const runSubs = new Set<() => void>(); let runsStarted = false; let raf = 0;
const runEmit = () => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; runSubs.forEach((f) => f()); }); };
async function refreshRuns() {
  try { const fresh = await api.runList(); runs = fresh.map((r) => { const old = runs.find((x) => x.id === r.id); return old && old.tail.length > r.tail.length ? { ...r, tail: old.tail } : r; }); runEmit(); } catch { /* bridge missing: no runs */ }
}
function startRuns() {
  if (runsStarted) return; runsStarted = true; start(); void refreshRuns();
  api.onRunLine(({ runId, text }) => {
    if (!runs.some((x) => x.id === runId)) { void refreshRuns(); return; }
    runs = runs.map((x) => (x.id === runId ? { ...x, tail: [...x.tail, text].slice(-400) } : x)); runEmit();
  });
  api.onRunUsage(({ runId, tokens, cacheRead }) => { runs = runs.map((x) => (x.id === runId ? { ...x, tokens, cacheRead } : x)); runEmit(); });
}
const runSubscribe = (f: () => void) => { startRuns(); runSubs.add(f); return () => { runSubs.delete(f); }; };
/** Runs the app holds now (queued + running), each with its newest output lines. Finished runs live in snapshot.runs. */
export function useLiveRuns(): LiveRun[] { return useSyncExternalStore(runSubscribe, () => runs); }
/** True while one of the agent's runs is running in this app (its character talks). A boolean, so a streamed line
 * re-renders only the characters whose answer changed. */
export function useTalking(agentId: string | undefined): boolean { return useSyncExternalStore(runSubscribe, () => Boolean(agentId) && runs.some((r) => r.agentId === agentId && r.state === "running")); }
/** Start an agent run now (as the founder). runId starts a queued run.requested. Throws the reason when refused. */
export async function startRun(agentId: string, opts: RunOpts = {}): Promise<LiveRun> { const r = await api.runStart({ agentId, ...opts }); await refreshRuns(); return r; }
export async function stopRun(runId: string): Promise<boolean> { const ok = await api.runStop(runId); await refreshRuns(); return ok; }
/** Start fixing (as the founder): queue the department's eligible tasks; the app's pump works them. */
export async function startQueue(department: string) { const q = await api.queueStart(department); await reload(); await refreshRuns(); return q; }
/** The master STOP (as the founder): stops every session in every department; Resume is append("autonomy.resumed"). */
export async function stopAll(from: Parameters<typeof api.stopAll>[0] = "the top bar") { const r = await api.stopAll(from); await reload(); await refreshRuns(); return r; }
/** Re-read the queued and running runs now (after a write that queues or cancels one). */
export const refreshLiveRuns = () => refreshRuns();
