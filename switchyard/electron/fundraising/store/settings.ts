import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { defaultPreferences, preferencesSchema, type AgentId, type Preferences, type SessionSummary } from "@shared/contracts";

export interface SessionRecord {
    memberId?: string;
    createdAt?: number;
    id: string;
    title: string;
    agentId: AgentId;
    providerId: string;
    modelId: string;
    effort: string;
}

interface PersistedSettings {
    defaultAgentId: AgentId | null;
    onboardingComplete: boolean;
    activeSessionId: string | null;
    sessions: SessionRecord[];
    preferences: Preferences;
}

const defaults: PersistedSettings = {
    defaultAgentId: null,
    onboardingComplete: false,
    activeSessionId: null,
    sessions: [],
    preferences: defaultPreferences,
};

export class SettingsStore {
    private state: PersistedSettings = { ...defaults };
    private queue: Promise<void> = Promise.resolve();

    constructor(private readonly path: string) {}

    async load(): Promise<void> {
        try {
            const parsed = JSON.parse(await readFile(this.path, "utf8")) as Partial<PersistedSettings>;
            this.state = {
                defaultAgentId: parsed.defaultAgentId ?? null,
                onboardingComplete: parsed.onboardingComplete === true,
                activeSessionId: parsed.activeSessionId ?? null,
                sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
                preferences: { ...defaultPreferences, ...preferencesSchema.partial().catch({}).parse(parsed.preferences ?? {}) },
            };
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
    }

    get(): Readonly<PersistedSettings> {
        return this.state;
    }

    session(id: string): SessionRecord | undefined {
        return this.state.sessions.find((session) => session.id === id);
    }

    async completeOnboarding(agentId: AgentId | null): Promise<void> {
        this.state.defaultAgentId = agentId;
        this.state.onboardingComplete = true;
        await this.save();
    }

    async setDefaultAgent(agentId: AgentId): Promise<void> {
        this.state.defaultAgentId = agentId;
        await this.save();
    }

    async updatePreferences(patch: unknown): Promise<Preferences> {
        this.state.preferences = { ...this.state.preferences, ...preferencesSchema.partial().parse(patch) };
        await this.save();
        return this.state.preferences;
    }

    async addSession(record: SessionRecord): Promise<void> {
        this.state.sessions = [...this.state.sessions.filter((item) => item.id !== record.id), record];
        this.state.activeSessionId = record.id;
        await this.save();
    }

    async setActiveSession(id: string | null): Promise<void> {
        this.state.activeSessionId = id;
        await this.save();
    }

    summary(record: SessionRecord, status: SessionSummary["status"], updatedAt: number): SessionSummary {
        return {
            ...(record.memberId ? {memberId:record.memberId}:{}),
            id: record.id,
            title: record.title,
            agentId: record.agentId,
            providerId: record.providerId,
            modelId: record.modelId,
            status,
            updatedAt,
        };
    }

    private async save(): Promise<void> {
        this.queue = this.queue.then(async () => {
            await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
            const temporary = `${this.path}.${process.pid}.tmp`;
            await writeFile(temporary, `${JSON.stringify(this.state, null, 2)}\n`, { mode: 0o600 });
            await rename(temporary, this.path);
        });
        await this.queue;
    }
}

export function settingsPath(userData: string): string {
    return join(userData, "runway-settings.json");
}
