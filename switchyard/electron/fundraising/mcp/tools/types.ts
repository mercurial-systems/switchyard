import type { z } from "zod";
import type { Actor } from "@shared/domain";

/** Registers one validated Switchyard tool. `actor` is "agent:<sessionId>"; sessionId comes from the host, never the model. */
export type DefineTool = <Shape extends z.ZodRawShape>(
    name: string,
    description: string,
    inputSchema: Shape,
    run: (args: z.infer<z.ZodObject<Shape>>, actor: Actor, sessionId: string | null) => Promise<unknown>,
) => void;

export const founderFacts = "Only record facts the founder stated or confirmed in this conversation; ask about unknowns instead of guessing. Leave fields you do not know out of the patch.";

const mcpContent = Symbol("mcp-content");
type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

/** Return this from a tool to send MCP content as-is (plain text, images) instead of JSON. */
export function asContent(...content: Content[]): { content: Content[] } {
    return { content, [mcpContent]: true } as { content: Content[] };
}

export function isContent(value: unknown): value is { content: Content[] } {
    return typeof value === "object" && value !== null && mcpContent in value;
}
