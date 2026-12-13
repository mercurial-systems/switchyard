// Switchyard data shapes: the roster and the events, and the snapshot exactly as core/store.mjs load() folds it
// (see the header of core/store.mjs). api.ts normalises only presence ("in review" -> "in_review") and fills
// defaults, so views read these shapes as-is.

export type Level = "executive" | "manager" | "employee";
export type Presence = "working" | "blocked" | "in_review" | "idle" | "off";
export type TaskStatus = "todo" | "in_progress" | "blocked" | "in_review" | "done" | "cancelled";
export type Priority = "P0" | "P1" | "P2" | "P3";
export type Severity = "S1" | "S2" | "S3" | "S4";
export type BlockerKind = "resource" | "access" | "dependency" | "decision" | "technical" | "other";
export type GoalLevel = "company" | "department" | "project";
/** core's department health (store.mjs health()): red = an open S1 item; amber = open blockers, blocked tasks or a decision waiting on the founder. */
export type Health = "green" | "amber" | "red";
/** Display status (the theme's status tokens). Colours mean status only. */
export type Status = "go" | "caution" | "nogo" | "hold" | "unknown";

export interface Agent {
  id: string; name: string; title: string; department: string; level: Level;
  reportsTo: string; dir: string; focus?: string; model?: string | null;
}
export interface Department {
  id: string; name: string; group: string; dir: string; executive: string; managers?: string[];
  /** false = this department's work is not code (its runs use the lighter model unless a task names a repo) */ code?: boolean;
  mission?: string; assets?: string[];
}
export interface Ceo { id: string; name: string; title: string; human: true; dir?: string }
export interface Roster { company: string; ceo: Ceo; groups: string[]; departments: Department[]; agents: Agent[]; profile?: { tools?: { id: string; name: string }[] } }

export interface SwitchyardEvent<D = Record<string, unknown>> { id: string; ts: string; actor: string; type: string; data: D }
export interface HistoryEntry { ts: string; actor: string; type: string; note?: string }
interface Entity { id: string; history: HistoryEntry[]; createdBy: string; createdAt: string; updatedAt: string }
export interface Refs { taskId?: string; goalId?: string; deliverableId?: string; decisionId?: string; blockerId?: string }
export interface Link { label: string; target: string }

export interface Goal extends Entity {
  title: string; outcome: string; level: GoalLevel; parentId: string | null; departments: string[]; ownerId: string | null;
  successCriteria: string[]; status: "active" | "achieved" | "dropped"; note: string; source: string | null;
}
export interface Handoff { ts: string; actor: string; fromDepartment: string; fromOwnerId: string | null; toDepartment: string; toOwnerId: string | null; note: string }
export interface Task extends Entity {
  title: string; goalId: string | null; department: string; ownerId: string | null; outcome: string; doneCriteria: string[];
  dependsOn: string[]; priority: Priority; collaborators: string[]; status: TaskStatus;
  /** set when another department asked for this work (lands unassigned in the executive's queue) */
  request: { fromDepartment: string; by: string } | null;
  handoffs: Handoff[]; deliverableIds: string[]; blockerIds: string[];
  /** the repo folders (under the company code root) its code runs change, each in its shared work folder on switchyard/<id> */
  repos: string[];
}
export interface Message {
  id: string; ts: string; actor: string; channel: string; text: string; refs: Refs; kind: "message" | "report" | "directive";
  /** @ids mentioned in the text (roster agents and the founder) */ mentions: string[]; seq: number;
}
export interface Deliverable extends Entity {
  taskId: string; title: string; summary: string; links: Link[]; checks: string[];
  submittedBy: string; reviewer: string; status: "submitted" | "approved" | "changes_requested" | "superseded";
  /** set when a newer deliverable on the task replaced this one before it was reviewed */ supersededBy?: string;
  note: string; reviewedBy: string | null; reviewedAt: string | null;
}
interface Routed extends Entity { severity: Severity; routedTo: string; status: "open" | "decided" | "resolved"; source: string | null; department: string | null; escalations: number;
  /** the enabled hard line this item touches, so it stays with the founder even in an autonomous department */ hardLine?: HardLine | null }
