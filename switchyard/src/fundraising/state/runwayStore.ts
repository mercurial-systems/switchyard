import { useSyncExternalStore } from "react";
import type {
    AgentId,
    AppEvent,
    AutonomyMode,
    Bootstrap,
    Preferences,
    SessionSnapshot,
    TranscriptMessage,
} from "@shared/contracts";
import type { CompanyProfile, DomainSnapshot, Raise } from "@shared/domain";

export interface RunwayState {
    bootstrap: Bootstrap | null;
    active: SessionSnapshot | null;
    loadingSession: boolean;
    error: string | null;
    domain: DomainSnapshot | null;
}

const initialState: RunwayState = { bootstrap: null, active: null, loadingSession: false, error: null, domain: null };

export class RunwayStore {
    private state = initialState;
    private readonly listeners = new Set<() => void>();
    private unsubscribe: (() => void) | undefined;

    readonly get = (): RunwayState => this.state;
    readonly subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    };

    async load(): Promise<void> {
        if (!this.unsubscribe) this.unsubscribe = window.runway.subscribe((event) => this.applyEvent(event));
        try {
            const [bootstrap, domain] = await Promise.all([window.runway.bootstrap(), window.runway.domainSnapshot()]);
            this.set({ bootstrap, domain, error: null });
            const activeId = bootstrap.activeSessionId ?? bootstrap.sessions[0]?.id;
            if (bootstrap.daemon.state === "starting") {
                // Recheck once in case startup completed while the snapshot was in flight.
                const next = await window.runway.bootstrap();
                if (this.state.bootstrap === bootstrap && next.daemon.state !== "starting") await this.load();
            } else if (activeId && bootstrap.daemon.state === "ready") await this.selectSession(activeId);
        } catch (error) {
            this.set({ error: messageOf(error) });
        }
    }

    async rescanAgents(): Promise<void> {
        try {
            const agents = await window.runway.rescanAgents();
            if (this.state.bootstrap) this.set({ bootstrap: { ...this.state.bootstrap, agents }, error: null });
        } catch (error) {
            this.set({ error: messageOf(error) });
        }
    }

    async completeOnboarding(agentId: AgentId | null): Promise<void> {
        try {
            const bootstrap = await window.runway.completeOnboarding(agentId);
            this.set({ bootstrap, error: null });
        } catch (error) {
            this.set({ error: messageOf(error) });
        }
    }

    async setDefaultAgent(agentId: AgentId): Promise<void> {
        const bootstrap = this.state.bootstrap;
        if (await this.attempt(() => window.runway.settings.setDefaultAgent(agentId)) && bootstrap) this.set({ bootstrap: { ...bootstrap, defaultAgentId: agentId } });
    }

    async updatePreferences(patch: Partial<Preferences>): Promise<void> {
        await this.attempt(async () => this.applyPreferences(await window.runway.settings.update(patch)));
    }

    private applyPreferences(preferences: Preferences): void {
        const bootstrap = this.state.bootstrap;
        if (bootstrap) this.set({ bootstrap: { ...bootstrap, preferences } });
    }

    async createSession(agentId: AgentId,memberId?:string): Promise<void> {
        this.set({ loadingSession: true, error: null });
        try {
            const active = await window.runway.createSession({ agentId,memberId });
            this.set({ active, loadingSession: false });
            if (this.state.bootstrap) {
                const sessions = [active.summary, ...this.state.bootstrap.sessions.filter((item) => item.id !== active.summary.id)];
                this.set({ bootstrap: { ...this.state.bootstrap, sessions, activeSessionId: active.summary.id } });
            }
        } catch (error) {
            this.set({ loadingSession: false, error: messageOf(error) });
        }
    }

    async selectSession(sessionId: string): Promise<void> {
        if (this.state.active?.summary.id === sessionId) return;
        this.set({ loadingSession: true, error: null });
        try {
            const active = await window.runway.getSession(sessionId);
            this.set({ active, loadingSession: false });
            if (this.state.bootstrap) this.set({ bootstrap: { ...this.state.bootstrap, activeSessionId: sessionId } });
        } catch (error) {
            this.set({ loadingSession: false, error: messageOf(error) });
        }
    }

    async send(text: string, autonomy: AutonomyMode): Promise<void> {
        const active = this.state.active;
        if (!active) return;
        try {
            this.set({ error: null });
            await window.runway.sendMessage({
                sessionId: active.summary.id,
                text,
                delivery: active.summary.status === "idle" ? "queue" : "queue",
                autonomy,
            });
        } catch (error) {
            this.set({ error: messageOf(error) });
        }
    }

    async abort(): Promise<void> {
        if (!this.state.active) return;
        try {
            await window.runway.abortSession(this.state.active.summary.id);
        } catch (error) {
            this.set({ error: messageOf(error) });
        }
    }

    async answerQuestion(answers: Record<string, string[]>): Promise<void> {
        const question = this.state.active?.pendingQuestion;
        if (!question) return;
        try {
            await window.runway.answerQuestion({ sessionId: question.sessionId, questionId: question.id, answers });
            const active = this.state.active;
            if (active?.pendingQuestion?.id === question.id) this.set({ active: { ...active, pendingQuestion: null } });
        } catch (error) {
            this.set({ error: messageOf(error) });
        }
    }

    /** Founder edits go through the same validated domain actions the agent's tools use. */
    async updateProfile(patch: Partial<CompanyProfile>): Promise<void> {
        await this.attempt(() => window.runway.updateProfile(patch));
    }

    async updateRaise(patch: Partial<Raise>): Promise<void> {
        await this.attempt(() => window.runway.updateRaise(patch));
    }

    async upsertMetric(metric: { name: string; value: number; unit?: string | null; period?: string | null }): Promise<void> {
        await this.attempt(() => window.runway.upsertMetric(metric));
    }

    async deleteMetric(name: string): Promise<void> {
        await this.attempt(() => window.runway.deleteMetric(name));
    }

    async decideApproval(request: { id: string; decision: "approve" | "reject"; note?: string | null; payload?: unknown }): Promise<boolean> {
        return await this.attempt(() => window.runway.decideApproval(request));
    }

    private async attempt(work: () => Promise<unknown>): Promise<boolean> {
        try {
            await work();
            return true;
        } catch (error) {
            this.set({ error: messageOf(error) });
            return false;
        }
    }

    reportError(error: unknown): void {
        this.set({ error: messageOf(error) });
    }

    clearError(): void {
        this.set({ error: null });
    }

    private applyEvent(event: AppEvent): void {
        const bootstrap = this.state.bootstrap;
        if (event.type === "agents" && bootstrap) {
            this.set({ bootstrap: { ...bootstrap, agents: event.agents } });
            return;
        }
        if (event.type === "daemon" && bootstrap) {
            this.set({ bootstrap: { ...bootstrap, daemon: event.daemon } });
            if (event.daemon.state === "ready" && bootstrap.daemon.state === "starting") void this.load();
            return;
        }
        if (event.type === "sessions" && bootstrap) {
            this.set({ bootstrap: { ...bootstrap, sessions: event.sessions } });
            return;
        }
        if (event.type === "domain") {
            this.set({ domain: event.snapshot });
            return;
        }
        if (event.type === "preferences") {
            this.applyPreferences(event.preferences);
            return;
        }
        if (event.type === "onboarding" && bootstrap) {
            this.set({ bootstrap: { ...bootstrap, onboardingComplete: event.complete } });
            return;
        }
        if (event.type === "session.summary") {
            if (bootstrap) {
                const sessions = bootstrap.sessions.some((item) => item.id === event.summary.id)
                    ? bootstrap.sessions.map((item) => item.id === event.summary.id ? event.summary : item)
                    : [event.summary, ...bootstrap.sessions];
                this.set({ bootstrap: { ...bootstrap, sessions } });
            }
            if (this.state.active?.summary.id === event.summary.id) {
                this.set({ active: { ...this.state.active, summary: event.summary } });
            }
            return;
        }
        const active = this.state.active;
        if (!active) return;
        if (event.type === "session.message" && event.sessionId === active.summary.id) {
            const messages = upsertMessage(active.messages, event.message);
            this.set({ active: { ...active, messages } });
            return;
        }
        if (event.type === "session.delta" && event.sessionId === active.summary.id) {
            const index = active.messages.findLastIndex(message => message.id === event.messageId);
            if (index < 0) return;
            const messages = active.messages.slice();
            messages[index] = applyDelta(messages[index]!, event.blockIndex, event.offset, event.append);
            this.state = { ...this.state, active: { ...active, messages } };
            if (!this.frame) this.frame = requestAnimationFrame(() => {
                this.frame = 0;
                for (const listener of this.listeners) listener();
            });
            return;
        }
        if (event.type === "session.deleted" && event.sessionId === active.summary.id) {
            this.set({ active: { ...active, messages: active.messages.filter((message) => message.id !== event.messageId) } });
            return;
        }
        if (event.type === "session.question" && event.sessionId === active.summary.id) {
            this.set({ active: { ...active, pendingQuestion: event.question } });
        }
    }

    private frame = 0;

    private set(patch: Partial<RunwayState>): void {
        this.state = { ...this.state, ...patch };
        for (const listener of this.listeners) listener();
    }
}

