import { z } from "zod";
import type { Deck, DeckAction, DeckExport, DeckState, DeckSummary } from "./deck";
import type { Share, ShareHostStatus } from "./share";
import type { Approval, AuditEvent, CompanyProfile, DomainSnapshot, Metric, Raise } from "./domain";
import type { BrowserBounds, BrowserState } from "./browser";
import type { GraphBridge, GraphChange } from "./graph";
import type { PipelineBridge, PipelineSnapshot } from "./pipeline";
import type { DataroomBridge, DataroomSnapshot } from "./dataroom";
import type { Application, ApplicationsBridge } from "./applications";

export const PRODUCT_NAME = "Runway";

export const agentIdSchema = z.enum(["claude", "codex", "gemini", "switchyard"]);
export type AgentId = z.infer<typeof agentIdSchema>;

export const agentStatusSchema = z.object({
    id: agentIdSchema,
    label: z.string(),
    state: z.enum(["checking", "ready", "signin-required", "unavailable", "not-installed"]),
    version: z.string().nullable(),
    detail: z.string(),
    loginCommand: z.string().nullable(),
    installUrl: z.string().nullable(),
});
export type AgentStatus = z.infer<typeof agentStatusSchema>;

export const daemonStatusSchema = z.object({
    state: z.enum(["stopped", "starting", "ready", "error"]),
    detail: z.string().nullable(),
});
export type DaemonStatus = z.infer<typeof daemonStatusSchema>;

export const modelOptionSchema = z.object({
    agentId: agentIdSchema,
    providerId: z.string(),
    modelId: z.string(),
    label: z.string(),
    effort: z.string(),
});
export type ModelOption = z.infer<typeof modelOptionSchema>;

export const autonomyModeSchema = z.enum(["ask-every-step", "ask-external", "auto-internal", "full-access"]);
export type AutonomyMode = z.infer<typeof autonomyModeSchema>;

export function permissionModeForAutonomy(mode: AutonomyMode): "read_only" | "workspace_write" | "auto" | "full_access" {
    if (mode === "full-access") return "full_access";
    // Both ask modes let the agent's own permission requests reach the founder; read-only would
    // silently refuse them. External sends/submits are gated separately by the ApprovalBroker.
    if (mode === "ask-every-step") return "workspace_write";
    if (mode === "auto-internal") return "auto";
    return "workspace_write";
}

export const sessionSummarySchema = z.object({
    memberId: z.string().optional(),
    id: z.string(),
    title: z.string(),
    agentId: agentIdSchema,
    providerId: z.string(),
    modelId: z.string(),
    status: z.enum(["idle", "thinking", "working", "generating_tools", "running_tools"]),
    updatedAt: z.number(),
});
export type SessionSummary = z.infer<typeof sessionSummarySchema>;

export const textBlockSchema = z.object({
    type: z.literal("text"),
    text: z.string(),
});
export const reasoningBlockSchema = z.object({
    type: z.literal("reasoning"),
    text: z.string(),
});
export const toolBlockSchema = z.object({
    type: z.literal("tool"),
    id: z.string(),
    name: z.string(),
    status: z.enum(["running", "completed", "failed"]),
    arguments: z.unknown().optional(),
    result: z.unknown().optional(),
    presentation: z.unknown().optional(),
});
export const configurationBlockSchema = z.object({
    type: z.literal("configuration"),
    before: z.unknown().nullable(),
    after: z.unknown(),
});
export const compactionBlockSchema = z.object({
    type: z.literal("compaction"),
    status: z.enum(["running", "completed", "failed"]),
    trigger: z.enum(["manual", "automatic"]),
    tokensBefore: z.number().nullable(),
    tokensAfter: z.number().nullable(),
    failureReason: z.string().nullable(),
});
export const transcriptBlockSchema = z.discriminatedUnion("type", [
    textBlockSchema,
    reasoningBlockSchema,
    toolBlockSchema,
    configurationBlockSchema,
    compactionBlockSchema,
]);
export type TranscriptBlock = z.infer<typeof transcriptBlockSchema>;

export const transcriptMessageSchema = z.object({
    id: z.string(),
    role: z.enum(["user", "agent", "system", "service"]),
    createdAt: z.number(),
    blocks: z.array(transcriptBlockSchema),
});
export type TranscriptMessage = z.infer<typeof transcriptMessageSchema>;

