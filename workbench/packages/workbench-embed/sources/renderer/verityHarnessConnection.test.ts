// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { fakeVerityHarnessDaemonCreate } from "workbench-state/testing";
import { verityHarnessConnectionOpen, type VerityHarnessConnectionHandle } from "./verityHarnessConnection";

// The app package brings the whole renderer UI with it; this connection needs only its types.
vi.mock("workbench-app", () => ({}));

const handles: VerityHarnessConnectionHandle[] = [];
const unsubscribes: (() => void)[] = [];

afterEach(() => {
    for (const unsubscribe of unsubscribes.splice(0)) unsubscribe();
    for (const handle of handles.splice(0)) handle.dispose();
});

function connectionOpen(
    daemon: ReturnType<typeof fakeVerityHarnessDaemonCreate>,
    options: { readonly local: boolean },
): VerityHarnessConnectionHandle {
    const handle = verityHarnessConnectionOpen({
        client: daemon.client,
        cloudHost: {
            cloudAuthCallbackSubscribe: () => () => undefined,
            cloudAuthCallbackTake: async () => undefined,
            cloudAuthConfigurationGet: () => new Promise(() => undefined),
            cloudAuthOpen: async () => undefined,
        },
        deps: {
            changed: () => undefined,
            conversationOpen: () => undefined,
            groupForget: () => undefined,
            subtasksForget: () => undefined,
            groupOpen: () => undefined,
        },
        verityHarnessHttpUrl: "http://verity-harness.test",
        verityHarnessId: options.local ? "local" : "remote",
        host: { applicationMenuOpen: () => undefined, directoryPick: async () => undefined },
        memberProfileRequired: !options.local,
        modelPreferencePersistence: { read: () => undefined, write: () => undefined },
        terminalColorScheme: () => "light",
    });
    handles.push(handle);
    return handle;
}

/** What a machine that has never had Verity Harness reports before its first project. */
const freshMachineOnboarding = {
    completed: false,
    steps: {
        profile: { done: false },
        project: { done: false },
        providers: { done: true, signedIn: ["claude"] },
    },
};

it("loads the local workspace on a fresh machine that has no profile", async () => {
    const daemon = fakeVerityHarnessDaemonCreate();
    daemon.onboardingSet(freshMachineOnboarding);
    const handle = connectionOpen(daemon, { local: true });

    await vi.waitFor(() => expect(handle.get()).toBeDefined());
    expect(daemon.callCount("getDesktopBootstrap")).toBe(1);
    expect(handle.failure()).toBeUndefined();
});

it("keeps a remote member without a profile out of the workspace", async () => {
    const daemon = fakeVerityHarnessDaemonCreate();
    daemon.onboardingSet(freshMachineOnboarding);
    const handle = connectionOpen(daemon, { local: false });

    // Startup state arrives, so the member can be asked for a profile...
    await vi.waitFor(() => expect(handle.setup?.onboarding.get().available).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 50));
    // ...but nothing that needs one is kept. The one bootstrap tried beside the feed said a
    // profile is still owed, so it was set aside and the feed opened beside it closed.
    expect(handle.get()).toBeUndefined();
    expect(daemon.callCount("getDesktopBootstrap")).toBe(1);
    expect(daemon.streamLiveCount()).toBe(0);
});

it("loads the workspace without reading health, onboarding, profile, or config apart", async () => {
    const daemon = fakeVerityHarnessDaemonCreate();
    const handle = connectionOpen(daemon, { local: true });

    await vi.waitFor(() => expect(handle.get()).toBeDefined());
    // The bootstrap carried all of them, and the model catalog came from its configuration.
    expect(daemon.callCount("getDesktopBootstrap")).toBe(1);
    expect(daemon.callCount("getHealth")).toBe(0);
    expect(daemon.callCount("getOnboarding")).toBe(0);
    expect(daemon.callCount("getProfile")).toBe(0);
    expect(daemon.callCount("getConfig")).toBe(0);
});

it("follows a daemon restarted behind the same endpoint onto its version and models", async () => {
    const daemon = fakeVerityHarnessDaemonCreate();
    daemon.healthSet({ daemon: "0.4.73-preview.4" });
    const changed = vi.fn();
    const modelIds = (): readonly string[] => {
        const models = handle.get()?.models.get();
        return models?.type === "ready"
            ? models.catalog.providers.flatMap((provider) =>
                  provider.models.map((model) => `${provider.id}/${model.id}`),
              )
            : [];
    };
    const handle = verityHarnessConnectionOpen({
        client: daemon.client,
        cloudHost: {
            cloudAuthCallbackSubscribe: () => () => undefined,
            cloudAuthCallbackTake: async () => undefined,
            cloudAuthConfigurationGet: () => new Promise(() => undefined),
            cloudAuthOpen: async () => undefined,
        },
        deps: {
            changed,
            conversationOpen: () => undefined,
            groupForget: () => undefined,
            subtasksForget: () => undefined,
            groupOpen: () => undefined,
        },
        verityHarnessHttpUrl: "http://verity-harness.test",
        verityHarnessId: "local",
        host: { applicationMenuOpen: () => undefined, directoryPick: async () => undefined },
        memberProfileRequired: false,
        modelPreferencePersistence: {
            read: () => undefined,
            write: () => undefined,
        },
        terminalColorScheme: () => "light",
    });
    handles.push(handle);
    await vi.waitFor(() => expect(handle.get()).toBeDefined());
    const session = handle.get()!;
    await vi.waitFor(() =>
        expect(session.connection.get()).toMatchObject({
            connection: "connected",
            version: "0.4.73-preview.4",
        }),
    );

    expect(modelIds()).toEqual(["test-provider/test-model"]);

    // The restarted daemon also came back with a provider switched on, and it
    // never announces that: it has no idea what the previous process offered.
    const config = daemon.configGet();
    daemon.configSet({
        ...config,
        models: { ...config.models, "grok-4.7": { ...config.models["test-model"]!, name: "Grok" } },
        providers: {
            ...config.providers,
            grok: { enabled: true, models: [{ enabled: true, id: "grok-4.7" }], type: "grok" },
        },
    });
    // Until the replacement's own health admits it, nothing of it is taken:
    // the last confirmed version and models stay while the window reconnects.
    const healthRelease = daemon.pause("getHealth");
    daemon.daemonReplace({ version: "0.4.75" });
    await vi.waitFor(() => expect(session.connection.get().connection).toBe("disconnected"));
    expect(daemon.callCount("getDesktopBootstrap")).toBe(1);
    expect(session.connection.get().version).toBe("0.4.73-preview.4");
    expect(modelIds()).toEqual(["test-provider/test-model"]);

    healthRelease();
    await vi.waitFor(() =>
        expect(session.connection.get()).toMatchObject({
            connection: "connected",
            version: "0.4.75",
        }),
    );
    await vi.waitFor(() =>
        expect(modelIds()).toEqual(["test-provider/test-model", "grok/grok-4.7"]),
    );
    // Reconciled in place: the same session and stores, never a new one.
    expect(handle.get()).toBe(session);
});
