import type { TerminalConnection } from "../transport.js";
import type { VerityHarnessDeviceBridgeHost } from "./verityHarnessDeviceBridgeHost.js";
import type {
    VerityHarnessGroupId,
    VerityHarnessOpenInTarget,
    VerityHarnessOpenInTargets,
    VerityHarnessTerminalId,
    VerityHarnessWorkspaceFileBytes,
} from "./verityHarnessTypes.js";

/** What the host made of a request to serve an HTML artifact version as a site. */
export type VerityHarnessArtifactSiteOpening =
    | { readonly type: "opened"; readonly url: string }
    /**
     * The desktop app this renderer runs in predates artifact sites. The
     * renderer is updated on its own, so it can be newer than the app around
     * it; updating the app is what lets the page run.
     */
    | { readonly type: "app-outdated" };

/**
 * Desktop-local services that are not Verity Harness product resources.
 *
 * The state package talks to Verity Harness directly for every `/v0` read and
 * mutation. This boundary is intentionally limited to work that needs the
 * desktop host: launching another application, turning local bytes into an
 * isolated preview asset, placing an attachment chosen by the user, and
 * attaching the terminal's binary WebSocket protocol.
 */
export interface VerityHarnessHostServices {
    openInTargetsRead(): Promise<VerityHarnessOpenInTargets>;
    /**
     * Hands the group's directory to that application, and records it as the one
     * this machine opened a project in most recently. The whole target is passed
     * because the host is what remembers the choice across a reload, and the
     * control that wears it needs the label and the icon, not only the id.
     */
    openIn(groupId: VerityHarnessGroupId, target: VerityHarnessOpenInTarget): Promise<void>;
    workspaceFileBytesRead(
        groupId: VerityHarnessGroupId,
        path: string,
        signal?: AbortSignal,
    ): Promise<VerityHarnessWorkspaceFileBytes>;
    htmlPreviewOpen(groupId: VerityHarnessGroupId, path: string): Promise<string>;
    /**
     * Serves one numbered version of an HTML artifact as a site of its own and
     * names the address of its entry. Absent where the host has no isolated
     * guest to show such a site in. Rejects when the host serves sites and
     * could not serve this one.
     */
    artifactSiteOpen?(artifactId: string, version: number): Promise<VerityHarnessArtifactSiteOpening>;
    /**
     * Where a file the reader chose lives on this machine, when it lives
     * anywhere. A pasted screenshot exists only in the browser and answers
     * undefined, as does a host that cannot tell.
     */
    attachmentSourcePath(file: File): string | undefined;
    /**
     * Whether an agent working in this group could open that path as it stands,
     * because its work and the reader's disk are the same machine. When they
     * are, an attachment needs no transfer at all and is named where it lies.
     * A container workspace and a Verity Harness on another machine both answer false, and
     * the caller sends the bytes instead.
     */
    attachmentSourceReachable(groupId: VerityHarnessGroupId, sourcePath: string): Promise<boolean>;
    /** Places an attachment by value, as base64. The route for bytes with no path. */
    attachmentWrite(
        groupId: VerityHarnessGroupId,
        name: string,
        content: string,
    ): Promise<{ readonly path: string }>;
    terminalConnect(
        workspaceId: VerityHarnessGroupId,
        terminalId: VerityHarnessTerminalId,
    ): TerminalConnection;
    /**
     * USB devices, Bluetooth adapters, and ports of this computer, bridged to
     * a workspace of this Verity Harness. Absent where there is nothing to bridge
     * to: the machine's own Verity Harness is this computer.
     */
    readonly deviceBridges?: VerityHarnessDeviceBridgeHost;
}
