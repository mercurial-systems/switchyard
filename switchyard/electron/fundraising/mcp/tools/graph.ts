import { z } from "zod";
import {
    FACT_KEYS,
    FOUNDER_ID,
    distancesFromFounder,
    edgeKindSchema,
    findWarmPaths,
    geoMatches,
    keywords,
    normalizeStage,
    scoreFit,
    usdRange,
    type CompanyContext,
    type Facts,
    type GraphNode,
    type Provenance,
} from "@investors";
import type { DomainStore } from "../../store/domain";
import { GraphDomain, type DealInput } from "../../store/graph";
import type { DefineTool } from "./types";

const url = z.url({ protocol: /^https?$/ }).max(1000);
const day = z.string().regex(/^\d{4}(-\d{2}(-\d{2})?)?$/, "Use YYYY-MM-DD, YYYY-MM or YYYY.");
const sourceInput = z.object({
    url: url.describe("The page you read this on. Required: Switchyard rejects unsourced facts about real firms and people."),
    retrievedAt: day.optional().describe("When you read it (default: now)."),
    evidence: z.string().trim().max(600).optional().describe("Short quote or note from the page supporting the facts."),
});
type SourceInput = z.infer<typeof sourceInput>;

const factInput = z.object({
    title: z.string().trim().max(160),
    company: z.string().trim().max(160),
    linkedinUrl: url,
    website: url,
    thesis: z.string().trim().max(2000).describe("Their investment thesis in a sentence or two, close to their own words."),
    stages: z.array(z.string().max(30)).max(6).describe('e.g. ["pre-seed", "seed", "series-a"]'),
    sectors: z.array(z.string().trim().max(60)).max(20),
    geographies: z.array(z.string().trim().max(60)).max(20).describe('Regions/countries they invest in, e.g. ["Europe"], ["US"], ["global"]'),
    checkMinUsd: z.number().nonnegative(),
    checkMaxUsd: z.number().nonnegative(),
    leads: z.boolean().describe("Whether they lead rounds."),
    fundSizeUsd: z.number().nonnegative(),
    vintage: z.number().int(),
    programType: z.enum(["accelerator", "grant", "fellowship", "competition", "other"]),
    deadline: day.describe("Next application deadline."),
    amountUsd: z.number().nonnegative().describe("Program investment or grant amount."),
    location: z.string().trim().max(160),
    bio: z.string().trim().max(1000),
}).partial();
type FactInput = z.infer<typeof factInput>;

const dealInput = z.object({
    company: z.string().trim().min(1).max(160),
    round: z.string().trim().max(60).optional(),
    amountUsd: z.number().nonnegative().optional(),
    date: day.optional(),
    sectors: z.array(z.string().trim().max(60)).max(10).default([]),
    competes: z.boolean().optional().describe("true only if a source shows this company competes with the founder's company."),
    sourceUrl: url.optional().describe("Defaults to the call's source."),
});

const partnerInput = z.object({
    name: z.string().trim().min(1).max(200),
    title: z.string().trim().max(160).optional(),
    linkedinUrl: url.optional(),
    sourceUrl: url.optional().describe("Defaults to the call's source (e.g. the firm's team page)."),
});

const founderSaid = z.string().trim().min(3).max(600).describe("The founder's own words in this conversation that state this relationship.");

const SKILL_HINT = "Never invent firms, people or numbers. Record only what a page you actually read says, with its URL; leave unknowns out.";

