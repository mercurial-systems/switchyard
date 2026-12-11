import { VerityHarnessApiError } from "@verity-harness/client";
import { afterEach, expect, it, vi } from "vitest";
import { connectVerityHarness } from "../verityHarnessConnection/connectVerityHarness.js";
import type { VerityHarnessConnection } from "../verityHarnessConnection/types.js";
import { fakeVerityHarnessDaemonCreate } from "../testing/fakeVerityHarnessDaemon.js";
import type { UserError } from "../types.js";
import { verityHarnessChatStoreCreate, type VerityHarnessChatStore } from "./verityHarnessChatStore.js";
import { verityHarnessModelCatalogProject } from "./verityHarnessProject.js";
import type { VerityHarnessSessionId } from "./verityHarnessTypes.js";

/* One client message ID is one row in the conversation, whatever the daemon
 * does with it: taken, redelivered, or refused because it started draining. */

const openConnections: VerityHarnessConnection[] = [];
const disposers: (() => void)[] = [];

afterEach(() => {
    for (const dispose of disposers.splice(0)) dispose();
    for (const connection of openConnections.splice(0)) connection.close();
});

async function chatOpen() {
    const daemon = fakeVerityHarnessDaemonCreate();
    const project = daemon.projectSeed({ id: "project-a" });
    daemon.agentSeed(project.id, { id: "agent-a" });
    const connection = connectVerityHarness({
        endpoint: "http://verity-harness.test/",
        token: "token",
        client: daemon.client,
        wait: () => new Promise((resolve) => setTimeout(resolve, 0)),
        now: () => 1_000,
    });
    openConnections.push(connection);
    connection.connectGroups({ onChange: () => undefined, onError: () => undefined });
    const store: VerityHarnessChatStore = verityHarnessChatStoreCreate("agent-a" as VerityHarnessSessionId, {
        catalog: verityHarnessModelCatalogProject(daemon.configGet()),
        transcriptConnect: (options) => {
            const session = connection.connectSession({
                sessionId: options.sessionId,
                onChange: (elements, state) => options.onChange(elements, state, []),
                onError: options.onError,
            });
            return { close: () => session.close(), loadMore: (token) => session.loadMore(token) };
        },
        connectActions: connection,
        connectMutationSubscribe: () => () => undefined,
    });
    disposers.push(store.subscribe(() => undefined));
    await vi.waitFor(() => expect(store.get().ready).toBe(true));
    return { daemon, store };
}

function rows(store: VerityHarnessChatStore, text: string) {
    return store
        .get()
        .entries.filter((entry) => entry.kind === "message" && entry.message.text === text);
}

it("keeps one row for one message through its event, a reconnect, and its response", async () => {
    const { daemon, store } = await chatOpen();
    const respond = daemon.pause("sendMessage:respond");
    await store.messageSend("Exactly once");
    await vi.waitFor(() => expect(daemon.callCount("sendMessage")).toBe(1));
    expect(rows(store, "Exactly once")).toHaveLength(1);

    // The stream drops while the response is still out, so the transcript is
    // read again from the daemon with the send already in it.
    daemon.streamDropAll();
    await vi.waitFor(() => expect(daemon.streamLiveCount()).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(rows(store, "Exactly once")).toHaveLength(1);
    respond();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(rows(store, "Exactly once")).toHaveLength(1);
});

it("removes a send a draining daemon refused, hands it back, and keeps a resend to one row", async () => {
    const { daemon, store } = await chatOpen();
    daemon.failOnce(
        "sendMessage",
        new VerityHarnessApiError(503, "Verity Harness is draining.", "draining", null),
    );
    const refused = vi.fn<(error: UserError) => void>();
    await store.messageSend("Racing the drain", [], refused);
    await vi.waitFor(() => expect(refused).toHaveBeenCalledTimes(1));
    // The refused row is gone rather than left behind as a ghost.
    expect(rows(store, "Racing the drain")).toEqual([]);
    expect(daemon.callCount("sendMessage")).toBe(1);

    await store.messageSend("Racing the drain");
    await vi.waitFor(() => expect(daemon.callCount("sendMessage")).toBe(2));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(rows(store, "Racing the drain")).toHaveLength(1);
});
