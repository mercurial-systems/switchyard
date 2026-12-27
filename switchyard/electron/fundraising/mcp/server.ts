import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import type { DomainStore } from "../store/domain";
import { registerApprovalTools } from "./tools/approvals";
import { registerBrowserTools } from "./tools/browser";
import { registerCompanyTools } from "./tools/company";
import { isContent, type DefineTool } from "./tools/types";
import { registerGraphTools } from "./tools/graph";
import { registerDeckTools } from "./tools/deck";
import { registerPipelineTools } from "./tools/pipeline";
import { registerOutreachTools } from "./tools/outreach";
import { registerDataroomTools } from "./tools/dataroom";
import { registerApplicationTools } from "./tools/applications";

export interface RunwayMcpEndpoint {
    url: string;
    token: string;
    close(): Promise<void>;
}

const MAX_BODY_BYTES = 1_000_000;

/** The host binds one endpoint to one turn. Never trust caller-supplied session metadata. */
export interface ToolSession {
    sessionId: string;
    signal?: AbortSignal;
    fullAccess?(): boolean;
    activity?(tool: string): void;
}

export async function startRunwayMcp(store: DomainStore, session?: ToolSession): Promise<RunwayMcpEndpoint> {
    if (session && !/^[a-z0-9]{1,64}$/.test(session.sessionId)) throw Error("Invalid tool session.");
    const token = randomBytes(32).toString("hex");
    const path = `/${randomUUID()}/mcp`;
    const expected = Buffer.from(`Bearer ${token}`);
    const server: Server = createServer((request, response) => {
        void handle(request, response).catch((error: unknown) => {
            console.error("Switchyard MCP request failed", error);
            if (!response.headersSent) response.writeHead(500).end();
        });
    });

    async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
        const auth = Buffer.from(request.headers.authorization ?? "");
        if (session?.signal?.aborted || request.url !== path || auth.length !== expected.length || !timingSafeEqual(auth, expected)) {
            response.writeHead(404).end();
            return;
        }
        if (request.method !== "POST") {
            // Stateless: no standalone SSE stream or session to delete.
            response.writeHead(405, { Allow: "POST" }).end();
            return;
        }
        const body = await readJson(request);
        const mcp = createRunwayMcpServer(store, session);
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
        response.on("close", () => {
            void transport.close();
            void mcp.close();
        });
        await mcp.connect(transport);
        await transport.handleRequest(request, response, body);
    }

    await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });
    const { port } = server.address() as AddressInfo;
    return {
        url: `http://127.0.0.1:${port}${path}`,
        token,
        close: () => new Promise((resolve) => {
            server.close(() => resolve());
            server.closeAllConnections();
        }),
    };
}

export function createRunwayMcpServer(store: DomainStore, session?: ToolSession): McpServer {
    const mcp = new McpServer({ name: "runway", version: "0.1.0" });
    const tool: DefineTool = (name, description, inputSchema, run) => {
        const callback = async (args: unknown) => {
            const sessionId = session?.sessionId ?? null;
            try {
                session?.signal?.throwIfAborted();
                session?.activity?.(name);
                const execute = () => run(z.object(inputSchema).parse(args), sessionId ? `agent:${sessionId}` : "agent:unknown", sessionId);
                const enabled = () => !session?.signal?.aborted && session?.fullAccess?.() === true;
                const result = sessionId && enabled()
                    ? await store.withFullAccess(sessionId, enabled, execute)
                    : await execute();
                if (isContent(result)) return { content: result.content };
                return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
            } catch (error) {
                return { isError: true, content: [{ type: "text" as const, text: error instanceof Error ? error.message : String(error) }] };
            }
        };
        mcp.registerTool(name, { description, inputSchema }, callback as never);
    };

    // One module per domain; add yours here.
    registerCompanyTools(tool, store);
    registerApprovalTools(tool, store);
    registerBrowserTools(tool);
    registerGraphTools(tool, store);
    registerDeckTools(tool, store);
    registerPipelineTools(tool, store);
    registerOutreachTools(tool, store);
    registerDataroomTools(tool, store);
    registerApplicationTools(tool, store);
    return mcp;
}

async function readJson(request: IncomingMessage): Promise<unknown> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request) {
        size += (chunk as Buffer).length;
        if (size > MAX_BODY_BYTES) throw new Error("Request body too large.");
        chunks.push(chunk as Buffer);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "null");
}
