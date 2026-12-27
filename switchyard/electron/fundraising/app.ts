import { team, useProfile, hostIpc as ipcMain } from "./host";
import { z } from "zod";
import { BrowserWindow, Notification, clipboard, dialog, safeStorage, shell } from "electron";
import { appendFile, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { join } from "node:path";
import {
    agentIdSchema,
    answerQuestionRequestSchema,
    createSessionRequestSchema,
    sendMessageRequestSchema,
    type AgentId,
    type AgentStatus,
    type AppEvent,
    type Bootstrap,
    type DaemonStatus,
    type ModelOption,
    type PrivacyStatus,
} from "@shared/contracts";
import { auditCsv, exportBackup } from "./store/backup";
import { SessionService } from "./agent-host/sessions";
import { SettingsStore, settingsPath } from "./store/settings";
import { DomainStore } from "./store/domain";
import { installationKey } from "./store/keys";
import { BrowserAgent } from "./browser/agent";
import { BrowserViews } from "./browser/controller";
import { browserHost } from "./mcp/tools/browser";
import { browserBoundsSchema } from "@shared/browser";
import { registerGraphIpc } from "./graph-ipc";
import { registerPipelineIpc } from "./pipeline-ipc";
import { pipelineSnapshot } from "./pipeline/pipeline";
import { onSendDecision } from "./pipeline/outreach";
import { applyDeckAction, createDeck, deckExporter, deleteDeck, getDeckState, getDeckVersion, listDecks } from "./deck/deck";
import { readDeckAsset, saveAsset } from "./deck/assets";
import { exportDeck, verifiedExport, listExports, renderDeck } from "./deck/export";
import { getShareHost, narrowShare, onShareDecision, recoverShares, refreshShareStats, requestShare, revokeShare, shareLink, shareRenderer } from "./deck/share";
import { Vault } from "./dataroom/vault";
import { dataroomHost, isDataroomShare, onDataroomShareDecision, recordUploadShares } from "./dataroom/dataroom";
import { registerDataroomIpc } from "./dataroom/ipc";
import { onSubmitSettled } from "./applications/applications";
import { registerApplicationsIpc } from "./applications/ipc";
import { readFile } from "node:fs/promises";
import { companyProfilePatchSchema, decideApprovalRequestSchema, metricInputSchema, raisePatchSchema, type Approval, type DomainEvent, type DomainSnapshot } from "@shared/domain";

export class FundraisingService {
    private models: ModelOption[] = [];
    private readonly settings: SettingsStore;
    private readonly sessions: SessionService;
    private agents: AgentStatus[] = [];
    private daemonStatus: DaemonStatus = { state: "starting", detail: "Starting the local agent runtime…" };
    private store!: DomainStore;
    private readonly views = new BrowserViews();
    private browser: BrowserAgent | undefined;

    constructor(private readonly options: { userData: string; send: (event: AppEvent) => void }) {
        this.settings = new SettingsStore(settingsPath(options.userData));
        this.sessions = new SessionService(this.settings, options.userData, () => this.models, (event) => this.emit(event));
    }

    async start(): Promise<void> {
        await this.settings.load();
        const key = await installationKey(this.options.userData);
        const store = await DomainStore.open(join(this.options.userData, "runway.db"), key);
        this.store = store;
        const { knowledge } = team!;
        useProfile(async () => {
            const { name, oneLiner, sector, stage, traction } = await store.savedProfile();
            return { name, oneLiner, sector, stage, traction };
        });
        store.profileDefaults = async () => {
            const b = await knowledge.brief();
            return { name: b.name, oneLiner: b.overview, sector: b.sector, stage: b.stage };
        };
        dataroomHost.vault = new Vault(join(this.options.userData, "project-vault", "dataroom"), key);
        dataroomHost.readExport = async (name) => readFile(await verifiedExport(this.exportsDir, name));
        store.onChange((event) => void this.onDomainEvent(event));
        this.browser = new BrowserAgent({
            store,
            openTab: (url) => this.views.open(url),
            notify: async (sessionId, text) => { if (this.settings.session(sessionId)) await this.sessions.sendEvent(sessionId, text); },
            onState: (state) => {
                this.views.place();
                this.emit({ type: "browser", state });
            },
            allowSubmission: (tabId, allowed) => this.views.allowSubmission(tabId, allowed),
        });
        this.views.bind(this.browser);
        browserHost.agent = this.browser;
        this.sessions.start(store, key);
        await recoverShares(store);
        deckExporter.list = () => listExports(this.exportsDir);
        deckExporter.run = (deckId, format) => exportDeck(store, this.exportsDir, deckId, format);
        shareRenderer.render = async (deckId, version, pdf) => {
            const rendered = await renderDeck(deckId, version, { html: true, pdf });
            return { html: rendered.html!, pdf: rendered.pdf, slides: rendered.slides };
        };
        this.registerIpc();
        // Availability checks may involve a slow local CLI. The stored decks,
        // investor pipeline and editor are usable as soon as the store opens.
        void this.rescanAgents();
    }

    readAsset(url: string) {
        return readDeckAsset(this.store, url);
    }

    showBrowser(visible: boolean) {
        this.views.setVisible(visible);
    }

    async summary() {
        const store = this.store;
        const [raise, approvals, decks, pipeline] = await Promise.all([
            store.getRaise(), store.listApprovals(), listDecks(store), pipelineSnapshot(store),
        ]);
        return {
            target: raise.targetUsd, committed: raise.committedUsd, decks: decks.length,
            approvals: approvals.filter(item => item.status === "pending").length,
            active: pipeline.cards.filter(item => item.stage !== "passed").length,
        };
    }

    async interrupt() {
        await this.sessions.interrupt();
    }

    async stop(): Promise<void> {
        await this.sessions.stop();
        this.views.close();
        this.store?.close();
    }

    private async onDomainEvent(event: DomainEvent): Promise<void> {
        if (event.type === "graph") {
            this.emit({ type: "graph", change: event.change, actor: event.actor });
            return;
        }
        const store = this.store;
        if (event.type === "deck") {
            this.emit({ type: "deck", state: event.state, actor: event.actor });
            this.emit({ type: "deck.list", decks: await listDecks(store) });
            return;
        }
        if (event.type === "deck.list") {
            this.emit({ type: "deck.list", decks: event.decks });
            return;
        }
        if (event.type === "pipeline") {
            this.emit({ type: "pipeline", snapshot: await pipelineSnapshot(store) });
            return;
        }
        if (event.type === "deck.shares") {
            this.emit({ type: "deck.shares", shares: event.shares });
            return;
        }
        if (event.type === "dataroom" || event.type === "applications") {
            this.emit(event);
            return;
        }
        this.emit({ type: "domain", snapshot: await store.snapshot() });
        if (event.type !== "approval") return;
        const approval = event.approval;
        if (approval.status === "pending" && !store.inFullAccessScope(approval.id) && Notification.isSupported()) {
            new Notification({ title: "Approval needed", body: approval.summary }).show();
        }
        if (approval.status === "approved" && approval.kind === "test") {
            // The test action has no external effect; record it as executed for this exact payload.
            await store.finishApproval(approval.id, approval.payloadHash, "succeeded", { executed: "local test, no external effect" });
        }
        if (isDataroomShare(approval)) await onDataroomShareDecision(store, approval).catch((error: unknown) => console.error("Data room share decision failed", error));
        else if (approval.kind === "share" && (approval.status === "approved" || approval.status === "rejected")) {
            // Publishes the exact approved payload (or drops the request); records the outcome on the approval.
            await onShareDecision(store, approval).catch((error: unknown) => console.error("Share decision failed", error));
        }
        if (approval.status === "approved" && approval.kind === "submit") void this.browser?.executeSubmit(approval);
        if (approval.kind === "send") {
            // Outreach sends tell the agent what actually happened (opened in the mail client, or send it in the browser).
            const message = await onSendDecision(store, approval, { openMailto: (url) => this.openMailto(url) }).catch((error: unknown) => {
                console.error("Send decision failed", error);
                return null;
            });
            if (message && approval.sessionId && this.settings.session(approval.sessionId)) await this.sessions.sendEvent(approval.sessionId, message).catch((error: unknown) => console.error("Could not tell the agent about a send", error));
            return;
        }
        if (approval.kind === "submit") {
            await recordUploadShares(store, approval).catch((error: unknown) => console.error("Could not record uploads in the share ledger", error));
            await onSubmitSettled(store, approval).catch((error: unknown) => console.error("Could not update the application", error));
        }
        // A submit's outcome is what happened on the page, so the agent hears after execution.
        const final = approval.kind === "submit" ? ["succeeded", "failed", "rejected"] : ["approved", "rejected"];
        if (final.includes(approval.status) && approval.sessionId && this.settings.session(approval.sessionId)) {
            await this.sessions.sendEvent(approval.sessionId, approvalOutcomeMessage(approval)).catch((error: unknown) => console.error("Could not tell the agent about an approval", error));
        }
    }

    /** The founder's own mail client composes the approved message. Scripted runs capture the URL instead (never sends). */
    private async openMailto(url: string): Promise<void> {
        const capture = process.env.RUNWAY_MAILTO_CAPTURE;
        if (capture) await appendFile(capture, `${url}\n`);
        else await shell.openExternal(url);
    }

    private get exportsDir(): string {
        return join(this.options.userData, "project-vault", "exports");
    }

    async bootstrap(): Promise<Bootstrap> {
        const settings = this.settings.get();
        return {
            agents: this.agents,
            daemon: this.daemonStatus,
            sessions: await this.sessions.list(),
            models: this.models,
            activeSessionId: settings.activeSessionId,
            defaultAgentId: settings.defaultAgentId,
            onboardingComplete: settings.onboardingComplete,
            preferences: settings.preferences,
        };
    }

    async rescanAgents(): Promise<AgentStatus[]> {
        try {
            const runtime = team?.runtime;
            const [agents, models] = runtime ? await Promise.all([runtime.agents(), runtime.models()]) : [[], []];
            this.models = models;
            this.agents = withModelAvailability(agents, models);
            this.daemonStatus = { state: "ready", detail: null };
        } catch (error) {
            // The editor and stored conversations remain available while providers are offline.
            this.agents = [];
            this.models = [];
            this.daemonStatus = { state: "error", detail: messageOf(error) };
        }
        this.emit({ type: "daemon", daemon: this.daemonStatus });
        this.emit({ type: "agents", agents: this.agents });
        return this.agents;
    }

    async completeOnboarding(agentId: AgentId | null): Promise<Bootstrap> {
        const agent = this.agents.find((candidate) => candidate.id === agentId);
        if (agentId && agent?.state !== "ready") throw new Error("Choose an agent that is installed and ready.");
        await this.settings.completeOnboarding(agentId);
        return await this.bootstrap();
    }

    async openLoginTerminal(agentId: AgentId): Promise<void> {
        const agent = this.agents.find((candidate) => candidate.id === agentId);
        const command = agent?.loginCommand;
        if (!command) throw new Error("This agent does not have a login command.");
        if (process.platform === "darwin") {
            const script = join(this.options.userData, `login-${agentId}.command`);
            await writeFile(script, `#!/bin/sh\n${command}\nprintf '\\nYou can close this window after signing in.\\n'\nread _\n`, { mode: 0o700 });
            spawn("open", ["-a", "Terminal", script], { detached: true, stdio: "ignore" }).unref();
            return;
        }
        spawn("x-terminal-emulator", ["-e", command], { detached: true, stdio: "ignore" }).unref();
    }

    async openInstallLink(agentId: AgentId): Promise<void> {
        const agent = this.agents.find((candidate) => candidate.id === agentId);
        if (!agent?.installUrl) throw new Error("No installation link is available.");
        await shell.openExternal(agent.installUrl);
    }

    async privacyStatus(): Promise<PrivacyStatus> {
        return {
            keychain: safeStorage.isEncryptionAvailable(),
            domainDatabase: "encrypted",
            agentDatabases: "encrypted",
            dataRoom: "encrypted",
            shareHost: getShareHost().url,
            dataPath: this.options.userData,
            auditCount: Number((await this.store.query("select count(*) as n from audit_events")).rows[0]?.n ?? 0),
        };
    }

    /** Files are written only where the founder picks in the native save dialog. */
    private async saveAs(event: Electron.IpcMainInvokeEvent, defaultName: string, contents: () => Promise<string | Buffer>): Promise<string | null> {
        const window = BrowserWindow.fromWebContents(event.sender);
        const options = { defaultPath: defaultName };
        const result = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options);
        if (result.canceled || !result.filePath) return null;
        await writeFile(result.filePath, await contents(), { mode: 0o600 });
        return result.filePath;
    }

    private registerIpc(): void {
        const store = async () => this.store;
        ipcMain.handle("settings.setDefaultAgent", async (_event, value) => {
            const agentId = agentIdSchema.parse(value);
            if (this.agents.find((agent) => agent.id === agentId)?.state !== "ready") throw new Error("Choose an agent that is installed and ready.");
            await this.settings.setDefaultAgent(agentId);
        });
        ipcMain.handle("settings.update", async (_event, value) => {
            const preferences = await this.settings.updatePreferences(value);
            if(preferences.defaultAutonomy!=="full-access")this.sessions.revokeFullAccess();
            this.emit({ type: "preferences", preferences });
            return preferences;
        });
        ipcMain.handle("settings.status", () => this.privacyStatus());
        ipcMain.handle("settings.exportAudit", async (event, value) => {
            const format = value === "csv" ? "csv" : "json";
            const day = new Date().toISOString().slice(0, 10);
            return await this.saveAs(event, `runway-audit-${day}.${format}`, async () => {
                const events = await (await store()).listAudit(1_000_000);
                return format === "csv" ? auditCsv(events) : `${JSON.stringify(events, null, 2)}\n`;
            });
        });
        ipcMain.handle("settings.exportBackup", async (event, value) => {
            const passphrase = z.string().min(8).max(1024).parse(value);
            return await this.saveAs(event, `runway-backup-${new Date().toISOString().slice(0, 10)}.runway-backup`, async () => await exportBackup(await store(), dataroomHost.vault, passphrase));
        });
        ipcMain.handle("settings.revealData", () => shell.openPath(this.options.userData));
        ipcMain.handle("domain.snapshot", async (): Promise<DomainSnapshot> => await (await store()).snapshot());
        ipcMain.handle("domain.updateProfile", async (_event, value) => await (await store()).updateProfile(companyProfilePatchSchema.parse(value), "founder"));
        ipcMain.handle("domain.updateRaise", async (_event, value) => await (await store()).updateRaise(raisePatchSchema.parse(value), "founder"));
        ipcMain.handle("domain.upsertMetric", async (_event, value) => await (await store()).upsertMetrics([metricInputSchema.parse(value)], "founder"));
        ipcMain.handle("domain.deleteMetric", async (_event, value) => await (await store()).deleteMetric(String(value).slice(0, 60), "founder"));
        ipcMain.handle("approvals.decide", async (_event, value) => {
            const request = decideApprovalRequestSchema.parse(value);
            return await (await store()).decideApproval(request.id, request.decision, request.note, "founder", request.payload);
        });
        ipcMain.handle("browser.state", () => this.browser?.snapshotState() ?? null);
        ipcMain.handle("browser.setBounds", (event, value) => {
            const window = BrowserWindow.fromWebContents(event.sender);
            const bounds = browserBoundsSchema.parse(value);
            if (window) this.views.setBounds(window, bounds);
        });
        ipcMain.handle("browser.takeOver", async () => await this.browser?.takeOver());
        ipcMain.handle("browser.handBack", async () => await this.browser?.handBack());
        ipcMain.handle("browser.selectTab", (_event, value) => this.browser?.selectTab(String(value).slice(0, 16)));
        ipcMain.handle("browser.closeTab", (_event, value) => this.browser?.closeTab(String(value).slice(0, 16)));
        ipcMain.handle("audit.list", async () => await (await store()).listAudit());
        registerGraphIpc(store);
        registerPipelineIpc(store);
        registerDataroomIpc(store);
        registerApplicationsIpc(store);
        const deckId = z.string().regex(/^[a-f0-9]{16}$/);
        ipcMain.handle("deck.list", async () => await listDecks(await store()));
        ipcMain.handle("deck.create", async (_event, value) => await createDeck(await store(), z.object({ title: z.string().trim().min(1).max(160), templateId: z.string().max(60) }).parse(value), "founder"));
        ipcMain.handle("deck.delete", async (_event, value) => await deleteDeck(await store(), deckId.parse(value), "founder"));
        ipcMain.handle("deck.state", async (_event, value) => await getDeckState(await store(), deckId.parse(value)));
        ipcMain.handle("deck.action", async (_event, id, value) => await applyDeckAction(await store(), deckId.parse(id), value, "founder"));
        ipcMain.handle("deck.version", async (_event, id, value) => await getDeckVersion(await store(), deckId.parse(id), Math.max(1, Math.trunc(Number(value)) || 1)));
        ipcMain.handle("deck.uploadAsset", async (_event, value) => await saveAsset(await store(), z.object({ mime: z.string().max(40), data: z.instanceof(Uint8Array) }).parse(value), "founder"));
        ipcMain.handle("deck.export", async (_event, id, value) => {
            const { path: _path, ...file } = await exportDeck(await store(), this.exportsDir, deckId.parse(id), value === "pptx" ? "pptx" : "pdf");
            return file;
        });
        ipcMain.handle("deck.exports", () => listExports(this.exportsDir));
        ipcMain.handle("share.list", async () => ({ host: getShareHost(), shares: await refreshShareStats(await store()) }));
        ipcMain.handle("share.request", async (_event, value) => {
            const { shareId, ...input } = z.object({ shareId: z.string().max(64).optional() }).passthrough().parse(value);
            return (await requestShare(await store(), input, "founder", null, shareId)).share;
        });
        ipcMain.handle("share.narrow", async (_event, value) => {
            const input = z.object({ shareId: z.string().max(64), settings: z.unknown() }).parse(value);
            return await narrowShare(await store(), input.shareId, input.settings, "founder");
        });
        ipcMain.handle("share.revoke", async (_event, value) => await revokeShare(await store(), String(value).slice(0, 64), "founder"));
        // The key-bearing link goes straight to the clipboard; the renderer never holds it.
        ipcMain.handle("share.copyLink", async (_event, value) => clipboard.writeText(await shareLink(await store(), String(value).slice(0, 64))));
        ipcMain.handle("deck.revealExport", async (_event, value) => shell.showItemInFolder(await verifiedExport(this.exportsDir, value)));
        ipcMain.handle("deck.openExport", async (_event, value) => {
            const error = await shell.openPath(await verifiedExport(this.exportsDir, value));
            if (error) throw new Error(error);
        });
        ipcMain.handle("app.bootstrap", () => this.bootstrap());
        ipcMain.handle("agents.rescan", () => this.rescanAgents());
        ipcMain.handle("app.completeOnboarding", (_event, value) =>
            this.completeOnboarding(agentIdSchema.nullable().parse(value)),
        );
        ipcMain.handle("agents.openLoginTerminal", (_event, value) =>
            this.openLoginTerminal(agentIdSchema.parse(value)),
        );
        ipcMain.handle("agents.openInstallLink", (_event, value) =>
            this.openInstallLink(agentIdSchema.parse(value)),
        );
        ipcMain.handle("sessions.create", (_event, value) =>
            this.sessions.create(createSessionRequestSchema.parse(value)),
        );
        ipcMain.handle("sessions.get", (_event, value) => this.sessions.get(sessionId(value)));
        ipcMain.handle("sessions.send", async (_event, value) => {
            const request = sendMessageRequestSchema.parse(value);
            await this.sessions.send(request);
            await this.settings.setActiveSession(request.sessionId);
        });
        ipcMain.handle("sessions.abort", (_event, value) => this.sessions.abort(sessionId(value)));
        ipcMain.handle("sessions.answerQuestion", (_event, value) => {
            const request = answerQuestionRequestSchema.parse(value);
            return this.sessions.answerQuestion(request.sessionId, request.questionId, request.answers);
        });
    }

    private emit(event: AppEvent): void {
        if (event.type === "session.summary" && event.summary.memberId && event.summary.status === "idle") {
            team?.activity(event.summary.memberId, "console", true);
        }
        this.options.send(event);
    }
}