export function registerGraphTools(tool: DefineTool, store: DomainStore): void {
    const graph = new GraphDomain(store);

    tool(
        "investors_search",
        "Search the founder's investor graph (firms, funds, people, programs) by name or keyword, with optional filters. Returns ids, fit score summaries and the best warm path for each. Use before adding investors to avoid duplicates.",
        {
            query: z.string().trim().max(200).optional(),
            kind: z.enum(["firm", "fund", "person", "program", "any"]).default("any"),
            stage: z.string().max(30).optional(),
            sector: z.string().max(60).optional(),
            geography: z.string().max(60).optional(),
            minFit: z.number().min(0).max(100).optional(),
            warmPathOnly: z.boolean().default(false),
            limit: z.number().int().min(1).max(50).default(15),
        },
        async (args) => {
            const [model, company, snapshot] = [await graph.graph(), await companyContext(store), await graph.snapshot()];
            const distance = distancesFromFounder(model, 4);
            const words = keywords(args.query);
            const stage = normalizeStage(args.stage ?? null);
            const results = snapshot.nodes
                .filter((node) => args.kind === "any" || node.kind === args.kind)
                .filter((node) => !words.size || [...words].every((word) => keywords(node.name, node.facts.thesis?.value, node.facts.company?.value, node.facts.title?.value, ...(node.facts.sectors?.value ?? [])).has(word)))
                .filter((node) => !stage || (node.facts.stages?.value ?? []).includes(stage))
                .filter((node) => !args.sector || [...keywords(args.sector)].some((word) => keywords(...(node.facts.sectors?.value ?? []), node.facts.thesis?.value).has(word)))
                .filter((node) => !args.geography || (node.facts.geographies?.value ?? []).some((region) => geoMatches(region, args.geography!)))
                .filter((node) => !args.warmPathOnly || (distance.get(node.id) ?? 99) <= 4)
                .map((node) => {
                    const fit = isInvestor(node) ? scoreFit(node, snapshot.deals.filter((deal) => deal.investorIds.includes(node.id)), company) : null;
                    return { node, fit };
                })
                .filter(({ fit }) => args.minFit === undefined || (fit?.score ?? -1) >= args.minFit)
                .sort((a, b) => (b.fit?.score ?? -1) - (a.fit?.score ?? -1))
                .slice(0, args.limit)
                .map(({ node, fit }) => ({
                    id: node.id,
                    kind: node.kind,
                    name: node.name,
                    summary: describe(node),
                    fit: fit ? { score: fit.score, summary: fit.summary } : null,
                    hops: distance.get(node.id) ?? null,
                    bestWarmPath: (distance.get(node.id) ?? 99) <= 4 ? findWarmPaths(model, node.id, { limit: 1 })[0]?.explanation ?? null : null,
                    unknown: FACT_KEYS[node.kind].filter((key) => !node.facts[key]),
                }));
            return { count: results.length, results };
        },
    );

    tool(
        "investors_upsert",
        `Add or update investors (firm or fund) and programs (accelerators, grants, fellowships with deadlines) in the founder's graph, with optional partners and deals. Each call appears live in the founder's Investor Graph — call it once per investor as you find them rather than batching at the end. Matches existing entries by name. Every call needs \`source\` (the page you read). ${SKILL_HINT}`,
        {
            investors: z.array(z.object({
                kind: z.enum(["firm", "fund", "program"]),
                name: z.string().trim().min(1).max(200),
                facts: factInput.default({}),
                factSources: z.record(z.string(), sourceInput).optional().describe("Per-fact sources when a fact came from a different page than `source`, keyed by fact name."),
                partners: z.array(partnerInput).max(20).default([]),
                deals: z.array(dealInput).max(30).default([]),
            })).min(1).max(10),
            source: sourceInput,
        },
        async ({ investors, source }, actor, sessionId) => {
            const out = [];
            for (const investor of investors) {
                const facts = toFacts(investor.kind, investor.facts, source, investor.factSources);
                const { nodes, created } = await graph.upsertEntities([{ kind: investor.kind, name: investor.name, facts, source: provenance(source) }], actor);
                const node = nodes[0]!;
                await recordPartnersAndDeals(graph, node, investor.partners, investor.deals, source, actor);
                out.push({ id: node.id, name: node.name, created: created.length > 0, fit: await fitOf(store, graph, node.id) });
            }
            graph.signal({ kind: "research", ids: out.map((item) => item.id), state: "done", sessionId });
            return { saved: out };
        },
    );

    tool(
        "investors_enrich",
        `Deepen research on one graph entity. Call it first with only { id }: the founder's graph starts pulsing that node, and you get its current dossier plus the facts that are still unknown. Research those on the web, then call again with the facts, partners and deals you found and the source URL — that records them and stops the pulse. ${SKILL_HINT}`,
        {
            id: z.string().min(1).max(64),
            facts: factInput.optional(),
            factSources: z.record(z.string(), sourceInput).optional(),
            partners: z.array(partnerInput).max(20).default([]),
            deals: z.array(dealInput).max(30).default([]),
            source: sourceInput.optional(),
        },
        async ({ id, facts, factSources, partners, deals, source }, actor, sessionId) => {
            const node = await graph.getNode(id);
            if (!node) throw new Error(`No graph entity with id ${id}. Use investors_search to find ids.`);
            const recording = (facts && Object.keys(facts).length > 0) || partners.length > 0 || deals.length > 0;
            if (!recording) {
                graph.signal({ kind: "research", ids: [id], state: "start", sessionId });
                return { researching: true, dossier: node, deals: await graph.dealsFor(id), unknown: FACT_KEYS[node.kind].filter((key) => !node.facts[key]), next: "Research the unknown facts (and partners/recent deals for investors), then call investors_enrich again with them and the source URL." };
            }
            try {
                if (!source) throw new Error("Rejected: recording facts needs `source` with the URL you read them on.");
                if (facts && Object.keys(facts).length) await graph.upsertEntities([{ id, kind: node.kind, name: node.name, facts: toFacts(node.kind, facts, source, factSources), source: provenance(source) }], actor);
                await recordPartnersAndDeals(graph, node, partners, deals, source, actor);
            } finally {
                graph.signal({ kind: "research", ids: [id], state: "done", sessionId });
            }
            return { updated: await graph.getNode(id), fit: await fitOf(store, graph, id) };
        },
    );

    tool(
        "graph_add_person",
        "Add a real person (investor, operator, connector) to the graph. Needs either `source` (a page about them) or `founderSaid` (the founder told you about them in this conversation). Set `knownByFounder` only when the founder said they know this person.",
        {
            name: z.string().trim().min(1).max(200),
            facts: factInput.pick({ title: true, company: true, linkedinUrl: true, location: true, bio: true }).default({}),
            firmId: z.string().max(64).optional().describe("Graph id of the firm/fund they work at."),
            knownByFounder: z.object({ strength: z.number().min(0).max(1).optional(), founderSaid }).optional(),
            source: sourceInput.optional(),
            founderSaid: founderSaid.optional(),
        },
        async ({ name, facts, firmId, knownByFounder, source, founderSaid: said }, actor) => {
            if (!source && !said) throw new Error("Rejected: a person needs `source` (URL) or `founderSaid` (the founder's words). Switchyard does not record unsourced claims about real people.");
            const origin: Provenance = source ? provenance(source) : { kind: "founder", sourceUrl: null, retrievedAt: Date.now(), evidence: said!, confidence: null };
            const built = source ? toFacts("person", facts, source) : Object.fromEntries(Object.entries(facts).map(([key, value]) => [key, { value, source: origin }])) as Facts;
            const { nodes } = await graph.upsertEntities([{ kind: "person", name, facts: built, source: origin }], actor);
            const person = nodes[0]!;
            if (firmId) await graph.addEdges([{ source: person.id, target: firmId, kind: "works_at", provenance: origin }], actor);
            if (knownByFounder) await graph.addEdges([{ source: FOUNDER_ID, target: person.id, kind: "knows", strength: knownByFounder.strength, provenance: { kind: "founder", sourceUrl: null, retrievedAt: Date.now(), evidence: knownByFounder.founderSaid, confidence: null } }], actor);
            return { id: person.id, name: person.name };
        },
    );

    tool(
        "graph_add_edge",
        `Record a relationship between two graph entities (use id "${FOUNDER_ID}" for the founder). Kinds: knows, worked_with, co_invested, portfolio_founder, alumni, introduced, works_at, fund_of. Needs exactly one of: \`source\` (URL showing it), \`founderSaid\` (founder's words), or \`inferredFrom\` (which recorded facts imply it — shown dashed, lower confidence).`,
        {
            sourceId: z.string().min(1).max(64),
            targetId: z.string().min(1).max(64),
            kind: edgeKindSchema,
            strength: z.number().min(0).max(1).optional().describe("Warmth 0..1 (0.9 close colleague, 0.5 acquaintance, 0.2 met once)."),
            source: sourceInput.optional(),
            founderSaid: founderSaid.optional(),
            inferredFrom: z.string().trim().min(3).max(600).optional(),
            confidence: z.number().min(0).max(1).optional(),
        },
        async (args, actor) => {
            const given = [args.source, args.founderSaid, args.inferredFrom].filter(Boolean).length;
            if (given !== 1) throw new Error("Rejected: give exactly one of source, founderSaid or inferredFrom.");
            const origin: Provenance = args.source
                ? { ...provenance(args.source), confidence: args.confidence ?? null }
                : args.founderSaid
                  ? { kind: "founder", sourceUrl: null, retrievedAt: Date.now(), evidence: args.founderSaid, confidence: args.confidence ?? null }
                  : { kind: "inferred", sourceUrl: null, retrievedAt: Date.now(), evidence: args.inferredFrom!, confidence: Math.min(args.confidence ?? 0.5, 0.7) };
            const [edge] = await graph.addEdges([{ source: args.sourceId, target: args.targetId, kind: args.kind, strength: args.strength, provenance: origin }], actor);
            return edge;
        },
    );

    tool(
        "graph_find_paths",
        "Find and rank warm intro paths from the founder to an investor (firm, fund or person), strongest first, with the evidence for every hop. The founder's graph animates the paths as you call this.",
        { targetId: z.string().min(1).max(64), limit: z.number().int().min(1).max(10).default(5), maxHops: z.number().int().min(1).max(5).default(4) },
        async ({ targetId, limit, maxHops }, _actor, sessionId) => {
            const model = await graph.graph();
            if (!model.hasNode(targetId)) throw new Error(`No graph entity with id ${targetId}.`);
            const paths = findWarmPaths(model, targetId, { limit, maxHops });
            graph.signal({ kind: "paths", targetId, paths: paths.map((path) => path.nodes), sessionId });
            return {
                target: model.getNodeAttribute(targetId, "label"),
                paths: paths.map((path, rank) => ({ rank: rank + 1, strength: Math.round(path.strength * 100) / 100, connector: path.connectorId ? { id: path.connectorId, name: model.getNodeAttribute(path.connectorId, "label") } : null, explanation: path.explanation, hops: path.steps.map((step) => ({ from: step.fromLabel, to: step.toLabel, kind: step.edge.kind, strength: step.edge.strength, provenance: step.edge.provenance.kind, evidence: step.edge.provenance.evidence, sourceUrl: step.edge.provenance.sourceUrl })) })),
                note: paths.length ? undefined : "No warm path within reach. Suggest who the founder could ask, or a sourced cold approach.",
            };
        },
    );

    tool(
        "graph_score_fit",
        "Explainable fit scores (0–100) for investors against the founder's company: stage, check size vs round, sector/thesis, recent deals, geography, portfolio conflicts. Unknown criteria are excluded and lower coverage. Omit ids to rank every firm and fund.",
        { ids: z.array(z.string().max(64)).max(50).optional(), limit: z.number().int().min(1).max(50).default(20) },
        async ({ ids, limit }) => {
            const [snapshot, company] = [await graph.snapshot(), await companyContext(store)];
            const investors = snapshot.nodes.filter((node) => isInvestor(node) && (!ids || ids.includes(node.id)));
            return {
                company,
                scores: investors
                    .map((node) => ({ id: node.id, name: node.name, ...scoreFit(node, snapshot.deals.filter((deal) => deal.investorIds.includes(node.id)), company) }))
                    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1))
                    .slice(0, limit)
                    .map(({ components, ...rest }) => ({ ...rest, components: components.map(({ key, score, explanation }) => ({ key, score, explanation })) })),
            };
        },
    );

    tool(
        "lists_create",
        "Create a target list (e.g. 'Seed leads — fintech'), or return the existing list with that name.",
        { name: z.string().trim().min(1).max(120), description: z.string().trim().max(600).optional() },
        async ({ name, description }, actor) => {
            const existing = (await graph.snapshot()).lists.find((list) => list.name.toLowerCase() === name.toLowerCase());
            return existing ?? await graph.createList(name, description ?? null, actor);
        },
    );

    tool(
        "lists_add",
        "Add graph entities to a target list, with an optional note on why.",
        { listId: z.string().min(1).max(64), ids: z.array(z.string().max(64)).min(1).max(100), note: z.string().trim().max(600).optional() },
        async ({ listId, ids, note }, actor) => await graph.addToList(listId, ids, note ?? null, actor),
    );
}

