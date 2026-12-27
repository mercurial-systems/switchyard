import { importTargets } from "./store/import-targets";
import { hostIpc as ipcMain } from "./host";

import { parseContacts } from "@investors";
import { importContactsRequestSchema } from "@shared/graph";
import type { DomainStore } from "./store/domain";
import { GraphDomain } from "./store/graph";

/** Founder-side graph IPC: read the graph, import the founder's own contacts export (local only). */
export function registerGraphIpc(store: () => Promise<DomainStore>): void {
    const graph = async () => new GraphDomain(await store());
    ipcMain.handle("graph.importTargets", async (_event, value) => {
        if (typeof value !== "string") throw Error("Select a target file.");
        return importTargets(await store(), value);
    });
    ipcMain.handle("graph.snapshot", async () => await (await graph()).snapshot());
    ipcMain.handle("graph.importContacts", async (_event, value) => {
        const request = importContactsRequestSchema.parse(value);
        return await (await graph()).importContacts(parseContacts(request.text, request.format), request.fileName);
    });
}
