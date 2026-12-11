import type { DaemonConfig, VerityHarnessEvent } from "@verity-harness/client";
import { afterEach, expect, it, vi } from "vitest";
import { connectVerityHarness } from "../verityHarnessConnection/connectVerityHarness.js";
import { verityHarnessSyncCreate } from "../verityHarnessConnection/verityHarnessSync.js";
import type { VerityHarnessConnection, SessionState } from "../verityHarnessConnection/types.js";
import {
    fakeVerityHarnessDaemonCreate,
    type FakeVerityHarnessDaemon,
} from "../testing/fakeVerityHarnessDaemon.js";
import { verityHarnessChatStoreCreate, type VerityHarnessChatDeps } from "./verityHarnessChatStore.js";
import {
    verityHarnessModelStoreCreate,
    type VerityHarnessModelStore,
    type VerityHarnessModelPreferenceDocument,
} from "./verityHarnessModelStore.js";
import { verityHarnessModelCatalogProject } from "./verityHarnessProject.js";
import { verityHarnessSessionDraftStoreOwnedCreate } from "./verityHarnessSessionDraftStore.js";
import type { VerityHarnessModelCatalog, VerityHarnessSessionId } from "./verityHarnessTypes.js";

/** The same model on two accounts, with tiers declared by each provider reference. */
function tierConfig(daemon: FakeVerityHarnessDaemon, eligible = true): DaemonConfig {
    const config = daemon.configGet();
    const model = config.models["test-model"]!;
    return {
        ...config,
        defaults: { ...config.defaults, modelId: "astra", providerId: "codex" },
        models: {
            ...config.models,
            astra: {
                ...model,
                name: "GPT-6 Astra",
                serviceTiers: ["priority", "ultrafast"],
                serviceTierOptions: [
                    { id: null, label: "Regular" },
                    { id: "priority", label: "Fast" },
                    { id: "ultrafast", label: "Ultrafast" },
                ],
            },
            sol: {
                ...model,
                name: "GPT-6.1 Sol",
                serviceTiers: ["priority"],
                serviceTierOptions: [
                    { id: null, label: "Regular" },
                    { id: "priority", label: "Fast" },
                ],
            },
        },
        providers: {
            codex: {
                type: "codex",
                enabled: true,
                models: [
                    {
                        id: "astra",
                        enabled: true,
                        serviceTiers: eligible ? ["priority", "ultrafast"] : [],
                        serviceTierOptions: eligible
                            ? [
                                  { id: null, label: "Regular" },
                                  { id: "priority", label: "Fast" },
                                  { id: "ultrafast", label: "Ultrafast" },
                              ]
                            : [{ id: null, label: "Regular" }],
                    },
                    {
                        id: "sol",
                        enabled: true,
                        serviceTiers: ["priority"],
                        serviceTierOptions: [
                            { id: null, label: "Regular" },
                            { id: "priority", label: "Fast" },
                        ],
                    },
                ],
            },
            codex_other: {
                type: "codex",
                enabled: true,
                models: [
                    {
                        id: "astra",
                        enabled: true,
                        serviceTiers: [],
                        serviceTierOptions: [{ id: null, label: "Regular" }],
                    },
                ],
            },
        },
    };
}

it("scopes speed choices to the selected model and account, including an empty account override", () => {
    const daemon = fakeVerityHarnessDaemonCreate();
    const catalog = verityHarnessModelCatalogProject(tierConfig(daemon));
    const { store: draft } = verityHarnessSessionDraftStoreOwnedCreate({ catalog });
    expect(draft.get().menus.serviceTierOptions.map((option) => option.label)).toEqual([
        "Regular",
        "Fast",
        "Ultrafast",
    ]);
    draft.serviceTierUpdate("ultrafast");
    expect(draft.get().menus.serviceTierOptions.find((option) => option.current)?.label).toBe(
        "Ultrafast",
    );
    draft.modelUpdate({ providerId: "codex", modelId: "sol" });
    expect(draft.get().selection.serviceTier).toBeUndefined();
    expect(draft.get().menus.serviceTierOptions.map((option) => option.label)).toEqual([
        "Regular",
        "Fast",
    ]);
    draft.modelUpdate({ providerId: "codex", modelId: "astra" });
    draft.serviceTierUpdate("ultrafast");
    draft.modelUpdate({ providerId: "codex_other", modelId: "astra" });
    expect(draft.get().selection.serviceTier).toBeUndefined();
    expect(draft.get().menus.serviceTierOptions.map((option) => option.label)).toEqual(["Regular"]);
    draft.serviceTierUpdate("ultrafast");
    expect(draft.get().selection.serviceTier).toBeUndefined();
});

