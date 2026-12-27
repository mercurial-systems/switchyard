import { createClient } from "@libsql/client";
import { createHmac } from "node:crypto";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { transcriptMessageSchema, type TranscriptMessage } from "@shared/contracts";
import type { DomainStore } from "../store/domain";
import type { SessionRecord } from "../store/settings";
import { compactPage, replay, stripRunwayContext } from "./normalize";

const historyLimit = 200;

/** Store only the conversation the founder sees. Briefs, bearer tokens and tool inputs stay out. */
export class History {
    constructor(private store: DomainStore, private userData: string, private installationKey: string) {}

    async append(sessionId: string, message: TranscriptMessage): Promise<void> {
        await this.store.transaction(async tx => {
            await tx.execute({
                sql: "insert into chat_messages(session_id, id, created_at, data) values (?, ?, ?, ?)",
                args: [sessionId, message.id, message.createdAt, JSON.stringify(message)],
            });
        });
    }

    async timestamps(): Promise<Map<string, number>> {
        const result = await this.store.query("select session_id, max(created_at) as latest from chat_messages group by session_id");
        return new Map(result.rows.map(row => [String(row.session_id), Number(row.latest)]));
    }

    async read(record: SessionRecord): Promise<TranscriptMessage[]> {
        const rows = await this.store.query(
            "select data from chat_messages where session_id=? order by created_at desc, rowid desc limit ?",
            [record.id, historyLimit],
        );
        const messages = rows.rows.reverse().map(row => transcriptMessageSchema.parse(JSON.parse(String(row.data))));
        return this.withLegacy(record, messages);
    }

    // The renderer shows the most recent 200 messages. Build the model's view
    // separately from the encrypted originals in bounded, chronological pages.
    // Re-rank for the current question without writing summaries over history.
    async context(record: SessionRecord, prompt: string, signal: AbortSignal): Promise<string> {
        let previous: ReturnType<typeof compactPage> = [];
        let cursor: [number, number] | undefined;
        while (!signal.aborted) {
            const rows = await this.store.query(
                "select rowid, created_at, data from chat_messages where session_id=?" +
                (cursor ? " and (created_at, rowid) > (?, ?)" : "") +
                " order by created_at, rowid limit ?",
                [record.id, ...(cursor ?? []), historyLimit],
            );
            const messages = rows.rows.map(row => transcriptMessageSchema.parse(JSON.parse(String(row.data))));
            if (messages.length < historyLimit) {
                return replay(cursor ? messages : await this.withLegacy(record, messages), prompt, previous);
            }
            previous = compactPage(messages, prompt, previous);
            const last = rows.rows.at(-1)!;
            cursor = [Number(last.created_at), Number(last.rowid)];
        }
        return "";
    }

    private async withLegacy(record: SessionRecord, messages: TranscriptMessage[]): Promise<TranscriptMessage[]> {
        if (record.createdAt !== undefined || messages.length >= historyLimit) return messages;
        // Older records lack createdAt. Read their visible text in place, and keep all new turns here.
        const older = await this.legacy(record.id, historyLimit - messages.length).catch(() => [
            { id: "legacy-unavailable", role: "service", createdAt: 0,
              blocks: [{ type: "text", text: "The earlier transcript could not be opened. New messages will be saved in Raise." }] } satisfies TranscriptMessage,
        ]);
        return [...older, ...messages];
    }

    private async legacy(id: string, limit: number): Promise<TranscriptMessage[]> {
        const file = join(this.userData, "happy", "agent", "agent.sqlite");
        if (!(await stat(file)).isFile()) throw Error("Missing previous transcript database");
        const encryptionKey = createHmac("sha256", this.installationKey).update("runway/happy-agent-databases/v1").digest("hex");
        const client = createClient({ url: pathToFileURL(file).href, encryptionKey, concurrency: 1 });
        try {
            await client.execute("pragma query_only = on");
            const rows = await client.execute({
                sql: "select message_json from happy_agent_module_history where agent_id = ? and role in ('user', 'assistant', 'service') order by position desc limit ?",
                args: [id, limit],
            });
            const messages: TranscriptMessage[] = [];
            for (const row of rows.rows.reverse()) {
                const parsed = legacyMessage.safeParse(JSON.parse(String(row.message_json)));
                if (!parsed.success || parsed.data.hideFromUser) continue;
                const { recordId, role, at, blocks } = parsed.data;
                const text = stripRunwayContext(blocks.filter(block => block.type === "text").map(block => block.text).join("\n"));
                if (!text) continue;
                const event = role === "user" && /^<runway-event>([\s\S]*)<\/runway-event>$/.exec(text);
                messages.push({
                    id: recordId, role: event ? "service" : role === "assistant" ? "agent" : role, createdAt: at ?? 0,
                    blocks: [{ type: "text", text: event ? event[1]! : text }],
                });
            }
            return messages;
        } finally {
            client.close();
        }
    }
}

const legacyMessage = z.object({
    recordId: z.string(),
    at: z.number().optional(),
    hideFromUser: z.boolean().optional(),
    role: z.enum(["user", "assistant", "service"]),
    blocks: z.array(z.object({ type: z.string(), text: z.string().optional() })),
});
