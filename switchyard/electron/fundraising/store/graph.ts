import { createHash, randomUUID } from "node:crypto";
import type { InStatement, Transaction } from "@libsql/client";
import {
    DEFAULT_STRENGTH,
    FACT_KEYS,
    FOUNDER_ID,
    buildGraph,
    dealSchema,
    graphEdgeSchema,
    graphNodeSchema,
    nameKey,
    targetListSchema,
    type ContactImport,
    type Deal,
    type EdgeKind,
    type Facts,
    type GraphData,
    type GraphEdge,
    type GraphNode,
    type InvestorGraph,
    type NodeKind,
    type Provenance,
    type TargetList,
} from "@investors";
import type { Actor } from "@shared/domain";
import type { GraphActivity, GraphChange, ImportResult } from "@shared/graph";
import { audit, type DomainStore } from "./domain";

export interface EntityInput {
    id?: string;
    kind: NodeKind;
    name: string;
    facts: Facts;
    source: Provenance;
    since?: number | null;
}

export interface EdgeInput {
    source: string;
    target: string;
    kind: EdgeKind;
    strength?: number;
    provenance: Provenance;
    since?: number | null;
}

export type DealInput = Omit<Deal, "id">;

/**
 * Switchyard refuses unsourced claims about the outside world from agents. A fact is acceptable from
 * an agent only if it carries a source URL (research), quotes what the founder said (founder), or
 * names the recorded facts it was derived from (inferred). Founder edits and imports are the
 * founder's own data.
 */
export function assertSourced(source: Provenance, actor: Actor, what: string): void {
    if (actor === "founder") return;
    if (source.kind === "agent_research" && source.sourceUrl && source.retrievedAt) return;
    if ((source.kind === "founder" || source.kind === "inferred") && source.evidence && source.evidence.trim().length >= 3) return;
    throw new Error(`Rejected ${what}: agent-added facts need a source URL and retrieval date (agent_research), or the founder's own words / the derivation as evidence (founder / inferred). Unknowns stay blank.`);
}

/** Investor graph domain: people, firms, funds, programs, relationships, deals, target lists. */
export class GraphDomain {
    constructor(private readonly store: DomainStore) {}

    async snapshot(): Promise<GraphData> {
        const [nodes, edges, deals, lists] = await Promise.all([
            this.store.query("select data from graph_nodes"),
            this.store.query("select data from graph_edges"),
            this.store.query("select data from graph_deals"),
            this.store.query("select data from graph_lists order by created_at"),
        ]);
        return {
            nodes: nodes.rows.map((row) => graphNodeSchema.parse(JSON.parse(String(row.data)))),
            edges: edges.rows.map((row) => graphEdgeSchema.parse(JSON.parse(String(row.data)))),
            deals: deals.rows.map((row) => dealSchema.parse(JSON.parse(String(row.data)))),
            lists: lists.rows.map((row) => targetListSchema.parse(JSON.parse(String(row.data)))),
        };
    }

    async graph(): Promise<InvestorGraph> {
        const profile = await this.store.getProfile();
        return buildGraph(await this.snapshot(), profile.name ? `You (${profile.name})` : "You");
    }

    async getNode(id: string): Promise<GraphNode | null> {
        const rows = await this.store.query("select data from graph_nodes where id = ?", [id]);
        return rows.rows[0] ? graphNodeSchema.parse(JSON.parse(String(rows.rows[0].data))) : null;
    }

    async dealsFor(id: string): Promise<Deal[]> {
        const rows = await this.store.query("select data from graph_deals where data like ?", [`%"${id}"%`]);
        return rows.rows.map((row) => dealSchema.parse(JSON.parse(String(row.data)))).filter((deal) => deal.investorIds.includes(id));
    }

