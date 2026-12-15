// The renderer's only door to the switchyard: window.switchyard (electron/preload.cjs). Every call returns data or throws an
// Error whose message is the plain reason (rule errors from core/rules.mjs come through verbatim).
// In a plain browser (`npm run dev`) there is no bridge: load() reads GET /fixture.json (vite.config.ts) and every
// write throws "read-only preview".
import { setCastOrder } from "./characters";
import type { AccessMode, SetupAnswers, SetupOptions, SetupPlan, SwitchyardEvent, SwitchyardInfo, DirEntry, FileContent, HarnessNotice, HarnessStatus, LiveRun, PresenceEntry, ProviderStatus, Queue, RunLine, RunLog, RunUsage, Snapshot } from "./types";

interface Bridge {
  load(): Promise<unknown>;
  append(type: string, data: unknown): Promise<SwitchyardEvent>;
  readFile(path: string): Promise<FileContent>;
  listDir(path: string): Promise<DirEntry[]>;
  runStart(opts: RunOpts & { agentId: string }): Promise<LiveRun>;
  runStop(runId: string): Promise<boolean>;
  runList(): Promise<LiveRun[]>;
  runLog(runId: string): Promise<RunLog>;
  queueStart(department: string): Promise<Queue & { errors: string[] }>;
  stopAll(from: string): Promise<{ stopped: number; aborted: number }>;
  onRunUsage(cb: (m: RunUsage) => void): () => void;
  openPath(path: string): Promise<boolean>;
  info(): Promise<SwitchyardInfo>;
  setupOptions(): Promise<SetupOptions>;
  setupDraft(answers: SetupAnswers): Promise<SetupPlan>;
  setupTailor(answers: SetupAnswers): Promise<SetupPlan>;
  setupCreate(plan: SetupPlan): Promise<{ company: string; departments: number; agents: number; files: number; home: string }>;
  onChanged(cb: () => void): () => void;
  onRunLine(cb: (m: RunLine) => void): () => void;
  harnessStatus(): Promise<HarnessStatus>;
  harnessProviders(): Promise<ProviderStatus[]>;
  harnessRestart(): Promise<boolean>;
  harnessShow(bounds: { x: number; y: number; width: number; height: number }, hash: string): void;
  harnessHide(): void;
  harnessCast(cast: { agents: Record<string, { name: string; title: string; frames: { open: string; blink: string; talk: string } }> }): void;
  onHarnessState(cb: (s: HarnessStatus) => void): () => void;
  onHarnessNotice(cb: (n: HarnessNotice) => void): () => void;
  onNavigate(cb: (route: string) => void): () => void;
}
/** access: harness runs only (read_only or workspace_write in the role folder); without it core decides from the task. */
export type RunOpts = { taskId?: string; prompt?: string; runId?: string; access?: AccessMode };
declare global { interface Window { switchyard?: Bridge } }

const b = typeof window !== "undefined" ? window.switchyard : undefined;
export const isElectron = Boolean(b);

/** "Error invoking remote method 'switchyard:append': SwitchyardRuleError: only the founder may …" -> "only the founder may …" */
function clean(e: unknown): Error {
  const m = String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': /, "").replace(/^[A-Za-z]*Error: /, "");
  return new Error(m);
}
async function call<T>(f: () => Promise<T>): Promise<T> { try { return await f(); } catch (e) { throw clean(e); } }
function preview(): never { throw new Error("read-only preview: open the Switchyard in the desktop app to make changes"); }

const LISTS = ["goals", "tasks", "messages", "deliverables", "decisions", "blockers", "directives", "runs", "queues", "events", "lessons"] as const;
/** core's snapshot as-is, except presence "in review" -> "in_review" and defaults for anything missing. */
export function normalize(raw: unknown): Snapshot {
  const s = { ...(raw as Record<string, unknown>) };
  for (const k of LISTS) if (!Array.isArray(s[k])) s[k] = [];
  s.tasks = (s.tasks as Record<string, unknown>[]).map((t) => (Array.isArray(t.repos) ? t : { ...t, repos: [] }));
  const pres: Record<string, PresenceEntry> = {};
  for (const [id, v] of Object.entries((s.presence as Record<string, PresenceEntry>) ?? {})) pres[id] = { ...v, state: (v.state as string) === "in review" ? "in_review" : v.state };
  s.presence = pres;
  const r = (s.roster ?? {}) as Partial<Snapshot["roster"]>;
  s.roster = { company: r.company ?? "", ceo: r.ceo ?? { id: "founder", name: "Founder", title: "Founder", human: true }, groups: r.groups ?? [], departments: r.departments ?? [], agents: r.agents ?? [], ...(r.profile ? { profile: r.profile } : {}) };
  if (typeof s.founderId !== "string" || !s.founderId) s.founderId = (s.roster as Snapshot["roster"]).ceo.id;
  setCastOrder((s.roster as Snapshot["roster"]).departments.map((d) => d.id));   // the nth department wears the nth colour
  const st = (s.settings ?? {}) as Partial<Snapshot["settings"]>;
  s.settings = { maxConcurrentRuns: 2, runBudgetUsd: null, defaultModel: null, defaultModelClaude: null, defaultModelCodex: null, runtime: "harness", provider: "claude", runTokenCap: null, runMinutes: null, maxRunsPerDepartment: 1, autonomyPaused: true, pausedAt: null, diskFloorGb: 50, planPause: false, ...st, autonomy: { ...(st.autonomy ?? {}) }, authority: { default: "autonomous", ...(st.authority ?? {}) }, hardLines: { funds: true, destructive: true, secrets: true, humanAccess: true, outbound: true, ...(st.hardLines ?? {}) }, providerDept: { ...(st.providerDept ?? {}) }, providerAgent: { ...(st.providerAgent ?? {}) } };
  if (!Array.isArray(s.approvals)) s.approvals = [];
  if (!Array.isArray(s.autonomyActions)) s.autonomyActions = [];
  s.access = s.access ?? {}; s.byDepartment = s.byDepartment ?? {}; s.rounds = s.rounds ?? {}; s.memoryReviews = s.memoryReviews ?? [];
  s.ceo = { decisions: [], blockers: [], reviews: [], directives: [], reports: [], goals: [], pulse: [], recentlyApproved: [], ...(s.ceo as object) };
  s.corruptLines = Number(s.corruptLines ?? 0);
  return s as unknown as Snapshot;
}