async function recordPartnersAndDeals(graph: GraphDomain, investor: GraphNode, partners: z.infer<typeof partnerInput>[], deals: z.infer<typeof dealInput>[], source: SourceInput, actor: Parameters<GraphDomain["addEdges"]>[1]): Promise<void> {
    for (const partner of partners) {
        const from = partner.sourceUrl ? { ...source, url: partner.sourceUrl } : source;
        const facts: FactInput = { company: investor.name, ...(partner.title ? { title: partner.title } : {}), ...(partner.linkedinUrl ? { linkedinUrl: partner.linkedinUrl } : {}) };
        const { nodes } = await graph.upsertEntities([{ kind: "person", name: partner.name, facts: toFacts("person", facts, from), source: provenance(from) }], actor);
        await graph.addEdges([{ source: nodes[0]!.id, target: investor.id, kind: "works_at", provenance: provenance(from) }], actor);
    }
    if (deals.length) {
        await graph.addDeals(deals.map((deal): DealInput => ({
            company: deal.company,
            round: deal.round ?? null,
            amountUsd: deal.amountUsd ?? null,
            date: deal.date ?? null,
            sectors: deal.sectors,
            investorIds: [investor.id],
            competes: deal.competes ?? null,
            source: provenance(deal.sourceUrl ? { ...source, url: deal.sourceUrl } : source),
        })), actor);
    }
}

