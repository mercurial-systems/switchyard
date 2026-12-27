import { z } from "zod";
import type { Deal, GraphData, GraphEdge, GraphNode, TargetList } from "@investors";

/** Live agent activity on the graph: research pulses and warm-path animations. */
export type GraphActivity =
    | { kind: "research"; ids: string[]; state: "start" | "done"; sessionId: string | null }
    | { kind: "paths"; targetId: string; paths: string[][]; sessionId: string | null };

/** A committed graph mutation (records are full, post-change) or a transient activity signal. */
export interface GraphChange {
    nodes?: GraphNode[];
    edges?: GraphEdge[];
    deals?: Deal[];
    lists?: TargetList[];
    activity?: GraphActivity;
}

export const importContactsRequestSchema = z.object({
    format: z.enum(["auto", "linkedin", "google", "outlook", "generic"]).default("auto"),
    fileName: z.string().trim().max(260),
    // ponytail: whole file over IPC; a 50k-row LinkedIn export is ~5 MB.
    text: z.string().max(25_000_000),
});
export type ImportContactsRequest = z.infer<typeof importContactsRequestSchema>;

export interface ImportResult {
    format: string;
    created: number;
    updated: number;
    skipped: number;
    linked: number;
}

export interface GraphBridge {
    snapshot(): Promise<GraphData>;
    importTargets(text: string): Promise<{nodes:number;lists:number}>;
    importContacts(request: ImportContactsRequest): Promise<ImportResult>;
}