    /**
     * Create or merge an entity by id, or by kind + normalised name. Facts merge key by key; an
     * agent never overwrites a fact the founder supplied. People are linked to firms whose name
     * matches their employer (an inferred, dashed edge).
     */
    async upsertEntities(inputs: EntityInput[], actor: Actor): Promise<{ nodes: GraphNode[]; created: string[] }> {
        for (const input of inputs) {
            assertSourced(input.source, actor, `"${input.name}"`);
            for (const [key, fact] of Object.entries(input.facts)) {
                if (!FACT_KEYS[input.kind].includes(key as keyof Facts)) throw new Error(`"${key}" is not a ${input.kind} field.`);
                assertSourced(fact.source, actor, `${input.name} ${key}`);
            }
        }
        const created: string[] = [];
        const change: GraphChange = { nodes: [], edges: [] };
        await this.store.transaction(async (tx) => {
            for (const input of inputs) {
                const existing = input.id ? await nodeById(tx, input.id) : await nodeByName(tx, input.kind, input.name);
                if (input.id && !existing) throw new Error(`No graph entity with id ${input.id}.`);
                if (existing && existing.kind !== input.kind) throw new Error(`${existing.name} is a ${existing.kind}, not a ${input.kind}.`);
                const now = Date.now();
                const node = graphNodeSchema.parse(existing
                    ? { ...existing, facts: mergeFacts(existing.facts, input.facts), since: minSince(existing.since, input.since ?? null), updatedAt: now }
                    : { id: newId(), kind: input.kind, name: input.name, source: input.source, facts: input.facts, since: input.since ?? null, createdAt: now, updatedAt: now });
                await putNode(tx, node);
                if (!existing) created.push(node.id);
                change.nodes!.push(node);
                change.edges!.push(...await linkEmployer(tx, node));
                await audit(tx, actor, existing ? "graph.update" : "graph.create", `${node.kind}:${node.id}`, { name: node.name, facts: input.facts, source: input.source });
            }
        });
        this.store.emit({ type: "graph", change, actor });
        return { nodes: change.nodes!, created };
    }

    async addEdges(inputs: EdgeInput[], actor: Actor): Promise<GraphEdge[]> {
        for (const input of inputs) assertSourced(input.provenance, actor, `${input.kind} edge`);
        const edges: GraphEdge[] = [];
        await this.store.transaction(async (tx) => {
            for (const input of inputs) {
                for (const end of [input.source, input.target]) {
                    if (end !== FOUNDER_ID && !(await nodeById(tx, end))) throw new Error(`No graph entity with id ${end}.`);
                }
                if (input.source === input.target) throw new Error("An edge needs two different ends.");
                const edge = await putEdge(tx, input);
                edges.push(edge);
                await audit(tx, actor, "graph.edge", `edge:${edge.id}`, edge);
            }
        });
        this.store.emit({ type: "graph", change: { edges }, actor });
        return edges;
    }

    /** Record deals and infer co-investment edges between the graph investors on the same deal. */
    async addDeals(inputs: DealInput[], actor: Actor): Promise<{ deals: Deal[]; edges: GraphEdge[] }> {
        for (const input of inputs) assertSourced(input.source, actor, `deal ${input.company}`);
        const deals: Deal[] = [];
        const edges: GraphEdge[] = [];
        await this.store.transaction(async (tx) => {
            for (const input of inputs) {
                for (const id of input.investorIds) if (!(await nodeById(tx, id))) throw new Error(`No graph entity with id ${id}.`);
                const deal = dealSchema.parse({ ...input, id: stableId("deal", nameKey(input.company), input.round ?? "", input.date ?? "") });
                const previous = await tx.execute({ sql: "select data from graph_deals where id = ?", args: [deal.id] });
                if (previous.rows[0]) deal.investorIds = [...new Set([...dealSchema.parse(JSON.parse(String(previous.rows[0].data))).investorIds, ...deal.investorIds])];
                await tx.execute({ sql: "insert into graph_deals (id, data) values (?, ?) on conflict(id) do update set data = excluded.data", args: [deal.id, JSON.stringify(deal)] });
                deals.push(deal);
                await audit(tx, actor, "graph.deal", `deal:${deal.id}`, deal);
                for (let i = 0; i < deal.investorIds.length; i++) {
                    for (let j = i + 1; j < deal.investorIds.length; j++) {
                        edges.push(await putEdge(tx, {
                            source: deal.investorIds[i]!,
                            target: deal.investorIds[j]!,
                            kind: "co_invested",
                            provenance: { kind: "inferred", sourceUrl: deal.source.sourceUrl, retrievedAt: deal.source.retrievedAt, evidence: `Both invested in ${deal.company}${deal.round ? ` (${deal.round})` : ""}`, confidence: 0.8 },
                        }));
                    }
                }
            }
        });
        this.store.emit({ type: "graph", change: { deals, edges }, actor });
        return { deals, edges };
    }