it("clears a pending Ultrafast selection when account capabilities are revoked", () => {
    const daemon = fakeVerityHarnessDaemonCreate();
    const { store: draft, writer } = verityHarnessSessionDraftStoreOwnedCreate({
        catalog: verityHarnessModelCatalogProject(tierConfig(daemon)),
    });
    draft.effortUpdate("high");
    draft.serviceTierUpdate("ultrafast");
    writer.catalogChanged(verityHarnessModelCatalogProject(tierConfig(daemon, false)));
    expect(draft.get().selection).toMatchObject({
        modelId: "astra",
        providerId: "codex",
        effort: "high",
        permissionMode: "read_only",
    });
    expect(draft.get().selection.serviceTier).toBeUndefined();
    expect(draft.get().menus.serviceTierOptions).toEqual([
        { tier: null, label: "Regular", current: true },
    ]);
});

it("restores a remembered Ultrafast selection only when the current account still advertises it", async () => {
    const daemon = fakeVerityHarnessDaemonCreate();
    let document: VerityHarnessModelPreferenceDocument = { preferences: {} };
    const persistence = {
        read: () => document,
        write: (next: VerityHarnessModelPreferenceDocument) => {
            document = next;
        },
    };
    const catalog = verityHarnessModelCatalogProject(tierConfig(daemon));
    const models = verityHarnessModelStoreCreate({
        catalogRead: async () => catalog,
        preferencePersistence: persistence,
    });
    disposables.push(models);
    await models.load();
    models.selectionUsed({
        providerId: "codex",
        modelId: "astra",
        permissionMode: "auto",
        effort: "high",
        serviceTier: "ultrafast",
    });
    const reopened = verityHarnessModelStoreCreate({
        catalogRead: async () => catalog,
        preferencePersistence: persistence,
    });
    disposables.push(reopened);
    expect((await reopened.load()).lastUsedSelection.serviceTier).toBe("ultrafast");
    reopened.catalogChanged(verityHarnessModelCatalogProject(tierConfig(daemon, false)));
    expect(reopened.get()).toMatchObject({
        type: "ready",
        lastUsedSelection: { modelId: "astra", effort: "high" },
    });
    const snapshot = reopened.get();
    if (snapshot.type !== "ready") throw new Error("Model store not ready");
    expect(snapshot.lastUsedSelection.serviceTier).toBeUndefined();
    expect(
        reopened.modelSelect(snapshot.lastUsedSelection, { providerId: "codex", modelId: "astra" })
            .serviceTier,
    ).toBeUndefined();
});

const disposables: { [Symbol.dispose](): void }[] = [];
const connections: VerityHarnessConnection[] = [];

afterEach(() => {
    for (const disposable of disposables.splice(0)) disposable[Symbol.dispose]();
    for (const connection of connections.splice(0)) connection.close();
});

/** The fake daemon's configuration with one more provider offering one model. */
function configWithProvider(
    config: DaemonConfig,
    providerId: string,
    modelId: string,
): DaemonConfig {
    return {
        ...config,
        models: {
            ...config.models,
            [modelId]: { ...config.models["test-model"]!, name: modelId },
        },
        providers: {
            ...config.providers,
            [providerId]: {
                enabled: true,
                models: [{ enabled: true, id: modelId }],
                type: "claude",
            },
        },
    };
}

function modelIds(store: VerityHarnessModelStore): readonly string[] {
    const snapshot = store.get();
    if (snapshot.type !== "ready") return [];
    return snapshot.menus.modelOptions.map((option) => `${option.providerId}/${option.modelId}`);
}

async function harnessOpen(daemon: FakeVerityHarnessDaemon = fakeVerityHarnessDaemonCreate()) {
    const connection = connectVerityHarness({
        endpoint: "http://verity-harness.test/",
        token: "token",
        client: daemon.client,
        wait: () => new Promise((resolve) => setTimeout(resolve, 0)),
        now: () => 1_000,
    });
    connections.push(connection);
    const models = verityHarnessModelStoreCreate({
        catalogRead: async () =>
            verityHarnessModelCatalogProject((await daemon.client.getConfig()).config),
        sync: connection.sync,
    });
    disposables.push(models);
    await models.load();
    // Live: bootstrapped, and following the feed an announcement arrives on.
    await vi.waitFor(() => expect(daemon.streamLiveCount()).toBe(1));
    return { connection, daemon, models };
}

it("reads the catalog again when the daemon announces config.updated", async () => {
    const { daemon, models } = await harnessOpen();
    expect(modelIds(models)).toEqual(["test-provider/test-model"]);

    daemon.configSet(configWithProvider(daemon.configGet(), "grok", "grok-4.7"));
    daemon.eventEmit("config.updated", {});

    await vi.waitFor(() =>
        expect(modelIds(models)).toEqual(["test-provider/test-model", "grok/grok-4.7"]),
    );
    expect(daemon.callCount("getDesktopBootstrap")).toBe(1);
});