export interface Decision extends Routed {
  status: "open" | "decided"; title: string; context: string; options: string[]; recommendation: string | null; ifNoDecision: string | null;
  refs: Refs; requestedBy: string; choice: string | null; rationale: string | null; decidedBy: string | null; decidedAt: string | null;
  /** source "proposal": work an agent found on its round (core/rounds.mjs); a yes makes it the proposer's task */
  proposal?: { title: string; outcome: string; doneCriteria: string[]; department: string; ownerId: string; priority: string } | null;
  /** source "connection": an agent refused by a connected app asks to use it; Allow opens it to the agent's department */
  ask?: { connection: string; department: string; changes: boolean; agentId: string; tool: string | null } | null;
}
/** Company memory (core/lessons.mjs): one instruction a colleague doing this kind of work should follow, with where it came from. */
export interface LessonSource { kind?: string; event?: string; ref?: string; where?: string; deliverableId?: string; taskId?: string; by?: string | null; agentId?: string | null; at?: string }
/** One memory review (core/memoryReview.mjs): what it read and what it changed. */
export interface MemoryReview { id: string; ts: string; actor: string; since: string | null; until: string; items: number; added: number; merged: number; rewritten: number; retired: number; repeats: number; note: string; model: string | null; sources: Record<string, number>; error: string | null }
export interface Lesson {
  id: string; text: string; scope: "company" | "department" | "agent" | "person"; department: string | null; agentId: string | null; personId: string | null;
  how: "told" | "correction" | "outcome" | "inferred"; sources: LessonSource[]; repeats: number; needsRewrite: boolean;
  status: "active" | "retired"; mergedInto: string | null; retiredNote: string | null; createdBy: string; createdAt: string; updatedAt: string; seq: number;
}
/** Rounds (core/rounds.mjs): how often an agent looks for work nobody assigned, and what it watches. */
export interface Round { every: "off" | "hour" | "day" | "week"; watches: string[]; setBy: string; setAt: string }
/** A job from the library (core/jobs.mjs), with the department it would join in this company. */
export interface Job { id: string; title: string; mission: string; goals: string[]; watches: string[]; pitch: string; department: string | null }
export interface Blocker extends Routed {
  status: "open" | "resolved"; taskId: string | null; kind: BlockerKind; summary: string; needs: string;
  raisedBy: string; resolution: string | null; resolvedBy: string | null; resolvedAt: string | null;
}
export interface Directive { id: string; ts: string; actor: string; text: string; departments: string[] }
export interface PresenceEntry { state: Presence; taskId: string | null; note: string; since: string | null; runId: string | null }
export interface RunRecord {
  id: string; agentId: string; taskId: string | null; prompt: string;
  /** "round": an agent's regular look for work (core/rounds.mjs) */ kind?: string | null;
  /** lost = marked running but its process is gone without a run.finished; cancelled = withdrawn before it started */
  status: "requested" | "running" | "finished" | "lost" | "cancelled"; live: boolean;
  /** Start work / Start fixing: how it was asked for, its department queue (W-…), the deliverable a review run judges,
   * and why a run was stopped (core/queue.mjs QUIT_REASON = the app quit: the queue runs it again) */
  via?: RunVia | null; batchId?: string | null; deliverableId?: string | null; stopped?: string | null;
  /** decide/unblock runs: the decision or blocker the executive run was started to settle */ decisionId?: string | null; blockerId?: string | null;
  requestedBy: string | null; requestedAt: string | null; sessionId: string | null; pid: number | null;
  startedAt: string | null; finishedAt: string | null; exitCode: number | null; costUsd: number | null; summary: string | null;
  /** harness runs: sessionId is the engine agent id (the Workbench's #/session/<id>) */
  runtime?: Runtime; provider?: Provider | null; model?: string | null; permissionMode?: AccessMode | null;
  /** harness runs: tokens counted against the cap (input - cache reads + output), the cache reads beside them (not
   * counted), and the cap that stopped it */
  tokens?: number | null; cacheRead?: number | null; cap?: string | null;
}
export type Runtime = "harness" | "claude-cli";
export type RunVia = "start-work" | "queue" | "review" | "rework" | "resume" | "decide" | "unblock";
/** One task's place in a department work queue (core/queue.mjs queueItem). */
export type QueueItemState = "done" | "cancelled" | "running" | "queued" | "review" | "blocked" | "attention" | "skipped";
export interface QueueItem { taskId: string; state: QueueItemState; runId: string | null; note: string | null }
/** A department work queue (Start fixing): queue.started and its pause / resume / stop, with core's progress. */
export interface Queue extends Entity {
  department: string; taskIds: string[]; status: "running" | "paused" | "stopped";
  items: QueueItem[]; progress: Record<QueueItemState, number> & { total: number };
  /** nothing runs or waits to run; it wakes again if a reviewer asks for changes or a blocker is resolved */ finished: boolean;
}
/** "claude", "codex", or the id of a model source the founder turned on in Models. */
export type Provider = string;
export type AccessMode = "read_only" | "workspace_write" | "full_access";
/** A department's authority: supervised (decisions/blockers reach the executive, then the founder) or autonomous (the executive
 * decides within scope, access/resource blockers clear themselves, runs take the full-access profile). */