export const questionOptionSchema = z.object({
    label: z.string(),
    description: z.string(),
});
export const questionPromptSchema = z.object({
    id: z.string(),
    header: z.string(),
    question: z.string(),
    multiSelect: z.boolean(),
    options: z.array(questionOptionSchema),
});
/** A foreign agent's own permission ask (Claude Code, Codex, ACP), surfaced as a pending question. */
export const permissionRequestSchema = z.object({
    title: z.string().nullable(),
    kind: z.string().nullable(),
    rawInput: z.unknown(),
    locations: z.array(z.object({ path: z.string(), line: z.number().nullable().optional() })),
    options: z.array(z.object({ name: z.string(), kind: z.string() })),
});
export type PermissionRequest = z.infer<typeof permissionRequestSchema>;

export const pendingQuestionSchema = z.object({
    id: z.string(),
    sessionId: z.string(),
    runId: z.string(),
    context: z.string().nullable(),
    questions: z.array(questionPromptSchema),
    permission: permissionRequestSchema.nullable(),
});
export type PendingQuestion = z.infer<typeof pendingQuestionSchema>;

export const sessionSnapshotSchema = z.object({
    summary: sessionSummarySchema,
    messages: z.array(transcriptMessageSchema),
    pendingQuestion: pendingQuestionSchema.nullable(),
    cursor: z.string().nullable(),
});
export type SessionSnapshot = z.infer<typeof sessionSnapshotSchema>;

/** Accents that keep ≥4.5:1 as text on every surface and under dark text as a fill (tests/settings.test.ts). */
export const accents = { shell: "#a9cff7", mint: "#64efc4", lime: "#c6f432", aqua: "#38e1ff", ice: "#dfe7f2" } as const;
export const accentSchema = z.enum(["shell", "mint", "lime", "aqua", "ice"]);
export type Accent = z.infer<typeof accentSchema>;

export const preferencesSchema = z.object({
    defaultAutonomy: autonomyModeSchema,
    accent: accentSchema,
    /** First-run checklist: contacts import is optional, and the founder can put the checklist away. */
    contactsSkipped: z.boolean(),
    firstRunDismissed: z.boolean(),
});
export type Preferences = z.infer<typeof preferencesSchema>;
export const defaultPreferences: Preferences = { defaultAutonomy: "ask-external", accent: "shell", contactsSkipped: false, firstRunDismissed: false };

export interface PrivacyStatus {
    keychain: boolean;
    domainDatabase: "encrypted";
    agentDatabases: "encrypted" | "plaintext" | "not created";
    dataRoom: "encrypted";
    shareHost: string;
    dataPath: string;
    auditCount: number;
}

export const bootstrapSchema = z.object({
    agents: z.array(agentStatusSchema),
    daemon: daemonStatusSchema,
    sessions: z.array(sessionSummarySchema),
    models: z.array(modelOptionSchema),
    activeSessionId: z.string().nullable(),
    defaultAgentId: agentIdSchema.nullable(),
    onboardingComplete: z.boolean(),
    preferences: preferencesSchema,
});
export type Bootstrap = z.infer<typeof bootstrapSchema>;

export const createSessionRequestSchema = z.object({
    memberId: z.string().min(1).max(160).optional(),
    agentId: agentIdSchema,
    title: z.string().trim().max(120).optional(),
});
export type CreateSessionRequest = z.infer<typeof createSessionRequestSchema>;

export const sendMessageRequestSchema = z.object({
    sessionId: z.string(),
    text: z.string().trim().min(1).max(100_000),
    delivery: z.enum(["queue", "steer"]).default("queue"),
    autonomy: autonomyModeSchema.default("ask-external"),
});
export type SendMessageRequest = z.infer<typeof sendMessageRequestSchema>;

export const answerQuestionRequestSchema = z.object({
    sessionId: z.string(),
    questionId: z.string(),
    answers: z.record(z.string(), z.array(z.string())),
});
export type AnswerQuestionRequest = z.infer<typeof answerQuestionRequestSchema>;