it("replaces the catalog from a replacement daemon's bootstrap without config.updated", async () => {
    const daemon = fakeVerityHarnessDaemonCreate();
    daemon.configSet(configWithProvider(daemon.configGet(), "retired", "retired-model"));
    const { models } = await harnessOpen(daemon);
    expect(modelIds(models)).toEqual(["test-provider/test-model", "retired/retired-model"]);

    // The restarted daemon comes back on a different configuration and never
    // announces a change: it has no idea what the previous process offered.
    const { retired: _retired, ...providers } = daemon.configGet().providers;
    daemon.configSet(
        configWithProvider({ ...daemon.configGet(), providers }, "claude_extra", "opus-5-5"),
    );
    daemon.daemonReplace({ version: "0.4.75" });

    await vi.waitFor(() =>
        expect(modelIds(models)).toEqual(["test-provider/test-model", "claude_extra/opus-5-5"]),
    );
});

it("keeps the newest catalog when an older read answers after it", async () => {
    const { source: sync, writer } = verityHarnessSyncCreate();
    const reads: ((catalog: VerityHarnessModelCatalog) => void)[] = [];
    const models = verityHarnessModelStoreCreate({
        catalogRead: () => new Promise((resolve) => reads.push(resolve)),
        sync,
    });
    disposables.push(models);
    const daemon = fakeVerityHarnessDaemonCreate();
    const before = verityHarnessModelCatalogProject(daemon.configGet());
    const after = verityHarnessModelCatalogProject(
        configWithProvider(daemon.configGet(), "grok", "grok-4.7"),
    );

    const loaded = models.load();
    expect(reads).toHaveLength(1);
    writer.updateReceived({
        kind: "event",
        cursor: "cursor-2",
        event: {
            cursor: "cursor-2",
            occurredAt: 1,
            payload: {},
            type: "config.updated",
        } as VerityHarnessEvent,
    });
    await vi.waitFor(() => expect(reads).toHaveLength(2));

    reads[1]!(after);
    await vi.waitFor(() => expect(models.get().type).toBe("ready"));
    reads[0]!(before);

    expect((await loaded).catalog).toBe(after);
    expect(models.get()).toMatchObject({ type: "ready", catalog: after });
});

it("loads the catalog from the configuration the connection's bootstrap carried", async () => {
    const daemon = fakeVerityHarnessDaemonCreate();
    const connection = connectVerityHarness({
        endpoint: "http://verity-harness.test/",
        token: "token",
        client: daemon.client,
        wait: () => new Promise((resolve) => setTimeout(resolve, 0)),
        now: () => 1_000,
    });
    connections.push(connection);
    const catalogCurrent = (): VerityHarnessModelCatalog | undefined => {
        const config = connection.config();
        return config === undefined ? undefined : verityHarnessModelCatalogProject(config);
    };
    await vi.waitFor(() => expect(catalogCurrent()).toBeDefined());
    const models = verityHarnessModelStoreCreate({
        catalogRead: async () =>
            verityHarnessModelCatalogProject((await daemon.client.getConfig()).config),
        catalogCurrent,
        sync: connection.sync,
    });
    disposables.push(models);

    await models.load();
    expect(modelIds(models)).toEqual(["test-provider/test-model"]);
    // Neither the load nor the follower it installed reads the configuration again.
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(daemon.callCount("getConfig")).toBe(0);

    // A change announced later is still read.
    daemon.configSet(configWithProvider(daemon.configGet(), "grok", "grok-4.7"));
    daemon.eventEmit("config.updated", {});
    await vi.waitFor(() =>
        expect(modelIds(models)).toEqual(["test-provider/test-model", "grok/grok-4.7"]),
    );
});

it("reads the catalog itself while the connection's configuration is being read again", async () => {
    const daemon = fakeVerityHarnessDaemonCreate();
    const connection = connectVerityHarness({
        endpoint: "http://verity-harness.test/",
        token: "token",
        client: daemon.client,
        wait: () => new Promise((resolve) => setTimeout(resolve, 0)),
        now: () => 1_000,
    });
    connections.push(connection);
    await vi.waitFor(() => expect(daemon.streamLiveCount()).toBe(1));
    const release = daemon.pause("getConfig");
    daemon.configSet(configWithProvider(daemon.configGet(), "grok", "grok-4.7"));
    daemon.eventEmit("config.updated", {});
    await vi.waitFor(() => expect(daemon.callCount("getConfig")).toBe(1));
    // What the connection holds is no longer current.
    expect(connection.config()).toBeUndefined();

    const models = verityHarnessModelStoreCreate({
        catalogRead: async () =>
            verityHarnessModelCatalogProject((await daemon.client.getConfig()).config),
        catalogCurrent: () => {
            const config = connection.config();
            return config === undefined ? undefined : verityHarnessModelCatalogProject(config);
        },
        sync: connection.sync,
    });
    disposables.push(models);
    const loaded = models.load();
    release();
    await loaded;
    expect(modelIds(models)).toEqual(["test-provider/test-model", "grok/grok-4.7"]);
    expect(daemon.callCount("getConfig")).toBe(2);
});