function provenance(source: SourceInput): Provenance {
    const retrievedAt = source.retrievedAt ? Date.parse(source.retrievedAt) : Date.now();
    return { kind: "agent_research", sourceUrl: source.url, retrievedAt: Number.isFinite(retrievedAt) ? retrievedAt : Date.now(), evidence: source.evidence ?? null, confidence: null };
}

/** Flat agent input → typed facts, each carrying its own source. Free-text stages are normalised. */
function toFacts(kind: GraphNode["kind"], input: FactInput, source: SourceInput, perFact: Record<string, SourceInput> = {}): Facts {
    const facts: Record<string, unknown> = {};
    for (const [key, raw] of Object.entries(input)) {
        if (raw === undefined) continue;
        if (!FACT_KEYS[kind].includes(key as keyof Facts)) throw new Error(`"${key}" is not a ${kind} field. ${kind} fields: ${FACT_KEYS[kind].join(", ")}.`);
        let value: unknown = raw;
        if (key === "stages") {
            const stages = (raw as string[]).map((stage) => normalizeStage(stage));
            if (stages.some((stage) => stage === null)) throw new Error('Stages must be like "pre-seed", "seed", "series-a", "series-b", "series-c", "growth".');
            value = [...new Set(stages)];
        }
        facts[key] = { value, source: provenance(perFact[key] ?? source) };
    }
    return facts as Facts;
}