export type Authority = "autonomous" | "supervised";
/** The lines that stay founder-only even in an autonomous department (each can be switched off by the founder). */
export type HardLine = "funds" | "destructive" | "secrets" | "humanAccess" | "outbound";
export type AutonomyActionKind = "code" | "merge" | "deploy" | "server" | "grant" | "decision";
/** One privileged step an autonomous run took, recorded by the agent (switchyard tool) or the Switchyard runtime. */
export interface AutonomyAction { id: string; ts: string; actor: string; runId: string | null; agentId: string | null; kind: AutonomyActionKind; summary: string; target: string | null }
/** An answer the founder gave in the Harness to a question a session asked (core rule harness.approval). */
export interface Approval { id: string; ts: string; actor: string; agentId: string | null; runId: string | null; sessionId: string; questionId: string | null; question: string; answer: string }
export interface AccessGrant { scope: string; note: string; ts: string; by: string }
export interface Settings {
  maxConcurrentRuns: number;
  /** the caps are off by default: null = no cap, a number enforces it */
  runBudgetUsd: number | null; runTokenCap: number | null; runMinutes: number | null;
  defaultModel: string | null; defaultModelClaude: string | null; defaultModelCodex: string | null; autonomy: Record<string, "manual" | "auto">;
  /** authority per department; `default` is the company-wide setting (autonomous unless the founder changes it) */ authority: Record<string, Authority>;
  /** the departments whose executive is the founder (derived from the roster): supervised until the founder sets them otherwise */ founderLed?: string[];
  /** each hard line true = stays founder-only, false = the founder turned it off */ hardLines: Record<HardLine, boolean>;
  /** the master STOP (top bar): no session starts in any department, live ones stop, queues hold, nothing settles on its
   * own; true for a log that never set it */ autonomyPaused: boolean;
  /** when the current stop began (null when it is only the default of a log that never set it) */ pausedAt: string | null;
  /** code runs wait while the SSD has less free space than this (GB; 0 = no floor) */ diskFloorGb: number;
  /** off by default: the 5-hour-window pause only when the founder turns it on */ planPause: boolean;
  runtime: Runtime; provider: Provider; providerDept: Record<string, Provider>; providerAgent: Record<string, Provider>;
  /** the model a source uses when none is named (Models) */ defaultModels?: Record<string, string>;
  /** where code runs go; unset = Claude (Opus 5.5) */ codingProvider?: Provider | null;
  /** live runs one department work queue may have at once: 1 = serial (default) to 8 */ maxRunsPerDepartment: number;
  /** Resume puts every department with ready, owned tasks to work (system-started queues) */ allHands?: boolean;
  /** MB the Mac keeps free before another run starts; 0 = off */ memFloorMb?: number;
}

/** core's per-department numbers (snapshot.byDepartment[deptId]). */
export interface DeptSummary {
  id: string; name: string; group: string; executive: string; agents: number; working: number;
  openTasks: number; unassigned: number; byStatus: Partial<Record<TaskStatus, number>>; openBlockers: number; openDecisions: number;
  pendingReviews: number; health: Health;
  /** Start fixing: the task ids a new queue would take now (P0 first, then oldest), and the open queue's id */
  eligible: string[]; queueId: string | null;
}
/** core's Founder's Office (snapshot.ceo): only what is routed to the founder. */
export interface CeoOffice {
  decisions: Decision[]; blockers: Blocker[]; reviews: Deliverable[]; directives: Directive[]; reports: Message[];
  goals: (Goal & { objectives: { id: string; title: string; status: Goal["status"]; departments: string[]; ownerId: string | null }[]; tasks: { total: number; done: number; blocked: number; inReview: number } })[];
  pulse: { department: string; name: string; executive: string; report: { id: string; ts: string; actor: string; text: string } | null; statedHealth: Health | null; health: Health }[];
  recentlyApproved: Deliverable[];
}

