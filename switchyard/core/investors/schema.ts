import { z } from "zod";

const text = (max: number) => z.string().trim().max(max);
const httpUrl = z.url({ protocol: /^https?$/ }).max(1000);
const money = z.number().nonnegative().max(1e13);
/** Calendar date as YYYY-MM-DD, YYYY-MM or YYYY (sources often give only the year). */
const isoDate = z.string().regex(/^\d{4}(-\d{2}(-\d{2})?)?$/);

/**
 * Where a fact came from. Structured, never prose: founder said it, an agent found it at a URL,
 * it came from one of the founder's own exports, or Runway derived it from other recorded facts.
 */
export const provenanceSchema = z.object({
    kind: z.enum(["founder", "agent_research", "import", "inferred"]),
    sourceUrl: httpUrl.nullable(),
    retrievedAt: z.number().int().nullable(),
    evidence: text(600).nullable(),
    confidence: z.number().min(0).max(1).nullable(),
});
export type Provenance = z.infer<typeof provenanceSchema>;

const fact = <T extends z.ZodType>(value: T) => z.object({ value, source: provenanceSchema });
export type Fact<T> = { value: T; source: Provenance };

export const nodeKindSchema = z.enum(["person", "firm", "fund", "program"]);
export type NodeKind = z.infer<typeof nodeKindSchema>;

export const stageSchema = z.enum(["pre-seed", "seed", "series-a", "series-b", "series-c", "growth"]);
export type Stage = z.infer<typeof stageSchema>;

/** Every attribute an entity can carry; which ones apply depends on the kind (see FACT_KEYS). */
export const factsSchema = z.object({
    // people
    title: fact(text(160)),
    company: fact(text(160)),
    email: fact(z.email().max(200)),
    linkedinUrl: fact(httpUrl),
    // firms, funds, programs
    website: fact(httpUrl),
    thesis: fact(text(2000)),
    stages: fact(z.array(stageSchema).max(6)),
    sectors: fact(z.array(text(60)).max(20)),
    geographies: fact(z.array(text(60)).max(20)),
    checkMinUsd: fact(money),
    checkMaxUsd: fact(money),
    leads: fact(z.boolean()),
    fundSizeUsd: fact(money),
    vintage: fact(z.number().int().min(1950).max(2100)),
    programType: fact(z.enum(["accelerator", "grant", "fellowship", "competition", "other"])),
    deadline: fact(isoDate),
    amountUsd: fact(money),
    // shared
    location: fact(text(160)),
    bio: fact(text(1000)),
}).partial();
export type Facts = z.infer<typeof factsSchema>;
export type FactKey = keyof Facts;

export const FACT_KEYS: Record<NodeKind, readonly FactKey[]> = {
    person: ["title", "company", "email", "linkedinUrl", "location", "bio"],
    firm: ["website", "thesis", "stages", "sectors", "geographies", "checkMinUsd", "checkMaxUsd", "leads", "location", "bio"],
    fund: ["website", "thesis", "stages", "sectors", "geographies", "checkMinUsd", "checkMaxUsd", "fundSizeUsd", "vintage", "location"],
    program: ["website", "programType", "deadline", "amountUsd", "stages", "sectors", "geographies", "location", "bio"],
};

export const graphNodeSchema = z.object({
    importRows: z.record(z.string(), z.record(z.string(), z.string())).optional(),
    id: z.string().min(1).max(64),
    kind: nodeKindSchema,
    name: text(200).min(1),
    /** Provenance of the entity itself (who says this person/firm exists and is called this). */
    source: provenanceSchema,
    facts: factsSchema,
    /** Earliest date the founder's world contains this node (e.g. LinkedIn "Connected On"); drives the timeline. */
    since: z.number().int().nullable(),
    createdAt: z.number().int(),
    updatedAt: z.number().int(),
});
export type GraphNode = z.infer<typeof graphNodeSchema>;

export const edgeKindSchema = z.enum(["knows", "worked_with", "co_invested", "portfolio_founder", "alumni", "introduced", "works_at", "fund_of"]);
export type EdgeKind = z.infer<typeof edgeKindSchema>;

export const graphEdgeSchema = z.object({
    id: z.string().min(1).max(64),
    source: z.string().min(1).max(64),
    target: z.string().min(1).max(64),
    kind: edgeKindSchema,
    /** How warm the relationship is, 0..1. */
    strength: z.number().min(0).max(1),
    provenance: provenanceSchema,
    since: z.number().int().nullable(),
    createdAt: z.number().int(),
});
export type GraphEdge = z.infer<typeof graphEdgeSchema>;

export const dealSchema = z.object({
    id: z.string().min(1).max(64),
    company: text(160).min(1),
    round: text(60).nullable(),
    amountUsd: money.nullable(),
    date: isoDate.nullable(),
    sectors: z.array(text(60)).max(10),
    investorIds: z.array(z.string().max(64)).max(20),
    /** Set only when a source says this portfolio company competes with the founder's company. */
    competes: z.boolean().nullable(),
    source: provenanceSchema,
});
export type Deal = z.infer<typeof dealSchema>;

export const targetListSchema = z.object({
    id: z.string().min(1).max(64),
    name: text(120).min(1),
    description: text(600).nullable(),
    members: z.array(z.object({ id: z.string().max(64), note: text(600).nullable(), addedAt: z.number().int() })).max(2000),
    createdAt: z.number().int(),
});
export type TargetList = z.infer<typeof targetListSchema>;

export interface GraphData {
    nodes: GraphNode[];
    edges: GraphEdge[];
    deals: Deal[];
    lists: TargetList[];
}

/** The founder's own node; implicit, never stored. */
export const FOUNDER_ID = "founder";

/** What scoring needs to know about the founder's company. Null = unknown. */
export interface CompanyContext {
    stage: string | null;
    sector: string | null;
    oneLiner: string | null;
    location: string | null;
    targetUsd: number | null;
}