async function companyContext(store: DomainStore): Promise<CompanyContext> {
    const [profile, raise] = [await store.getProfile(), await store.getRaise()];
    return { stage: profile.stage ?? raise.round, sector: profile.sector, oneLiner: profile.oneLiner, location: profile.location, targetUsd: raise.targetUsd };
}

async function fitOf(store: DomainStore, graph: GraphDomain, id: string) {
    const node = await graph.getNode(id);
    if (!node || !isInvestor(node)) return null;
    const fit = scoreFit(node, await graph.dealsFor(id), await companyContext(store));
    return { score: fit.score, summary: fit.summary };
}

function isInvestor(node: GraphNode): boolean {
    return node.kind === "firm" || node.kind === "fund";
}

function describe(node: GraphNode): string {
    const f = node.facts;
    if (node.kind === "person") return [f.title?.value, f.company?.value].filter(Boolean).join(" at ") || "person";
    if (node.kind === "program") return [f.programType?.value, f.deadline ? `deadline ${f.deadline.value}` : null, f.amountUsd ? usdRange(f.amountUsd.value, f.amountUsd.value) : null].filter(Boolean).join(", ") || "program";
    return [f.stages?.value.join("/"), f.checkMinUsd || f.checkMaxUsd ? usdRange(f.checkMinUsd?.value ?? null, f.checkMaxUsd?.value ?? null) : null, f.sectors?.value.slice(0, 4).join(", ")].filter(Boolean).join(" · ") || node.kind;
}
