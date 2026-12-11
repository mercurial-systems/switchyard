/**
 * What the renderer's adapters need from the page that hosts them. Upstream this was the
 * Electron preload bridge with some eighty methods (updates, onboarding, browser guests,
 * debug, profiler, voice). The embed host owns the Electron main process now, so the
 * renderer builds this small surface itself (see `sources/embed/embedBridge.ts`) from the
 * host's `window.verityHarnessHost` preload API and its own storage.
 */
export type DesktopMode = "local";

/** Appearance source applied to the renderer. The Switchyard is dark only. */
export type DesktopAppearanceMode = "dark" | "light" | "system";
export type DesktopScrollbarVisibility = "always" | "automatic";
/** Where a plain click on a web link opens. v1 always hands it to the host. */
export type DesktopLinkOpenPlacement = "panel" | "browser";
/** Kept only so older preference documents still parse; nothing acts on it. */
export type DesktopKeepAwakeMode = "on" | "agent" | "off";

/** Access granted to a newly created session. The engine refuses the two above its ceiling. */
export type DesktopPermissionMode = "auto" | "workspace_write" | "read_only" | "full_access";

/** One provider-qualified model identity in preferences. */
export interface DesktopModelIdentity {
    readonly providerId: string;
    readonly modelId: string;
}

/** The explicit model and effort a new session starts with. */
export interface DesktopDefaultModel extends DesktopModelIdentity {
    readonly effort?: string;
}

/** The choices most recently made while using one provider-qualified model. */
export interface DesktopModelPreference extends DesktopModelIdentity {
    readonly lastEffort?: string;
    /** The exact agent-owned tier ID; null selects the agent's labeled default route. */
    readonly lastSpeed: string | null;
}

/** Window-local preferences, kept in the renderer's own storage. */
export interface DesktopConfig {
    readonly appearance: DesktopAppearanceMode;
    readonly defaultModel?: DesktopDefaultModel;
    readonly defaultEffort: string;
    readonly defaultPermissionMode: DesktopPermissionMode;
    readonly keepAwake?: DesktopKeepAwakeMode;
    readonly lastPickedModel?: DesktopModelIdentity;
    readonly linkOpen?: DesktopLinkOpenPlacement;
    readonly modelPreferences: readonly DesktopModelPreference[];
    readonly previewUpdatesEnabled?: boolean;
    readonly scrollbarVisibility: DesktopScrollbarVisibility;
    readonly titleShimmerEnabled?: boolean;
    readonly version: 1;
}

export type DesktopStartRequest = { mode: "local" };

export interface DesktopTopologyTarget {
    detail: string;
    id: string;
    kind: "local" | "remote";
    label: string;
    mode: DesktopMode;
}

export type DesktopActiveTarget = DesktopTopologyTarget & {
    authentication: "verityHarness";
    mode: "local";
    verityHarnessVersion: string;
    /**
     * Base URL the renderer reaches the engine through. Embedded, it is the page's own
     * origin (`workbench://app`), whose `/v0/*` the host forwards to the engine socket.
     */
    verityHarnessHttpUrl: string;
};

export interface DesktopUpdateSnapshot {
    availableVersion?: string;
    downloadedFraction?: number;
    message?: string;
    status: "idle" | "checking" | "available" | "downloading" | "downloaded" | "error";
}

export type DesktopRuntimeSnapshot =
    | {
          phase: "starting";
          message: string;
          request: DesktopStartRequest;
          targets: readonly DesktopTopologyTarget[];
          update: DesktopUpdateSnapshot;
      }
    | {
          phase: "ready";
          activeTarget: DesktopActiveTarget;
          activeTargetId: string;
          connectionId: number;
          mode: DesktopMode;
          targets: readonly DesktopTopologyTarget[];
          update: DesktopUpdateSnapshot;
      }
    | {
          phase: "error";
          message: string;
          request: DesktopStartRequest;
          retryable: boolean;
          retrying?: boolean;
          targets: readonly DesktopTopologyTarget[];
          update: DesktopUpdateSnapshot;
      };

/** The window chrome the renderer cannot observe for itself. */
export interface DesktopWindowState {
    readonly fullScreen: boolean;
}

/** The renderer-side capabilities the adapters use; built by `embedBridgeCreate`. */
export interface WorkbenchBridge {
    runtimeGet(): Promise<DesktopRuntimeSnapshot>;
    subscribe(listener: (snapshot: DesktopRuntimeSnapshot) => void): () => void;
    windowStateGet(): Promise<DesktopWindowState>;
    windowStateSubscribe(listener: (state: DesktopWindowState) => void): () => void;
    desktopConfigWrite(config: DesktopConfig): Promise<void>;
    /** The Switchyard chooses folders; the embedded renderer never picks one. */
    directoryPick(): Promise<string | undefined>;
}
