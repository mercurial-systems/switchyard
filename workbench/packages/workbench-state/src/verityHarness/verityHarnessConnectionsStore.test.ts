import type { ConnectionListResponse, VerityHarnessClient } from "@verity-harness/client";
import { afterEach, expect, it, vi } from "vitest";
import { verityHarnessSyncCreate } from "../verityHarnessConnection/verityHarnessSync.js";
import { fakeVerityHarnessDaemonCreate } from "../testing/fakeVerityHarnessDaemon.js";
import {
    verityHarnessConnectionsStoreCreate,
    type VerityHarnessConnectionItem,
    type VerityHarnessConnectionsStore,
} from "./verityHarnessConnectionsStore.js";

const stores: VerityHarnessConnectionsStore[] = [];

afterEach(() => {
    for (const store of stores.splice(0)) store[Symbol.dispose]();
});

function remote(id: string, name: string): ConnectionListResponse["connections"][number] {
    return { id, name, orderKey: id } as ConnectionListResponse["connections"][number];
}

it("lists the membership last confirmed before the daemon is asked, and replaces it with the answer", async () => {
    const listed: ConnectionListResponse = {
        connections: [remote("core", "Core"), remote("lab", "Lab")],
        version: "v2",
    } as ConnectionListResponse;
    const listConnections = vi.fn(async () => listed);
    const client = { listConnections } as unknown as VerityHarnessClient;
    let kept: readonly VerityHarnessConnectionItem[] | undefined = [
        { id: "connection:core", name: "Core", remoteId: "core" },
        { id: "connection:gone", name: "Gone", remoteId: "gone" },
    ];
    const { source, writer } = verityHarnessSyncCreate();
    const store = verityHarnessConnectionsStoreCreate(client, source, {
        read: () => kept,
        write: (items) => {
            kept = items;
        },
    });
    stores.push(store);
    store.subscribe(() => undefined);

    // Known at once, while nothing has been read.
    expect(store.get().items.map((item) => item.id)).toEqual([
        "local",
        "connection:core",
        "connection:gone",
    ]);
    expect(listConnections).not.toHaveBeenCalled();

    // The daemon's own answer, once its connection has bootstrapped, is what stands.
    const daemon = fakeVerityHarnessDaemonCreate();
    writer.bootstrapReceived(await daemon.client.getDesktopBootstrap());
    await vi.waitFor(() =>
        expect(store.get().items.map((item) => item.id)).toEqual([
            "local",
            "connection:core",
            "connection:lab",
        ]),
    );
    expect(kept).toEqual([
        { id: "connection:core", name: "Core", remoteId: "core" },
        { id: "connection:lab", name: "Lab", remoteId: "lab" },
    ]);
});

it("ignores a remembered entry that does not name its own connection", () => {
    const client = { listConnections: vi.fn() } as unknown as VerityHarnessClient;
    const { source } = verityHarnessSyncCreate();
    const store = verityHarnessConnectionsStoreCreate(client, source, {
        read: () => [
            { id: "local", name: "Not a remote" },
            { id: "connection:other", name: "Mismatched", remoteId: "core" },
        ],
        write: () => undefined,
    });
    stores.push(store);
    expect(store.get().items.map((item) => item.id)).toEqual(["local"]);
});