export function upsertMessage(messages: TranscriptMessage[], incoming: TranscriptMessage): TranscriptMessage[] {
    const last = messages.at(-1);
    if (!last) return [incoming];
    if (last.id === incoming.id && last.createdAt === incoming.createdAt) return [...messages.slice(0,-1), incoming];
    if (incoming.createdAt >= last.createdAt && !messages.some(m=>m.id===incoming.id)) return [...messages,incoming];
    return [...messages.filter((message) => message.id !== incoming.id), incoming].sort((a, b) => a.createdAt - b.createdAt);
}

export function applyDelta(message: TranscriptMessage, blockIndex: number, offset: number, append: string): TranscriptMessage {
    const blocks = [...message.blocks];
    const block = blocks[blockIndex];
    if (!block || (block.type !== "text" && block.type !== "reasoning")) return message;
    if (offset > block.text.length) return message;
    const text = `${block.text.slice(0, offset)}${append}${block.text.slice(offset)}`;
    blocks[blockIndex] = { ...block, text };
    return { ...message, blocks };
}

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

export const runwayStore = new RunwayStore();

export function useRunway(): RunwayState {
    return useSyncExternalStore(runwayStore.subscribe, runwayStore.get, () => initialState);
}

/** The founder's default autonomy (Settings); the composer can change it per message. */
export function defaultAutonomy(): AutonomyMode {
    return runwayStore.get().bootstrap?.preferences.defaultAutonomy ?? "ask-external";
}