export const api = {
  async load(): Promise<Snapshot> {
    if (b) return normalize(await call(() => b.load()));
    const res = await fetch("./fixture.json"); const j = await res.json();
    if (!res.ok || (j && j.error)) throw new Error(j?.error || `fixture: HTTP ${res.status}`);
    return normalize(j);
  },
  /** Append one event as the founder. Returns the stored event (with its id and ts); throws the rule's reason when refused. */
  append: (type: string, data: Record<string, unknown>): Promise<SwitchyardEvent> => (b ? call(() => b.append(type, data)) : preview()),
  /** Markdown / JSON / text under SWITCHYARD_HOME, path relative to SWITCHYARD_HOME (or absolute inside it). */
  readFile: (path: string): Promise<FileContent> => (b ? call(() => b.readFile(path)) : preview()),
  /** Directory listing under SWITCHYARD_HOME ("" = the root); folders first. */
  listDir: (path = ""): Promise<DirEntry[]> => (b ? call(() => b.listDir(path)) : preview()),
  /** Start a run now (refused when the agent already has one or maxConcurrentRuns are live). runId starts a queued run.requested. */
  runStart: (opts: RunOpts & { agentId: string }): Promise<LiveRun> => (b ? call(() => b.runStart(opts)) : preview()),
  runStop: (runId: string): Promise<boolean> => (b ? call(() => b.runStop(runId)) : preview()),
  /** Runs queued (run.requested not yet started) and running in this app, each with its newest output lines. */
  runList: async (): Promise<LiveRun[]> => (b ? call(() => b.runList()) : []),
  /** A run's saved output (state/runs/<runId>.jsonl), parsed: readable lines, session, result with cost. */
  runLog: (runId: string): Promise<RunLog> => (b ? call(() => b.runLog(runId)) : preview()),
  /** Start fixing: a department work queue of its eligible tasks, as the founder; main's pump works it. */
  queueStart: (department: string): Promise<Queue & { errors: string[] }> => (b ? call(() => b.queueStart(department)) : preview()),
  /** The master STOP, as the founder: autonomy.paused, then every live session in every department is stopped. */
  stopAll: (from: "the top bar" | "the Founder's Office" | "the Review Room"): Promise<{ stopped: number; aborted: number }> => (b ? call(() => b.stopAll(from)) : preview()),
  onRunUsage: (cb: (m: RunUsage) => void): (() => void) => (b?.onRunUsage ? b.onRunUsage(cb) : () => {}),
  /** Reveal in Finder: a path under SWITCHYARD_HOME (relative ok). */
  openPath: (path: string): Promise<boolean> => (b ? call(() => b.openPath(path)) : preview()),
  info: async (): Promise<SwitchyardInfo> => (b ? call(() => b.info()) : { electron: false, home: "", stateDir: "", version: "preview", core: "", claude: null, packaged: false }),
  setupOptions: (): Promise<SetupOptions> => (b ? call(() => b.setupOptions()) : preview()),
  setupDraft: (answers: SetupAnswers): Promise<SetupPlan> => (b ? call(() => b.setupDraft(answers)) : preview()),
  setupTailor: (answers: SetupAnswers): Promise<SetupPlan> => (b ? call(() => b.setupTailor(answers)) : preview()),
  setupCreate: (plan: SetupPlan): Promise<{ company: string; departments: number; agents: number; files: number; home: string }> => (b ? call(() => b.setupCreate(plan)) : preview()),
  onChanged: (cb: () => void): (() => void) => (b ? b.onChanged(cb) : () => {}),
  onRunLine: (cb: (m: RunLine) => void): (() => void) => (b ? b.onRunLine(cb) : () => {}),
  // Verity Harness (electron/harness.cjs). In a plain browser there is no engine.
  harnessStatus: async (): Promise<HarnessStatus | null> => (b?.harnessStatus ? call(() => b.harnessStatus()) : null),
  harnessProviders: (): Promise<ProviderStatus[]> => (b ? call(() => b.harnessProviders()) : preview()),
  harnessRestart: (): Promise<boolean> => (b ? call(() => b.harnessRestart()) : preview()),
  harnessShow: (bounds: { x: number; y: number; width: number; height: number }, hash: string): void => b?.harnessShow?.(bounds, hash),
  harnessHide: (): void => b?.harnessHide?.(),
  /** Every agent's name and mascot frames, for the Workbench's /host/cast (its agents wear the same characters). */
  harnessCast: (cast: { agents: Record<string, { name: string; title: string; frames: { open: string; blink: string; talk: string } }> }): void => b?.harnessCast?.(cast),
  onHarnessState: (cb: (s: HarnessStatus) => void): (() => void) => (b?.onHarnessState ? b.onHarnessState(cb) : () => {}),
  onHarnessNotice: (cb: (n: HarnessNotice) => void): (() => void) => (b?.onHarnessNotice ? b.onHarnessNotice(cb) : () => {}),
  onNavigate: (cb: (route: string) => void): (() => void) => (b?.onNavigate ? b.onNavigate(cb) : () => {}),
};
