import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import { createClient, type Client, type InStatement, type Transaction } from "@libsql/client";
import {
    approvalSchema,
    companyProfilePatchSchema,
    companyProfileSchema,
    emptyProfile,
    emptyRaise,
    metricInputSchema,
    metricSchema,
    raisePatchSchema,
    raiseSchema,
    type Actor,
    type Approval,
    type AuditEvent,
    type CompanyProfile,
    type DomainEvent,
    type DomainSnapshot,
    type Metric,
    type Raise,
} from "@shared/domain";

/**
 * Named, append-only migrations. Each domain adds its own entries (prefix the name with the
 * domain); order only matters within a domain. Never edit an applied one; add a new one.
 */
export const migrations: ReadonlyArray<readonly [name: string, sql: string]> = [
    ["core.documents", `create table if not exists documents (kind text primary key, data text not null, updated_at integer not null, updated_by text not null)`],
    ["core.metrics", `create table if not exists metrics (name text primary key, data text not null)`],
    ["core.approvals", `create table if not exists approvals (id text primary key, data text not null, status text not null, created_at integer not null)`],
    ["core.audit_events", `create table if not exists audit_events (id integer primary key autoincrement, at integer not null, actor text not null, action text not null, entity text not null, detail text not null)`],
    ["graph.nodes", `create table if not exists graph_nodes (id text primary key, kind text not null, name_key text not null, company_key text, data text not null, updated_at integer not null)`],
    ["graph.nodes_index", `create index if not exists graph_nodes_name on graph_nodes (kind, name_key)`],
    ["graph.nodes_company_index", `create index if not exists graph_nodes_company on graph_nodes (company_key)`],
    ["graph.edges", `create table if not exists graph_edges (id text primary key, source text not null, target text not null, kind text not null, data text not null)`],
    ["graph.deals", `create table if not exists graph_deals (id text primary key, data text not null)`],
    ["graph.lists", `create table if not exists graph_lists (id text primary key, data text not null, created_at integer not null)`],
    // Deck (main/deck/deck.ts): decks, immutable versions, a movable head per deck, critiques, shares, uploads.
    ["deck.decks", `create table if not exists deck_decks (id text primary key, created_at integer not null, deleted_at integer)`],
    ["deck.versions", `create table if not exists deck_versions (deck_id text not null, version integer not null, parent integer not null, data text not null, actor text not null, summary text not null, name text, created_at integer not null, primary key (deck_id, version))`],
    ["deck.heads", `create table if not exists deck_heads (deck_id text primary key, version integer not null)`],
    ["deck.critiques", `create table if not exists deck_critiques (id integer primary key autoincrement, deck_id text not null, version integer not null, data text not null, actor text not null, created_at integer not null)`],
    ["deck.shares", `create table if not exists deck_shares (id text primary key, data text not null, secret text, created_at integer not null)`],
    ["deck.share_identity", `create table if not exists deck_share_identity (id integer primary key check (id = 1), private_key text not null, created_at integer not null)`],
    ["deck.assets", `create table if not exists deck_assets (hash text primary key, mime text not null, data blob not null, created_at integer not null)`],
    // Pipeline + outreach (main/pipeline): one card per investor (id = graph node id), local outreach drafts.
    ["pipeline.cards", `create table if not exists pipeline_cards (id text primary key, data text not null, updated_at integer not null)`],
    ["outreach.drafts", `create table if not exists outreach_drafts (id text primary key, investor_id text not null, approval_id text, data text not null, updated_at integer not null)`],
    ["outreach.drafts_approval_index", `create index if not exists outreach_drafts_approval on outreach_drafts (approval_id)`],
    // Data room (main/dataroom/dataroom.ts): file metadata (bytes live encrypted in the vault) and the share ledger.
    ["dataroom.files", `create table if not exists dataroom_files (id text primary key, folder text not null, name_key text not null, data text not null, updated_at integer not null, deleted_at integer)`],
    ["dataroom.shares", `create table if not exists dataroom_shares (id text primary key, file_id text not null, data text not null, created_at integer not null)`],
    // Applications (main/applications/applications.ts): one row per program application.
    ["applications.applications", `create table if not exists applications (id text primary key, program_id text, approval_id text, data text not null, updated_at integer not null)`],
    // Transcript text belongs in the encrypted domain store, never the JSON preferences file.
    ["chat.messages", `create table if not exists chat_messages (session_id text not null, id text not null, created_at integer not null, data text not null, primary key(session_id, id))`],
    ["chat.history", `create index if not exists chat_history on chat_messages(session_id, created_at)`],
];

