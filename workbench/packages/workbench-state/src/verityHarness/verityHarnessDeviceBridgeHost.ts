/**
 * The desktop host's side of local bridges: the USB devices plugged into this
 * computer, and the bridges and forwards this computer holds open.
 *
 * Verity Harness knows a bridge only from the moment it is open, and knows nothing
 * of where its local end goes. Both of those live in the desktop host, which
 * holds every bridge's WebSocket, so this contract is how the host says so.
 * The desktop host produces exactly these shapes; product state joins them with
 * the daemon's own bridge list.
 */

/** One USB device plugged into this computer. */
export interface VerityHarnessLocalUsbDevice {
    /** Its USB/IP bus ID on this computer, stable for as long as it stays plugged in. */
    readonly busId: string;
    /** Lowercase four-digit hexadecimal, as Verity Harness reports them. */
    readonly vendorId: string;
    readonly productId: string;
    /** The product's own name, or one made from its IDs when it reports none. */
    readonly name: string;
    readonly manufacturer: string | null;
    /** A USB Bluetooth controller, which becomes a Bluetooth adapter on the workspace's machine. */
    readonly bluetooth: boolean;
}

/** Whether this computer can export USB devices at all, and which are plugged in. */
export type VerityHarnessLocalUsb =
    | { readonly available: true; readonly devices: readonly VerityHarnessLocalUsbDevice[] }
    | { readonly available: false; readonly reason: string };

/**
 * Where one held bridge stands. A bridge that dropped for a reason that may
 * pass reconnects on its own; one refused for a reason that will not stays
 * `failed` with that reason until it is closed.
 */
export type VerityHarnessLocalBridgeStatus = "connecting" | "open" | "reconnecting" | "failed";

interface VerityHarnessLocalBridgeBase {
    /** Minted by the host, and the same across every reconnect. */
    readonly id: string;
    readonly workspaceId: string;
    readonly name: string;
    readonly status: VerityHarnessLocalBridgeStatus;
    /** Why the last attempt did not hold, while reconnecting or failed. */
    readonly error: string | null;
}

/** A USB device of this computer attached to the workspace's machine. */
export interface VerityHarnessLocalUsbBridge extends VerityHarnessLocalBridgeBase {
    readonly kind: "usb";
    /** The Verity Harness bridge carrying it now. Each reconnect opens a new one. */
    readonly bridgeId: string | null;
    readonly busId: string;
    readonly vendorId: string;
    readonly productId: string;
    readonly bluetooth: boolean;
    /** Interfaces this computer's own drivers kept, which the workspace cannot use. */
    readonly heldInterfaces: readonly number[];
}

/** A port on the workspace's machine whose connections reach a port on this computer. */
export interface VerityHarnessLocalPortBridge extends VerityHarnessLocalBridgeBase {
    readonly kind: "workspaceToLocal";
    readonly bridgeId: string | null;
    /** Where programs in the workspace connect, once Verity Harness is listening there. */
    readonly workspacePort: number | null;
    readonly localPort: number;
    readonly connections: number;
}

/** A port on this computer whose connections reach a port in the workspace. */
export interface VerityHarnessLocalForward extends VerityHarnessLocalBridgeBase {
    readonly kind: "localToWorkspace";
    readonly localPort: number;
    readonly workspaceHost: string;
    readonly workspacePort: number;
    readonly connections: number;
}

export type VerityHarnessLocalBridge =
    | VerityHarnessLocalUsbBridge
    | VerityHarnessLocalPortBridge
    | VerityHarnessLocalForward;

/** What the host holds and sees for one Verity Harness connection. */
export interface VerityHarnessDeviceBridgeHostState {
    readonly usb: VerityHarnessLocalUsb;
    readonly bridges: readonly VerityHarnessLocalBridge[];
}

export interface VerityHarnessDeviceBridgeHostHandlers {
    /** The whole current state, every time it changes. */
    stateReceived(state: VerityHarnessDeviceBridgeHostState): void;
    /** The desktop app around this renderer predates local bridges. */
    appOutdated(): void;
    /** The host could not be reached; it is being asked again. */
    failed(message: string): void;
}

export interface VerityHarnessUsbAttachRequest {
    readonly workspaceId: string;
    readonly busId: string;
    readonly name: string;
}

export interface VerityHarnessWorkspaceToLocalRequest {
    readonly workspaceId: string;
    /** `0` lets Verity Harness choose. */
    readonly workspacePort: number;
    readonly localPort: number;
}

export interface VerityHarnessLocalToWorkspaceRequest {
    readonly workspaceId: string;
    /** `0` lets this computer choose. */
    readonly localPort: number;
    readonly workspacePort: number;
}

/**
 * Local bridges, as the desktop host offers them to one Verity Harness connection.
 * Each opening resolves once the bridge is established, and rejects with the
 * reason it could not be, so the place that asked can say why.
 */
export interface VerityHarnessDeviceBridgeHost {
    stateFollow(handlers: VerityHarnessDeviceBridgeHostHandlers): () => void;
    usbAttach(request: VerityHarnessUsbAttachRequest): Promise<void>;
    workspaceToLocalOpen(request: VerityHarnessWorkspaceToLocalRequest): Promise<void>;
    localToWorkspaceOpen(request: VerityHarnessLocalToWorkspaceRequest): Promise<void>;
    /** Closes one bridge or forward this computer holds, by its host ID. */
    bridgeClose(id: string): Promise<void>;
}