    /** Founder-initiated import of their own contacts: people plus "you know them" edges. */
    async importContacts(imported: ContactImport, fileName: string): Promise<ImportResult> {
        const existing = await this.snapshot();
        const byKey = new Map<string, GraphNode>();
        for (const node of existing.nodes) {
            if (node.kind !== "person") continue;
            for (const key of personKeys(node.name, node.facts.email?.value, node.facts.linkedinUrl?.value, node.facts.company?.value)) byKey.set(key, node);
        }
        const now = Date.now();
        const source: Provenance = { kind: "import", sourceUrl: null, retrievedAt: now, evidence: `From ${fileName || "a contacts export"}`, confidence: 1 };
        const nodes: GraphNode[] = [];
        const edges: GraphEdge[] = [];
        let created = 0;
        let updated = 0;
        await this.store.transaction(async (tx) => {
            const statements: InStatement[] = [];
            for (const contact of imported.contacts) {
                const facts: Facts = {};
                if (contact.title) facts.title = { value: contact.title, source };
                if (contact.company) facts.company = { value: contact.company, source };
                if (contact.email) facts.email = { value: contact.email, source };
                if (contact.linkedinUrl) facts.linkedinUrl = { value: contact.linkedinUrl, source };
                if (contact.location) facts.location = { value: contact.location, source };
                const match = personKeys(contact.name, contact.email, contact.linkedinUrl, contact.company).map((key) => byKey.get(key)).find(Boolean);
                const node = graphNodeSchema.parse(match
                    ? { ...match, facts: mergeFacts(match.facts, facts), since: minSince(match.since, contact.connectedOn), updatedAt: now }
                    : { id: newId(), kind: "person", name: contact.name, source, facts, since: contact.connectedOn, createdAt: now, updatedAt: now });
                if (match) updated++;
                else created++;
                for (const key of personKeys(node.name, contact.email, contact.linkedinUrl, contact.company)) byKey.set(key, node);
                nodes.push(node);
                statements.push(nodeStatement(node));
                const edge = graphEdgeSchema.parse({ id: stableId("knows", FOUNDER_ID, node.id), source: FOUNDER_ID, target: node.id, kind: "knows", strength: DEFAULT_STRENGTH.knows, provenance: source, since: contact.connectedOn, createdAt: now });
                edges.push(edge);
                statements.push(edgeStatement(edge));
            }
            for (let i = 0; i < statements.length; i += 500) await tx.batch(statements.slice(i, i + 500));
            for (const node of nodes) edges.push(...await linkEmployer(tx, node));
            await audit(tx, "founder", "graph.import", `import:${imported.format}`, { fileName, format: imported.format, created, updated, skipped: imported.skipped });
        });
        const linked = edges.filter((edge) => edge.kind === "works_at").length;
        this.store.emit({ type: "graph", change: { nodes, edges }, actor: "founder" });
        return { format: imported.format, created, updated, skipped: imported.skipped, linked };
    }

    async createList(name: string, description: string | null, actor: Actor): Promise<TargetList> {
        const list = targetListSchema.parse({ id: newId(), name, description, members: [], createdAt: Date.now() });
        await this.store.transaction(async (tx) => {
            await tx.execute({ sql: "insert into graph_lists (id, data, created_at) values (?, ?, ?)", args: [list.id, JSON.stringify(list), list.createdAt] });
            await audit(tx, actor, "lists.create", `list:${list.id}`, { name, description });
        });
        this.store.emit({ type: "graph", change: { lists: [list] }, actor });
        return list;
    }

    async addToList(listId: string, ids: string[], note: string | null, actor: Actor): Promise<TargetList> {
        const list = await this.store.transaction(async (tx) => {
            const row = (await tx.execute({ sql: "select data from graph_lists where id = ?", args: [listId] })).rows[0];
            if (!row) throw new Error(`No target list with id ${listId}.`);
            const current = targetListSchema.parse(JSON.parse(String(row.data)));
            for (const id of ids) if (!(await nodeById(tx, id))) throw new Error(`No graph entity with id ${id}.`);
            const present = new Set(current.members.map((member) => member.id));
            const next = targetListSchema.parse({ ...current, members: [...current.members, ...ids.filter((id) => !present.has(id)).map((id) => ({ id, note, addedAt: Date.now() }))] });
            await tx.execute({ sql: "update graph_lists set data = ? where id = ?", args: [JSON.stringify(next), listId] });
            await audit(tx, actor, "lists.add", `list:${listId}`, { ids, note });
            return next;
        });
        this.store.emit({ type: "graph", change: { lists: [list] }, actor });
        return list;
    }

    /** Transient: nothing is stored, the renderer pulses or animates. */
    signal(activity: GraphActivity): void {
        this.store.emit({ type: "graph", change: { activity }, actor: null });
    }
}

function mergeFacts(current: Facts, incoming: Facts): Facts {
    const next: Record<string, unknown> = { ...current };
    for (const [key, fact] of Object.entries(incoming)) {
        const previous = (current as Record<string, { source: Provenance } | undefined>)[key];
        if (previous?.source.kind === "founder" && fact.source.kind !== "founder") continue;
        next[key] = fact;
    }
    return next as Facts;
}

function minSince(a: number | null, b: number | null): number | null {
    if (a === null) return b;
    if (b === null) return a;
    return Math.min(a, b);
}