/** A CLI can pass its own checks yet expose no models to the runtime (e.g. provider refusal); don't call that ready. */
export function withModelAvailability(agents: AgentStatus[], models: ModelOption[]): AgentStatus[] {
    return agents.map((agent) =>
        agent.state === "ready" && !models.some((model) => model.agentId === agent.id)
            ? { ...agent, state: "unavailable", detail: `${agent.label} is installed, but it reported no usable models. Check its sign-in and provider access, then rescan.` }
            : agent,
    );
}

export function approvalOutcomeMessage(approval: Approval): string {
    const note = approval.note ? ` Founder's note: ${approval.note}` : "";
    if (approval.kind === "submit" && approval.status === "succeeded") {
        return `Submit ${approval.id} ("${approval.summary}") was APPROVED and Switchyard clicked it once with exactly this form state: ${JSON.stringify(approval.payload)}.${note} The page has changed: call browser_snapshot to see the result. Do not submit it again.`;
    }
    if (approval.kind === "submit" && approval.status === "failed") {
        return `Submit ${approval.id} ("${approval.summary}") was approved but Switchyard did NOT click it, because the page no longer matched the approved request (see the Approvals audit log).${note} Take a fresh browser_snapshot; if it still makes sense, fill the form again and call browser_request_submit for a new approval.`;
    }
    if (approval.status === "rejected") {
        return `Approval ${approval.id} ("${approval.summary}") was REJECTED by the founder.${note} Do not perform it or work around it.`;
    }
    return `Approval ${approval.id} ("${approval.summary}") was APPROVED by the founder. Final payload (use exactly this; the founder may have edited it): ${JSON.stringify(approval.payload)}.${note}${approval.kind === "test" ? " This was a local test; nothing left the machine." : ""}`;
}

function sessionId(value: unknown): string {
    if (typeof value !== "string" || value.length === 0 || value.length > 128) {
        throw new Error("A valid session ID is required.");
    }
    return value;
}

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