export interface ApprovalInput {
    kind: Approval["kind"];
    target: string;
    summary: string;
    payload: unknown;
    riskNotes?: string[];
    sessionId: string | null;
}

/**
 * Switchyard's fundraising data in one encrypted libSQL file. Every mutation and its audit event
 * commit in one transaction; listeners hear about it only after commit.
 */
export class DomainStore {
    // Host defaults fill gaps at read time only. A partial edit must never
    // freeze a copy of today's company guide in the founder's saved profile.
    profileDefaults?:()=>Promise<Partial<CompanyProfile>>;
    private readonly listeners = new Set<(event: DomainEvent) => void>();

    private constructor(private readonly db: Client) {}

    static async open(path: string, encryptionKey: string): Promise<DomainStore> {
        const db = createClient({ url: `file:${path}`, encryptionKey });
        const store = new DomainStore(db);
        await store.migrate();
        return store;
    }

    close(): void {
        this.db.close();
    }

    onChange(listener: (event: DomainEvent) => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    async snapshot(): Promise<DomainSnapshot> {
        return { profile: await this.getProfile(), raise: await this.getRaise(), metrics: await this.listMetrics(), approvals: await this.listApprovals() };
    }

    async savedProfile():Promise<CompanyProfile>{
        return companyProfileSchema.parse({...emptyProfile,...(await document(this.db,"profile") as object)});
    }

    async getProfile(executor: Client | Transaction = this.db): Promise<CompanyProfile> {
        const saved=companyProfileSchema.parse({ ...emptyProfile, ...(await document(executor, "profile") as object) });
        return executor===this.db ? this.withDefaults(saved) : saved;
    }

    private async withDefaults(saved:CompanyProfile):Promise<CompanyProfile>{
        if(!this.profileDefaults)return saved;
        const defaults=await this.profileDefaults().catch(()=>({} as Partial<CompanyProfile>));
        const profile={...saved};
        for(const key of ["name","oneLiner","sector","stage"] as const){
            if(!saved[key] && defaults[key])profile[key]=defaults[key];
        }
        return companyProfileSchema.parse(profile);
    }

    async updateProfile(patch: unknown, actor: Actor): Promise<CompanyProfile> {
        const changes = companyProfilePatchSchema.parse(patch);
        const profile = await this.write(async (tx) => {
            const next = companyProfileSchema.parse({ ...(await this.getProfile(tx)), ...changes });
            await this.putDocument(tx, "profile", next, actor);
            await audit(tx, actor, "profile.update", "profile", changes);
            return next;
        });
        const effective=await this.withDefaults(profile);
        this.emit({ type: "profile", profile:effective, actor });
        return effective;
    }

    async getRaise(executor: Client | Transaction = this.db): Promise<Raise> {
        return raiseSchema.parse({ ...emptyRaise, ...(await document(executor, "raise") as object) });
    }

    async updateRaise(patch: unknown, actor: Actor): Promise<Raise> {
        const changes = raisePatchSchema.parse(patch);
        const raise = await this.write(async (tx) => {
            const next = raiseSchema.parse({ ...(await this.getRaise(tx)), ...changes });
            await this.putDocument(tx, "raise", next, actor);
            await audit(tx, actor, "raise.update", "raise", changes);
            return next;
        });
        this.emit({ type: "raise", raise, actor });
        return raise;
    }

    async listMetrics(): Promise<Metric[]> {
        const rows = await this.db.execute("select data from metrics order by name");
        return rows.rows.map((row) => metricSchema.parse(JSON.parse(String(row.data))));
    }

    async upsertMetrics(inputs: unknown[], actor: Actor): Promise<Metric[]> {
        const parsed = inputs.map((input) => metricInputSchema.parse(input));
        await this.write(async (tx) => {
            for (const input of parsed) {
                const metric: Metric = { ...input, updatedAt: Date.now(), updatedBy: actor };
                await tx.execute({ sql: "insert into metrics (name, data) values (?, ?) on conflict(name) do update set data = excluded.data", args: [metric.name, JSON.stringify(metric)] });
            }
            await audit(tx, actor, "metrics.upsert", "metrics", parsed);
        });
        const metrics = await this.listMetrics();
        this.emit({ type: "metrics", metrics, actor });
        return metrics;
    }

    async deleteMetric(name: string, actor: Actor): Promise<Metric[]> {
        await this.write(async (tx) => {
            await tx.execute({ sql: "delete from metrics where name = ?", args: [name] });
            await audit(tx, actor, "metrics.delete", "metrics", { name });
        });
        const metrics = await this.listMetrics();
        this.emit({ type: "metrics", metrics, actor });
        return metrics;
    }

    async listApprovals(limit = 100): Promise<Approval[]> {
        const rows = await this.db.execute({ sql: "select data from approvals order by created_at desc limit ?", args: [limit] });
        return rows.rows.map((row) => approvalSchema.parse(JSON.parse(String(row.data))));
    }

    async getApproval(id: string): Promise<Approval | null> {
        const rows = await this.db.execute({ sql: "select data from approvals where id = ?", args: [id] });
        const row = rows.rows[0];
        return row ? approvalSchema.parse(JSON.parse(String(row.data))) : null;
    }

    // Only collect new requests from this tool invocation. Wait until its related share,
    // draft or application has been persisted before the regular decision handlers run.
    private readonly accessScope = new AsyncLocalStorage<{ sessionId:string; ids:string[] }>();
    async withFullAccess<T>(sessionId:string, enabled:()=>boolean, work:()=>Promise<T>):Promise<T>{
        const scope={sessionId,ids:[] as string[]};
        const result=await this.accessScope.run(scope,work);
        for(const id of scope.ids){
            if(!enabled())break;
            await this.decideApproval(id,"approve","Automatically approved under Full Access.","founder");
        }
        return result;
    }
    inFullAccessScope(id:string){return this.accessScope.getStore()?.ids.includes(id)??false;}

    async createApproval(input: ApprovalInput, actor: Actor): Promise<Approval> {
        const approval: Approval = approvalSchema.parse({
            id: randomUUID().replaceAll("-", ""),
            kind: input.kind,
            target: input.target,
            summary: input.summary,
            payload: input.payload,
            payloadHash: payloadHash(input.payload),
            riskNotes: input.riskNotes ?? [],
            sessionId: input.sessionId,
            status: "pending",
            note: null,
            createdAt: Date.now(),
            resolvedAt: null,
            resolvedBy: null,
        });
        await this.write(async (tx) => {
            await tx.execute({ sql: "insert into approvals (id, data, status, created_at) values (?, ?, ?, ?)", args: [approval.id, JSON.stringify(approval), approval.status, approval.createdAt] });
            await audit(tx, actor, "approval.request", `approval:${approval.id}`, { kind: approval.kind, target: approval.target, payload: approval.payload, payloadHash: approval.payloadHash });
        });
        const scope=this.accessScope.getStore();
        if(scope && approval.sessionId===scope.sessionId && actor==="agent:"+scope.sessionId)scope.ids.push(approval.id);
        this.emit({ type: "approval", approval });
        return approval;
    }

    /**
     * First write wins: only a pending request can be decided, so a second click, a racing window
     * or a stale agent can never flip an outcome. An edited payload is re-hashed and bound here.
     */
    async decideApproval(id: string, decision: "approve" | "reject", note: string | null, actor: Actor, editedPayload?: unknown): Promise<Approval> {
        const approval = await this.write(async (tx) => {
            const rows = await tx.execute({ sql: "select data from approvals where id = ? and status = 'pending'", args: [id] });
            const row = rows.rows[0];
            if (!row) throw new Error("This approval was already decided or does not exist.");
            const current = approvalSchema.parse(JSON.parse(String(row.data)));
            const edited = editedPayload !== undefined && payloadHash(editedPayload) !== current.payloadHash;
            const next: Approval = {
                ...current,
                ...(edited ? { payload: editedPayload, payloadHash: payloadHash(editedPayload) } : {}),
                status: decision === "approve" ? "approved" : "rejected",
                note,
                resolvedAt: Date.now(),
                resolvedBy: actor,
            };
            const updated = await tx.execute({ sql: "update approvals set data = ?, status = ? where id = ? and status = 'pending'", args: [JSON.stringify(next), next.status, id] });
            if (updated.rowsAffected !== 1) throw new Error("This approval was already decided.");
            await audit(tx, actor, `approval.${decision}`, `approval:${id}`, { note, edited, payload: next.payload, payloadHash: next.payloadHash });
            return next;
        });
        this.emit({ type: "approval", approval });
        return approval;
    }

    /** Records what happened after approval (or after a domain claimed it as executing); only for the same payload. */
    async finishApproval(id: string, payloadHashToRun: string, status: "succeeded" | "failed", detail: unknown): Promise<Approval> {
        const approval = await this.write(async (tx) => {
            const current = await this.getApprovalIn(tx, id);
            if ((current?.status !== "approved" && current?.status !== "executing") || current.payloadHash !== payloadHashToRun) throw new Error("Only an approved request for this exact payload can run.");
            const next: Approval = { ...current, status };
            await tx.execute({ sql: "update approvals set data = ?, status = ? where id = ?", args: [JSON.stringify(next), status, id] });
            await audit(tx, "founder", `approval.${status}`, `approval:${id}`, detail);
            return next;
        });
        this.emit({ type: "approval", approval });
        return approval;
    }

    async listAudit(limit = 200): Promise<AuditEvent[]> {
        const rows = await this.db.execute({ sql: "select * from audit_events order by id desc limit ?", args: [limit] });
        return rows.rows.map((row) => ({
            id: Number(row.id),
            at: Number(row.at),
            actor: String(row.actor) as Actor,
            action: String(row.action),
            entity: String(row.entity),
            detail: JSON.parse(String(row.detail)),
        }));
    }

    private async migrate(): Promise<void> {
        await this.db.execute("create table if not exists schema_migrations (name text primary key, applied_at integer not null)");
        const applied = new Set((await this.db.execute("select name from schema_migrations")).rows.map((row) => String(row.name)));
        for (const [name, sql] of migrations) {
            if (applied.has(name)) continue;
            await this.db.batch([sql, { sql: "insert into schema_migrations (name, applied_at) values (?, ?)", args: [name, Date.now()] }] as InStatement[], "write");
        }
    }

    /** Read access for domain modules (see store/README in docs/02-architecture.md "Domain actions"). */
    async query(sql: string, args: Array<string | number | null> = []) {
        return await this.db.execute({ sql, args });
    }

    private async putDocument(tx: Transaction, kind: string, data: unknown, actor: Actor): Promise<void> {
        await tx.execute({ sql: "insert into documents (kind, data, updated_at, updated_by) values (?, ?, ?, ?) on conflict(kind) do update set data = excluded.data, updated_at = excluded.updated_at, updated_by = excluded.updated_by", args: [kind, JSON.stringify(data), Date.now(), actor] });
    }

    private async getApprovalIn(tx: Transaction, id: string): Promise<Approval | null> {
        const rows = await tx.execute({ sql: "select data from approvals where id = ?", args: [id] });
        return rows.rows[0] ? approvalSchema.parse(JSON.parse(String(rows.rows[0].data))) : null;
    }

    /**
     * One write transaction for a domain action: do the mutation and `audit(tx, …)` inside, then
     * call `emit` after it resolves so listeners only hear about committed state.
     */
    async transaction<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
        return await this.write(work);
    }