export interface Snapshot {
  home: string | null; stateDir: string | null;
  /** the founder's id (roster.ceo.id) */ founderId: string;
  roster: Roster;
  goals: Goal[]; tasks: Task[]; messages: Message[]; deliverables: Deliverable[]; decisions: Decision[];
  blockers: Blocker[]; directives: Directive[]; runs: RunRecord[]; queues: Queue[];
  /** agent id -> grants beyond the default (the founder's access.granted) */
  access: Record<string, AccessGrant[]>;
  /** agent id -> computed presence. */
  presence: Record<string, PresenceEntry>;
  settings: Settings;
  approvals: Approval[];
  /** privileged steps recorded in autonomous departments (newest last) */
  autonomyActions: AutonomyAction[];
  events: SwitchyardEvent[];
  /** company memory (core/lessons.mjs) */ lessons: Lesson[];
  /** the memory reviews, newest last (core/memoryReview.mjs) */ memoryReviews: MemoryReview[];
  /** agent id -> rounds (core/rounds.mjs) */ rounds: Record<string, Round>;
  corruptLines: number;
  byDepartment: Record<string, DeptSummary>;
  ceo: CeoOffice;
}

// ---- main-process bridge payloads
export interface DirEntry { name: string; path: string; dir: boolean; size: number; mtime: number }
export interface FileContent { path: string; text: string; size: number; mtime: number }
/** A run the app runtime knows now: queued (run.requested, not started) or running in this app. `tail` = newest output lines as text. */
export interface LiveRun {
  id: string; agentId: string; taskId: string | null; state: "queued" | "running"; pid: number | null; startedAt: number | null; tail: string[]; note?: string; runtime?: Runtime; sessionId?: string | null;
  /** queued: place in line (null = not waiting for a slot: paused, manual or refused), held by a plan window */ place?: number | null; plan?: boolean;
  via?: RunVia | null; batchId?: string | null;
  /** running harness runs: tokens counted toward the cap so far, and cache reads beside them */ tokens?: number | null; cacheRead?: number | null;
}
export interface RunUsage { runId: string; tokens: number; cacheRead: number }
export interface RunLine { runId: string; text: string; line: string }
/** First run (core/setup.mjs): what the setup screens offer, the founder's answers, and the proposed company. */
export interface SetupTool { id: string; name: string; kind: string; kindName?: string }
export interface SetupOptions { industries: { id: string; name: string; note: string }[]; stages: { id: string; name: string; note: string }[]; tools: SetupTool[]; groups: string[]; home: string; needsSetup: boolean; claude: boolean; user: string }
export interface SetupAnswers { founder: { name: string }; company: string; what: string; customers: string; industry: string; stage: string; goal: string; tools: SetupTool[]; importDepts?: string[]; importNotes?: string }
export interface SetupRole { title: string; focus: string; name?: string }
export interface SetupTeam extends SetupRole { roles: SetupRole[] }
export interface SetupDept { key?: string; id?: string; name: string; group: string; code?: boolean; mission: string; lead: { title: string; name?: string }; teams: SetupTeam[] }
export interface SetupPlan extends SetupAnswers { departments: SetupDept[]; more?: SetupDept[]; groups?: string[] }
export interface SwitchyardInfo {
  /** this folder has no company yet: show the setup screens */ needsSetup?: boolean;
  electron: boolean; home: string; stateDir: string; version: string; core: string; claude: string | null; packaged: boolean; harness?: HarnessStatus;
  /** a test window (scratch state or home, or a smoke run): the TEST banner and title */ test?: boolean;
  /** the core this app runs, and why it is not the Switchyard folder's (a version mismatch) */ coreVersion?: number | null; coreNotice?: string | null;
}
/** electron/harness.cjs status(): the engine the app supervises. */
export interface HarnessStatus {
  state: "off" | "missing" | "starting" | "ready" | "down"; error: string | null; since: number; attached?: boolean; retryInMs?: number;
  home: string; engine: string | null; codex: string | null; settingsFile: string; workbench: string | null;
}
/** A Claude or Codex sign-in on this Mac, as the engine's provider scan sees it (existence only), with plan windows. */
export interface ProviderStatus { providerId: Provider; credentials: "available" | "missing" | "error" | "unknown"; enabled: boolean; fiveHour: number | null; weekly: number | null; /** false: the engine holds no plan reading for this account yet */ reported?: boolean }
export interface HarnessNotice { kind: "question" | "finished"; sessionId: string; title: string | null; agentId: string | null }
/** core/runtime.mjs readRunLog: a run's saved output, parsed. */
export interface RunLog {
  runId: string; path: string; missing: boolean; lines: string[]; truncated: number; sessionId: string | null; model: string | null;
  result: { subtype: string | null; costUsd: number | null; turns: number | null; durationMs: number | null; text: string | null; isError: boolean } | null;
}
