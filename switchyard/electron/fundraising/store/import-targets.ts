import { z } from "zod";
import { graphNodeSchema, targetListSchema, FOUNDER_ID } from "@investors";
import { audit, type DomainStore } from "./domain";
import { nodeStatement } from "./graph";

// Founder-supplied, local JSON only. There is no seed list. Keep conflicting
// records unchanged and reject a partial or dangling import atomically.
const archive = z.object({
    nodes: z.array(graphNodeSchema).max(50000),
    lists: z.array(targetListSchema).max(500),
}).strict();

export async function importTargets(store: DomainStore, text: string) {
    if (text.length > 25_000_000) throw Error("Target file is too large.");
    const { nodes, lists } = archive.parse(JSON.parse(text));
    const ids = new Set(nodes.map(n => n.id));
    if (ids.has(FOUNDER_ID) || ids.size !== nodes.length || new Set(lists.map(l => l.id)).size !== lists.length)
        throw Error("Duplicate or reserved ID in target file.");
    if (lists.some(l => l.members.some(m => !ids.has(m.id)))) throw Error("A list references a missing investor.");
    await store.transaction(async tx => {
        const existing = await tx.execute("select id from graph_nodes union select id from graph_lists");
        if (existing.rows.some(row => ids.has(String(row.id)) || lists.some(l => l.id === row.id)))
            throw Error("These targets already exist. Nothing was changed.");
        for (const node of nodes) await tx.execute(nodeStatement(node));
        for (const list of lists) await tx.execute({
            sql: "insert into graph_lists(id,data,created_at) values (?,?,?)",
            args: [list.id, JSON.stringify(list), list.createdAt],
        });
        await audit(tx, "founder", "graph.import", "targets", { nodes: nodes.length, lists: lists.length });
    });
    store.emit({ type:"graph", change:{ nodes, lists }, actor:"founder" });
    return { nodes:nodes.length, lists:lists.length };
}