it("stops following the daemon once disposed", async () => {
    const { daemon, models } = await harnessOpen();
    models[Symbol.dispose]();
    const reads = daemon.callCount("getConfig");

    daemon.eventEmit("config.updated", {});
    // The connection's own config reload is the one read this event causes.
    await vi.waitFor(() => expect(daemon.callCount("getConfig")).toBe(reads + 1));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(daemon.callCount("getConfig")).toBe(reads + 1);
});

it("re-derives a session draft's pickers from a changed catalog and keeps its selection", () => {
    const daemon = fakeVerityHarnessDaemonCreate();
    const before = verityHarnessModelCatalogProject(
        configWithProvider(daemon.configGet(), "retired", "retired-model"),
    );
    const selection = {
        providerId: "retired",
        modelId: "retired-model",
        effort: "high",
        permissionMode: "full_access",
    } as const;
    const { store: draft, writer } = verityHarnessSessionDraftStoreOwnedCreate({
        catalog: before,
        selection,
    });
    const listener = vi.fn();
    draft.subscribe(listener);

    writer.catalogChanged(before);
    expect(listener).not.toHaveBeenCalled();

    const after = verityHarnessModelCatalogProject(
        configWithProvider(daemon.configGet(), "grok", "grok-4.7"),
    );
    writer.catalogChanged(after);

    expect(listener).toHaveBeenCalledTimes(1);
    expect(
        draft.get().menus.modelOptions.map((option) => `${option.providerId}/${option.modelId}`),
    ).toEqual(["test-provider/test-model", "grok/grok-4.7"]);
    // The reader's choice is theirs: a model the daemon stopped offering stays chosen.
    expect(draft.get().selection).toBe(selection);
});

/** A real session state from the fake daemon, standing on a model the test names. */
async function sessionStateRead(overrides: Partial<SessionState>): Promise<SessionState> {
    const daemon = fakeVerityHarnessDaemonCreate();
    const project = daemon.projectSeed({ id: "project-a" });
    const agent = daemon.agentSeed(project.id, { id: "agent-a" });
    const connection = connectVerityHarness({
        endpoint: "http://verity-harness.test/",
        token: "token",
        client: daemon.client,
        wait: () => new Promise((resolve) => setTimeout(resolve, 0)),
        now: () => 1_000,
    });
    connections.push(connection);
    let state: SessionState | undefined;
    connection.connectSession({
        sessionId: agent.id,
        onChange: (_elements, next) => {
            state = next;
        },
    });
    await vi.waitFor(() => expect(state?.connection).toBe("live"));
    return { ...state!, ...overrides };
}

it("refreshes an open conversation's pickers from a changed catalog without switching its model", async () => {
    const daemon = fakeVerityHarnessDaemonCreate();
    const before = verityHarnessModelCatalogProject(daemon.configGet());
    const after = verityHarnessModelCatalogProject(
        configWithProvider(daemon.configGet(), "grok", "grok-4.7"),
    );
    const state = await sessionStateRead({
        providerId: "retired",
        modelId: "retired-model",
        effort: "ultra",
        permissionMode: "full_access",
    });
    const actions = {
        switchModel: vi.fn(() => "switch"),
        setEffort: vi.fn(() => "effort"),
        setServiceTier: vi.fn(() => "tier"),
    };
    let deliver: ((catalog: VerityHarnessModelCatalog) => void) | undefined;
    const chat = verityHarnessChatStoreCreate(state.sessionId as VerityHarnessSessionId, {
        catalog: before,
        catalogFollow: (listener) => {
            deliver = listener;
            return () => undefined;
        },
        transcriptConnect: ({ onChange }) => {
            onChange([], state, []);
            return { close: () => undefined, loadMore: () => undefined };
        },
        connectActions: actions as unknown as VerityHarnessChatDeps["connectActions"],
        connectMutationSubscribe: () => () => undefined,
    });
    disposables.push(chat);
    chat.subscribe(() => undefined);

    deliver!(after);

    const menus = chat.get().menus;
    expect(menus?.modelOptions.map((option) => `${option.providerId}/${option.modelId}`)).toEqual([
        "test-provider/test-model",
        "grok/grok-4.7",
    ]);
    expect(menus?.currentModelId).toBe("retired-model");
    expect(actions.switchModel).not.toHaveBeenCalled();
    expect(actions.setEffort).not.toHaveBeenCalled();
    expect(actions.setServiceTier).not.toHaveBeenCalled();
});