export const appEventSchema = z.discriminatedUnion("type", [
    z.object({ type: z.literal("agents"), agents: z.array(agentStatusSchema) }),
    z.object({ type: z.literal("daemon"), daemon: daemonStatusSchema }),
    z.object({ type: z.literal("sessions"), sessions: z.array(sessionSummarySchema) }),
    z.object({ type: z.literal("session.summary"), summary: sessionSummarySchema }),
    z.object({ type: z.literal("session.message"), sessionId: z.string(), message: transcriptMessageSchema }),
    z.object({
        type: z.literal("session.delta"),
        sessionId: z.string(),
        messageId: z.string(),
        blockIndex: z.number().int().nonnegative(),
        offset: z.number().int().nonnegative(),
        append: z.string(),
    }),
    z.object({ type: z.literal("session.deleted"), sessionId: z.string(), messageId: z.string() }),
    z.object({ type: z.literal("session.question"), sessionId: z.string(), question: pendingQuestionSchema.nullable() }),
    z.object({ type: z.literal("onboarding"), complete: z.boolean() }),
    z.object({ type: z.literal("preferences"), preferences: preferencesSchema }),
    z.object({ type: z.literal("domain"), snapshot: z.custom<DomainSnapshot>() }),
    z.object({ type: z.literal("browser"), state: z.custom<BrowserState>() }),
    z.object({ type: z.literal("graph"), change: z.custom<GraphChange>(), actor: z.string().nullable() }),
    z.object({ type: z.literal("deck"), state: z.custom<DeckState>(), actor: z.string() }),
    z.object({ type: z.literal("deck.shares"), shares: z.custom<Share[]>() }),
    z.object({ type: z.literal("deck.list"), decks: z.custom<DeckSummary[]>() }),
    z.object({ type: z.literal("pipeline"), snapshot: z.custom<PipelineSnapshot>() }),
    z.object({ type: z.literal("dataroom"), snapshot: z.custom<DataroomSnapshot>() }),
    z.object({ type: z.literal("applications"), applications: z.custom<Application[]>() }),
]);
export type AppEvent = z.infer<typeof appEventSchema>;

export interface RunwayBridge {
    bootstrap(): Promise<Bootstrap>;
    rescanAgents(): Promise<AgentStatus[]>;
    completeOnboarding(agentId: AgentId | null): Promise<Bootstrap>;
    openLoginTerminal(agentId: AgentId): Promise<void>;
    openInstallLink(agentId: AgentId): Promise<void>;
    createSession(request: CreateSessionRequest): Promise<SessionSnapshot>;
    getSession(sessionId: string): Promise<SessionSnapshot>;
    sendMessage(request: SendMessageRequest): Promise<void>;
    abortSession(sessionId: string): Promise<void>;
    answerQuestion(request: AnswerQuestionRequest): Promise<void>;
    domainSnapshot(): Promise<DomainSnapshot>;
    updateProfile(patch: Partial<CompanyProfile>): Promise<CompanyProfile>;
    updateRaise(patch: Partial<Raise>): Promise<Raise>;
    upsertMetric(metric: { name: string; value: number; unit?: string | null; period?: string | null; note?: string | null }): Promise<Metric[]>;
    deleteMetric(name: string): Promise<Metric[]>;
    decideApproval(request: { id: string; decision: "approve" | "reject"; note?: string | null; payload?: unknown }): Promise<Approval>;
    listAudit(): Promise<AuditEvent[]>;
    settings: {
        setDefaultAgent(agentId: AgentId): Promise<void>;
        update(patch: Partial<Preferences>): Promise<Preferences>;
        status(): Promise<PrivacyStatus>;
        exportAudit(format: "json" | "csv"): Promise<string | null>;
        exportBackup(passphrase: string): Promise<string | null>;
        revealData(): Promise<void>;
    };
    browserState(): Promise<BrowserState | null>;
    setBrowserBounds(bounds: BrowserBounds): Promise<void>;
    browserTakeOver(): Promise<void>;
    browserHandBack(): Promise<void>;
    browserSelectTab(tabId: string): Promise<void>;
    browserCloseTab(tabId: string): Promise<void>;
    deckList(): Promise<DeckSummary[]>;
    deckCreate(input: { title: string; templateId: string }): Promise<DeckState>;
    deckDelete(deckId: string): Promise<void>;
    deckState(deckId: string): Promise<DeckState>;
    deckAction(deckId: string, action: DeckAction): Promise<DeckState>;
    deckVersion(deckId: string, version: number): Promise<Deck>;
    uploadDeckAsset(input: { mime: string; data: Uint8Array }): Promise<string>;
    deckExport(deckId: string, format: "pdf" | "pptx"): Promise<DeckExport>;
    deckExports(): Promise<DeckExport[]>;
    revealExport(name: string): Promise<void>;
    openExport(name: string): Promise<void>;
    shares(): Promise<{ host: ShareHostStatus; shares: Share[] }>;
    requestShare(input: { shareId?: string; deckId: string; version: number; audience: Share["settings"]["audience"]; expiresAt: number | null; allowDownload: boolean; password?: string }): Promise<Share>;
    narrowShare(input: { shareId: string; settings: Share["settings"] }): Promise<Share>;
    revokeShare(shareId: string): Promise<Share>;
    copyShareLink(shareId: string): Promise<void>;
    subscribe(listener: (event: AppEvent) => void): () => void;
    graph: GraphBridge;
    pipeline: PipelineBridge;
    dataroom: DataroomBridge;
    applications: ApplicationsBridge;
}