    // ponytail: one write transaction at a time, queued here (libSQL answers a second concurrent
    // writer with SQLITE_BUSY instead of waiting); fine for one founder.
    private writes: Promise<unknown> = Promise.resolve();
    private async write<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
        const next = this.writes.then(() => this.writeNow(work));
        this.writes = next.catch(() => undefined);
        return await next;
    }

    private async writeNow<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
        const tx = await this.db.transaction("write");
        try {
            const result = await work(tx);
            await tx.commit();
            return result;
        } catch (error) {
            await tx.rollback().catch(() => undefined);
            throw error;
        } finally {
            tx.close();
        }
    }

    emit(event: DomainEvent): void {
        for (const listener of this.listeners) {
            try {
                listener(event);
            } catch (error) {
                console.error("Domain listener failed", error);
            }
        }
    }
}

export function payloadHash(payload: unknown): string {
    return createHash("sha256").update(canonicalJson(payload)).digest("hex");
}

function canonicalJson(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
    if (value && typeof value === "object") {
        return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`).join(",")}}`;
    }
    return JSON.stringify(value ?? null);
}

async function document(executor: Client | Transaction, kind: string): Promise<unknown> {
    const rows = await executor.execute({ sql: "select data from documents where kind = ?", args: [kind] });
    return rows.rows[0] ? JSON.parse(String(rows.rows[0].data)) : {};
}

export async function audit(tx: Transaction, actor: Actor, action: string, entity: string, detail: unknown): Promise<void> {
    await tx.execute({ sql: "insert into audit_events (at, actor, action, entity, detail) values (?, ?, ?, ?, ?)", args: [Date.now(), actor, action, entity, JSON.stringify(detail ?? null)] });
}