function personKeys(name: string, email?: string | null, linkedin?: string | null, company?: string | null): string[] {
    return [
        email ? `e:${email.toLowerCase()}` : null,
        linkedin ? `l:${linkedin.toLowerCase().replace(/\/+$/, "")}` : null,
        `n:${nameKey(name)}|${company ? nameKey(company) : ""}`,
    ].filter((key): key is string => key !== null);
}

function newId(): string {
    return randomUUID().replaceAll("-", "").slice(0, 20);
}

function stableId(...parts: string[]): string {
    return createHash("sha256").update(parts.join("\u0000")).digest("hex").slice(0, 24);
}

async function nodeById(tx: Transaction, id: string): Promise<GraphNode | null> {
    const row = (await tx.execute({ sql: "select data from graph_nodes where id = ?", args: [id] })).rows[0];
    return row ? graphNodeSchema.parse(JSON.parse(String(row.data))) : null;
}

async function nodeByName(tx: Transaction, kind: NodeKind, name: string): Promise<GraphNode | null> {
    const row = (await tx.execute({ sql: "select data from graph_nodes where kind = ? and name_key = ? limit 1", args: [kind, nameKey(name)] })).rows[0];
    return row ? graphNodeSchema.parse(JSON.parse(String(row.data))) : null;
}

export function nodeStatement(node: GraphNode): InStatement {
    const company = node.kind === "person" ? node.facts.company?.value : null;
    return {
        sql: "insert into graph_nodes (id, kind, name_key, company_key, data, updated_at) values (?, ?, ?, ?, ?, ?) on conflict(id) do update set name_key = excluded.name_key, company_key = excluded.company_key, data = excluded.data, updated_at = excluded.updated_at",
        args: [node.id, node.kind, nameKey(node.name), company ? nameKey(company) : null, JSON.stringify(node), node.updatedAt],
    };
}

async function putNode(tx: Transaction, node: GraphNode): Promise<void> {
    await tx.execute(nodeStatement(node));
}

function edgeStatement(edge: GraphEdge): InStatement {
    return { sql: "insert into graph_edges (id, source, target, kind, data) values (?, ?, ?, ?, ?) on conflict(id) do update set data = excluded.data", args: [edge.id, edge.source, edge.target, edge.kind, JSON.stringify(edge)] };
}

const RANK: Record<Provenance["kind"], number> = { founder: 3, import: 3, agent_research: 2, inferred: 1 };

/** One edge per pair and kind; weaker provenance never replaces stronger (inferred never overwrites founder data). */
async function putEdge(tx: Transaction, input: EdgeInput): Promise<GraphEdge> {
    const [a, b] = [input.source, input.target].sort();
    const id = stableId(input.kind, a!, b!);
    const row = (await tx.execute({ sql: "select data from graph_edges where id = ?", args: [id] })).rows[0];
    const previous = row ? graphEdgeSchema.parse(JSON.parse(String(row.data))) : null;
    if (previous && RANK[previous.provenance.kind] > RANK[input.provenance.kind]) return previous;
    const edge = graphEdgeSchema.parse({ id, source: input.source, target: input.target, kind: input.kind, strength: input.strength ?? previous?.strength ?? DEFAULT_STRENGTH[input.kind], provenance: input.provenance, since: input.since ?? previous?.since ?? null, createdAt: previous?.createdAt ?? Date.now() });
    await tx.execute(edgeStatement(edge));
    return edge;
}

/**
 * People whose employer matches a firm/fund by name get an inferred works_at edge — this is what
 * turns "/targets added Acme" into "you know two people at Acme".
 */
async function linkEmployer(tx: Transaction, node: GraphNode): Promise<GraphEdge[]> {
    const edges: GraphEdge[] = [];
    if (node.kind === "person") {
        const company = node.facts.company?.value;
        if (!company) return edges;
        const firms = await tx.execute({ sql: "select id, data from graph_nodes where kind in ('firm', 'fund') and name_key = ?", args: [nameKey(company)] });
        for (const firm of firms.rows) edges.push(await employerEdge(tx, node.id, String(firm.id), company));
    } else if (node.kind === "firm" || node.kind === "fund") {
        const people = await tx.execute({ sql: "select id, data from graph_nodes where kind = 'person' and company_key = ?", args: [nameKey(node.name)] });
        for (const person of people.rows) {
            const record = graphNodeSchema.parse(JSON.parse(String(person.data)));
            edges.push(await employerEdge(tx, record.id, node.id, record.facts.company?.value ?? node.name));
        }
    }
    return edges;
}

async function employerEdge(tx: Transaction, personId: string, firmId: string, company: string): Promise<GraphEdge> {
    return await putEdge(tx, { source: personId, target: firmId, kind: "works_at", provenance: { kind: "inferred", sourceUrl: null, retrievedAt: Date.now(), evidence: `Employer "${company}" in their contact record matches the firm name`, confidence: 0.75 } });
}
