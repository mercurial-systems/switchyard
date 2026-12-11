import { io } from "socket.io-client";

import type { VeritySocket } from "./VeritySessionClient.js";

/**
 * Opens the Socket.IO connection Verity Harness speaks over.
 *
 * Verity Harness's server is a Socket.IO server, so there is nothing to decide here and nothing for a caller
 * to supply: this module talks to Verity Harness, and this is how Verity Harness is talked to. A client takes a
 * factory only so a test can hand it a socket it can drive by hand.
 */
export function connectVeritySocket(url: string, options: Record<string, unknown>): VeritySocket {
    return io(url, options) as unknown as VeritySocket;
}
