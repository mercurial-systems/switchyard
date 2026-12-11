import type {
    DesktopConfig,
    DesktopRuntimeSnapshot,
    WorkbenchBridge,
} from "../shared/desktopContract";

const CONFIG_KEY = "workbench.config.v1";

/**
 * The renderer's adapters' capabilities, built in the page. The engine is always the page's
 * own origin: the host serves this bundle at `workbench://app/` and forwards `/v0/*` to the
 * engine, so the runtime is "ready" from the first frame and the connection loader reports
 * whether the engine actually answers.
 */
export function embedBridgeCreate(): WorkbenchBridge {
    const ready: DesktopRuntimeSnapshot = {
        phase: "ready",
        activeTarget: {
            authentication: "verityHarness",
            detail: "This Mac",
            id: "local",
            kind: "local",
            label: "Harness",
            mode: "local",
            verityHarnessHttpUrl: window.location.origin,
            verityHarnessVersion: "0.0.0",
        },
        activeTargetId: "local",
        connectionId: 1,
        mode: "local",
        targets: [],
        update: { status: "idle" },
    };
    return {
        runtimeGet: async () => ready,
        subscribe: () => () => undefined,
        // Hosted inside a Switchyard view, there is no window chrome of its own.
        windowStateGet: async () => ({ fullScreen: false }),
        windowStateSubscribe: () => () => undefined,
        async desktopConfigWrite(config) {
            try {
                localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
            } catch {
                /* Preferences then last for this page only. */
            }
        },
        directoryPick: async () => undefined,
    };
}

/** The preferences this page saved, or the defaults: dark, read-only, the model's default effort. */
export function embedConfigRead(defaultEffort: string): DesktopConfig {
    const fallback: DesktopConfig = {
        appearance: "dark",
        defaultEffort,
        defaultPermissionMode: "read_only",
        modelPreferences: [],
        scrollbarVisibility: "automatic",
        version: 1,
    };
    try {
        const stored = JSON.parse(localStorage.getItem(CONFIG_KEY) ?? "null") as unknown;
        if (typeof stored !== "object" || stored === null) return fallback;
        const config = { ...fallback, ...(stored as Partial<DesktopConfig>) };
        // Never above the engine's ceiling, whatever an older page saved.
        const mode = config.defaultPermissionMode;
        return {
            ...config,
            appearance: "dark",
            defaultPermissionMode: mode === "workspace_write" ? mode : "read_only",
            version: 1,
        };
    } catch {
        return fallback;
    }
}
