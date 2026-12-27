import { approvalSchema, type Actor, type Approval } from "@shared/domain";
import type { BrowserLogEntry, BrowserState, BrowserTab } from "@shared/browser";
import { audit, payloadHash, type DomainStore } from "../store/domain";
import type { FormFieldSpec } from "@shared/applications";
import type { UploadRecord } from "../dataroom/dataroom";
import { classifyClick, injectionExcerpts, sensitiveField, sensitivePage, untrusted, type ElementInfo, type HandoffKind, type PageScan } from "./classify";

/** One accessibility node as CDP reports it, flattened. */
export interface AxNode {
    nodeId: string;
    parentId?: string;
    childIds: string[];
    ignored: boolean;
    role: string;
    name: string;
    value: string | null;
    backendId: number | null;
    props: Record<string, unknown>;
}

export interface FormField {
    label: string;
    name: string;
    type: string;
    value: string | boolean | string[];
}

export interface FormState {
    action: string | null;
    method: string;
    fields: FormField[];
}

/** The CDP-backed page operations one tab offers. Electron implements it; tests fake it. */
export interface TabDriver {
    readonly id: string;
    url(): string;
    title(): string;
    loading(): boolean;
    navigate(url: string): Promise<void>;
    axNodes(): Promise<AxNode[]>;
    /** Throws when the node no longer exists. */
    describe(backendId: number): Promise<ElementInfo>;
    formState(backendId: number): Promise<FormState>;
    setFieldValues(backendId: number, fields: FormField[]): Promise<void>;
    /** Every question of the page's forms (all steps, hidden ones included), for application capture. */
    formSchema(): Promise<FormFieldSpec[]>;
    /** Writes values into the page's main form by field name (every step); returns the names it set. Never files or secrets. */
    fillForm(values: Array<{ key: string; value: string | boolean | string[] }>): Promise<string[]>;
    /** Puts files into a file input from memory (no file on disk); returns the input's file names. */
    setFiles(backendId: number, files: Array<{ name: string; mime: string; data: string }>): Promise<string[]>;
    highlight(backendId: number | null): Promise<void>;
    click(backendId: number): Promise<void>;
    type(backendId: number, text: string): Promise<void>;
    select(backendId: number, option: string): Promise<string>;
    scroll(backendId: number | null, deltaY: number): Promise<void>;
    scan(): Promise<PageScan>;
    text(): Promise<string>;
    hasText(text: string): Promise<boolean>;
    screenshot(): Promise<Buffer>;
    close(): void;
}

export interface BrowserAgentDeps {
    store: DomainStore;
    openTab(url: string): Promise<TabDriver>;
    /** Deliver a `<runway-event>` to an agent session. */
    notify(sessionId: string, text: string): Promise<void>;
    onState(state: BrowserState): void;
    /** Allow non-GET top-level requests from this tab while an approved submit runs. */
    allowSubmission?(tabId: string, allowed: boolean): void;
}

interface TabRecord {
    driver: TabDriver;
    sessionId: string | null;
    generation: number;
    /** Generation the founder vouched for at handback; page-level handoff is skipped for it. */
    cleared: number;
    refs: Map<number, string>;
    /** Data room files attached to file inputs in the current document, by input backend id. */
    uploads: Map<number, UploadRecord>;
}

interface RefEntry {
    tabId: string;
    generation: number;
    backendId: number;
    role: string;
    name: string;
}

interface PendingSubmit {
    tabId: string;
    generation: number;
    backendId: number;
}

export class BrowserError extends Error {}

const INTERACTIVE = new Set(["button", "link", "textbox", "searchbox", "combobox", "checkbox", "radio", "switch", "slider", "spinbutton", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "listbox", "treeitem"]);
const DESCRIBE = new Set(["button", "textbox", "searchbox", "combobox", "checkbox", "radio", "switch", "spinbutton", "link"]);
const MAX_LINES = 500;
const HANDBACK_HINT = "Wait for the founder; a Switchyard event will tell you when they hand the browser back. Do not retry or work around this.";

/**
 * The agent-owned browser: tabs, refs tied to a navigation generation, founder takeover, and the
 * submit gate. All agent actions run one at a time; takeover bumps the generation so an action in
 * flight stops at its next checkpoint and every old ref goes stale.
 */
export class BrowserAgent {
    private readonly tabs = new Map<string, TabRecord>();
    private readonly refs = new Map<string, RefEntry>();
    private readonly pendingSubmits = new Map<string, PendingSubmit>();
    private readonly executing = new Set<string>();
    private state: BrowserState = { tabs: [], activeTabId: null, control: "agent", handoff: null, action: null, log: [], notices: [] };
    private generationCounter = 0;
    private queue: Promise<unknown> = Promise.resolve();
    private logId = 0;
    private noticeId = 0;

    constructor(private readonly deps: BrowserAgentDeps) {}

    snapshotState(): BrowserState {
        return this.state;
    }

    // ── Agent tools ────────────────────────────────────────────────────────────

    async openTab(sessionId: string | null, url: string): Promise<{ tabId: string; url: string; title: string; note?: string }> {
        return await this.run(sessionId, `Open ${url}`, async () => {
            const target = safeUrl(url);
            const driver = await this.deps.openTab(target);
            this.tabs.set(driver.id, { driver, sessionId, generation: ++this.generationCounter, cleared: -1, refs: new Map(), uploads: new Map() });
            this.update({ activeTabId: driver.id });
            const handoff = await this.checkPage(driver.id);
            return { tabId: driver.id, url: driver.url(), title: driver.title(), ...(handoff ? { note: handoff } : {}) };
        });
    }

    async navigate(sessionId: string | null, url: string, tabId?: string): Promise<{ url: string; title: string; note?: string }> {
        if (!tabId && !this.state.activeTabId) return await this.openTab(sessionId, url);
        return await this.run(sessionId, `Go to ${url}`, async () => {
            const record = this.tab(tabId);
            if (sessionId) record.sessionId = sessionId;
            await record.driver.navigate(safeUrl(url));
            this.bump(record);
            const handoff = await this.checkPage(record.driver.id);
            return { url: record.driver.url(), title: record.driver.title(), ...(handoff ? { note: handoff } : {}) };
        });
    }

    async snapshot(sessionId: string | null, tabId?: string): Promise<string> {
        return await this.run(sessionId, "Read the page", async () => {
            const record = this.tab(tabId);
            const handoff = await this.checkPage(record.driver.id);
            const generation = record.generation;
            const nodes = await record.driver.axNodes();
            const infos = new Map<number, ElementInfo>();
            await Promise.all(nodes.filter((node) => node.backendId !== null && !node.ignored && DESCRIBE.has(node.role)).map(async (node) => {
                const info = await record.driver.describe(node.backendId!).catch(() => null);
                if (info) infos.set(node.backendId!, info);
            }));
            if (record.generation !== generation) throw new BrowserError("The page changed while reading it. Call browser_snapshot again.");
            const lines = this.formatTree(record, nodes, infos);
            const header = `Page: ${record.driver.title() || "(untitled)"} — ${record.driver.url()}\nTab ${record.driver.id} · generation ${generation}. Refs like g${generation}e1 are valid only until the page navigates or the founder takes over.`;
            const body = lines.join("\n");
            const excerpts = this.notice(record, `${record.driver.title()}\n${body}`);
            return `${handoff ? `HANDOFF: ${handoff}\n\n` : ""}${header}\n\n${untrusted(body, excerpts)}`;
        });
    }

    async click(sessionId: string | null, ref: string): Promise<unknown> {
        return await this.run(sessionId, `Click ${ref}`, async () => {
            const { record, entry, generation } = this.resolve(ref);
            const handoff = await this.checkPage(record.driver.id);
            if (handoff) return { status: "handoff", message: handoff };
            const described = await this.describe(record, entry);
            const info = { ...described, name: entry.name || described.name };
            const verdict = classifyClick(info);
            this.label(`Click “${entry.name || entry.role}”`);
            if (verdict.verdict === "handoff") return { status: "handoff", message: await this.handoff(record, verdict.kind, verdict.reason) };
            if (verdict.verdict === "submit") return await this.createSubmit(record, entry, info, verdict.reason, sessionId);
            await record.driver.highlight(entry.backendId);
            this.checkpoint(record, generation);
            await record.driver.click(entry.backendId);
            await settle();
            const navigated = record.generation !== generation;
            const note = navigated ? await this.checkPage(record.driver.id) : null;
            return { status: "done", url: record.driver.url(), navigated, ...(navigated ? { hint: "The page changed; take a fresh browser_snapshot." } : {}), ...(note ? { note } : {}) };
        });
    }

    async type(sessionId: string | null, ref: string, text: string): Promise<unknown> {
        return await this.run(sessionId, `Type into ${ref}`, async () => {
            const { record, entry, generation } = this.resolve(ref);
            const handoff = await this.checkPage(record.driver.id);
            if (handoff) return { status: "handoff", message: handoff };
            const info = await this.describe(record, entry);
            const kind = sensitiveField(info);
            if (kind) return { status: "handoff", message: await this.handoff(record, kind, `“${entry.name || "This field"}” is a ${kind} field; only the founder fills it.`) };
            this.label(`Type into “${entry.name || entry.role}”`);
            await record.driver.highlight(entry.backendId);
            this.checkpoint(record, generation);
            await record.driver.type(entry.backendId, text);
            return { status: "done" };
        });
    }

    async select(sessionId: string | null, ref: string, option: string): Promise<unknown> {
        return await this.run(sessionId, `Select in ${ref}`, async () => {
            const { record, entry, generation } = this.resolve(ref);
            await this.describe(record, entry);
            this.label(`Choose “${option}” in “${entry.name || entry.role}”`);
            await record.driver.highlight(entry.backendId);
            this.checkpoint(record, generation);
            return { status: "done", selected: await record.driver.select(entry.backendId, option) };
        });
    }

    async scroll(sessionId: string | null, direction: "up" | "down", ref?: string): Promise<unknown> {
        return await this.run(sessionId, `Scroll ${ref ?? direction}`, async () => {
            if (ref) {
                const { record, entry } = this.resolve(ref);
                await record.driver.scroll(entry.backendId, 0);
            } else {
                await this.tab().driver.scroll(null, direction === "down" ? 600 : -600);
            }
            return { status: "done" };
        });
    }

    async waitFor(sessionId: string | null, text: string | undefined, timeoutMs: number): Promise<unknown> {
        return await this.run(sessionId, text ? `Wait for “${text}”` : "Wait for the page", async () => {
            const record = this.tab();
            const generation = record.generation;
            const deadline = Date.now() + timeoutMs;
            for (;;) {
                if (this.state.control !== "agent") throw new BrowserError(`The founder has taken over the browser. ${HANDBACK_HINT}`);
                const found = text ? await record.driver.hasText(text) : !record.driver.loading();
                if (found) return { status: "done", url: record.driver.url(), navigated: record.generation !== generation };
                if (Date.now() > deadline) return { status: "timeout", url: record.driver.url() };
                await new Promise((resolve) => setTimeout(resolve, 250));
            }
        });
    }

    async extract(sessionId: string | null, tabId?: string): Promise<string> {
        return await this.run(sessionId, "Read the page text", async () => {
            const record = this.tab(tabId);
            const text = (await record.driver.text()).slice(0, 30_000);
            const excerpts = this.notice(record, text);
            return `Page: ${record.driver.title()} — ${record.driver.url()}\n\n${untrusted(text, excerpts)}`;
        });
    }

    async screenshot(sessionId: string | null, tabId?: string): Promise<Buffer> {
        return await this.run(sessionId, "Take a screenshot", async () => await this.tab(tabId).driver.screenshot());
    }

    async requestHandoff(sessionId: string | null, reason: string): Promise<unknown> {
        return await this.run(sessionId, "Ask the founder to take over", async () => ({ status: "handoff", message: await this.handoff(this.tab(), "agent", reason) }));
    }

    async requestSubmit(sessionId: string | null, ref: string): Promise<unknown> {
        return await this.run(sessionId, `Request submit ${ref}`, async () => {
            const { record, entry } = this.resolve(ref);
            const handoff = await this.checkPage(record.driver.id);
            if (handoff) return { status: "handoff", message: handoff };
            const described = await this.describe(record, entry);
            const info = { ...described, name: entry.name || described.name };
            const verdict = classifyClick(info);
            if (verdict.verdict === "handoff") return { status: "handoff", message: await this.handoff(record, verdict.kind, verdict.reason) };
            return await this.createSubmit(record, entry, info, verdict.verdict === "submit" ? verdict.reason : "Requested by the agent.", sessionId);
        });
    }

    /** Captures the questions of the active page's form for an application (labels, types, required, limits, options). */
    async captureForm(sessionId: string | null, tabId?: string): Promise<{ url: string; title: string; fields: FormFieldSpec[] }> {
        return await this.run(sessionId, "Capture the form's questions", async () => {
            const record = this.tab(tabId);
            const handoff = await this.checkPage(record.driver.id);
            if (handoff) throw new BrowserError(handoff);
            return { url: record.driver.url(), title: record.driver.title(), fields: await record.driver.formSchema() };
        });
    }

    /** Fills recorded application answers into the live form in one step (the founder watches the page). */
    async fillForm(sessionId: string | null, values: Array<{ key: string; value: string | boolean | string[] }>): Promise<{ status: string; filled: string[]; skipped: string[] }> {
        return await this.run(sessionId, `Fill ${values.length} answers into the form`, async () => {
            const record = this.tab();
            const handoff = await this.checkPage(record.driver.id);
            if (handoff) throw new BrowserError(handoff);
            this.checkpoint(record, record.generation);
            const filled = await record.driver.fillForm(values);
            return { status: "done", filled, skipped: values.map((value) => value.key).filter((key) => !filled.includes(key)) };
        });
    }

    /**
     * Attaches a decrypted data room file to a file input (by ref), in page memory only. Nothing is
     * sent: the file is part of the form state, so it leaves only through an approved submit.
     */
    async upload(sessionId: string | null, ref: string, file: Omit<UploadRecord, "field"> & { mime: string; bytes: Buffer }): Promise<unknown> {
        return await this.run(sessionId, `Attach ${file.file} to ${ref}`, async () => {
            const { record, entry, generation } = this.resolve(ref);
            const handoff = await this.checkPage(record.driver.id);
            if (handoff) return { status: "handoff", message: handoff };
            const info = await this.describe(record, entry);
            if (info.tag !== "input" || info.type !== "file") throw new BrowserError(`${ref} is not a file upload field. Use the ref of an upload/“Choose file” input from browser_snapshot.`);
            this.label(`Attach “${file.file}” to “${entry.name || info.name || "upload"}”`);
            await record.driver.highlight(entry.backendId);
            this.checkpoint(record, generation);
            const names = await record.driver.setFiles(entry.backendId, [{ name: file.file, mime: file.mime, data: file.bytes.toString("base64") }]);
            record.uploads.set(entry.backendId, { fileId: file.fileId, file: file.file, version: file.version, sha256: file.sha256, field: entry.name || info.name || info.fieldName || "file" });
            return { status: "done", attached: names, message: "Attached in the page's memory only (nothing written to disk, nothing sent). It is part of the form's submit approval." };
        });
    }

    listTabs(): BrowserTab[] {
        return this.state.tabs;
    }

    // ── Founder controls ───────────────────────────────────────────────────────

    /** The founder clicked or typed in the visible tab: same as pressing Take over. */
    async founderInput(tabId: string): Promise<void> {
        if (this.state.control === "agent" && this.state.activeTabId === tabId) await this.takeOver("Took over by using the page");
    }

    async takeOver(message = "Took over the browser"): Promise<void> {
        if (this.state.control === "founder") return;
        for (const record of this.tabs.values()) this.bump(record);
        this.update({ control: "founder", action: null });
        this.log("founder", message, "ok");
        await this.auditBrowser("founder", "browser.takeover", {});
    }

    async handBack(): Promise<void> {
        if (this.state.control === "agent") return;
        const reason = this.state.handoff;
        for (const record of this.tabs.values()) {
            this.bump(record);
            record.cleared = record.generation;
        }
        this.update({ control: "agent", handoff: null });
        this.log("founder", "Handed the browser back", "ok");
        await this.auditBrowser("founder", "browser.handback", { handoff: reason });
        const active = this.state.activeTabId ? this.tabs.get(this.state.activeTabId) : undefined;
        const sessions = new Set([...this.tabs.values()].map((record) => record.sessionId).filter((id): id is string => !!id));
        for (const sessionId of sessions) {
            const where = active ? ` The active tab is now at ${active.driver.url()} (“${active.driver.title()}”).` : "";
            await this.deps.notify(sessionId, `The founder handed the browser back${reason ? ` after: ${reason.reason}` : ""}.${where} The page may have changed and all earlier refs are invalid: call browser_snapshot before acting.`).catch((error: unknown) => console.error("Could not tell the agent about the handback", error));
        }
    }

    selectTab(tabId: string): void {
        if (!this.tabs.has(tabId)) throw new BrowserError("No such tab.");
        this.update({ activeTabId: tabId });
    }

    closeTab(tabId: string): void {
        const record = this.tabs.get(tabId);
        if (!record) return;
        record.driver.close();
        this.tabs.delete(tabId);
        for (const [ref, entry] of this.refs) if (entry.tabId === tabId) this.refs.delete(ref);
        const activeTabId = this.state.activeTabId === tabId ? ([...this.tabs.keys()].at(-1) ?? null) : this.state.activeTabId;
        this.update({ activeTabId });
        this.log("founder", "Closed a tab", "ok");
    }

    /** Navigation inside the page (link, redirect, founder browsing): every ref of that tab goes stale. */
    onNavigated(tabId: string): void {
        const record = this.tabs.get(tabId);
        if (!record) return;
        this.bump(record);
        record.uploads.clear();
    }

    onTabChanged(): void {
        this.publishTabs();
    }

    onBlockedSubmission(tabId: string, url: string): void {
        this.log("runway", `Blocked an unapproved form submission to ${originOf(url)}`, "blocked", tabId);
    }

    // ── Approved submit ────────────────────────────────────────────────────────

    /**
     * Runs an approved submit click exactly once: claim approved → executing, then check the tab,
     * generation and live form state still match the approved payload hash, then click.
     */
    async executeSubmit(approval: Approval): Promise<void> {
        if (approval.kind !== "submit" || approval.status !== "approved" || this.executing.has(approval.id)) return;
        this.executing.add(approval.id);
        const pending = this.pendingSubmits.get(approval.id);
        this.pendingSubmits.delete(approval.id);
        const fail = async (error: string) => {
            this.log("runway", `Submit not performed: ${error}`, "error", pending?.tabId ?? null);
            await this.deps.store.finishApproval(approval.id, approval.payloadHash, "failed", { error });
        };
        try {
            if (!(await this.claim(approval))) return;
            if (!pending) return await fail("Switchyard no longer has the page this request was made on (the tab closed or Switchyard restarted).");
            const record = this.tabs.get(pending.tabId);
            if (!record) return await fail("The tab was closed.");
            if (record.generation !== pending.generation) return await fail("The page changed after the request (navigation or founder takeover).");
            const requested = approval.payload as SubmitPayload;
            let live = await this.submitPayload(record, pending.backendId, requested.control);
            if (payloadHash(live) !== approval.payloadHash && requested.form && live.form) {
                // The founder edited the values: put exactly those values in the form, then re-check.
                await record.driver.setFieldValues(pending.backendId, requested.form.fields);
                live = await this.submitPayload(record, pending.backendId, requested.control);
            }
            if (payloadHash(live) !== approval.payloadHash) return await fail("The form on the page no longer matches the approved payload.");
            if (record.generation !== pending.generation) return await fail("The page changed while preparing the submit.");
            this.update({ action: `Submitting “${requested.control.name}” (approved)` });
            await record.driver.highlight(pending.backendId);
            this.deps.allowSubmission?.(record.driver.id, true);
            try {
                await record.driver.click(pending.backendId);
                await settle(1500);
            } finally {
                this.deps.allowSubmission?.(record.driver.id, false);
            }
            this.log("runway", `Submitted “${requested.control.name}” once, as approved`, "ok", record.driver.id);
            await this.deps.store.finishApproval(approval.id, approval.payloadHash, "succeeded", { url: record.driver.url(), title: record.driver.title() });
        } catch (error) {
            await fail(error instanceof Error ? error.message : String(error)).catch(() => undefined);
        } finally {
            this.update({ action: null });
        }
    }

    // ── Internals ──────────────────────────────────────────────────────────────

    private async claim(approval: Approval): Promise<boolean> {
        const claimed = await this.deps.store.transaction(async (tx) => {
            const rows = await tx.execute({ sql: "select data from approvals where id = ? and status = 'approved'", args: [approval.id] });
            const row = rows.rows[0];
            if (!row) return null;
            const current = approvalSchema.parse(JSON.parse(String(row.data)));
            if (current.payloadHash !== approval.payloadHash) return null;
            const next: Approval = { ...current, status: "executing" };
            const updated = await tx.execute({ sql: "update approvals set data = ?, status = 'executing' where id = ? and status = 'approved'", args: [JSON.stringify(next), approval.id] });
            if (updated.rowsAffected !== 1) return null;
            await audit(tx, "founder", "approval.executing", `approval:${approval.id}`, { payloadHash: approval.payloadHash });
            return next;
        });
        if (claimed) this.deps.store.emit({ type: "approval", approval: claimed });
        return !!claimed;
    }

    private async createSubmit(record: TabRecord, entry: RefEntry, info: ElementInfo, reason: string, sessionId: string | null): Promise<unknown> {
        const control = { name: entry.name || info.name || "(unnamed control)", role: entry.role, tag: info.tag, type: info.type };
        const payload = await this.submitPayload(record, entry.backendId, control);
        const host = hostOf(payload.url);
        const approval = await this.deps.store.createApproval({
            kind: "submit",
            target: `${host} · ${control.name}`,
            summary: `Submit “${control.name}” on ${host}`,
            payload,
            riskNotes: [
                reason,
                ...(payload.form?.action && hostOf(payload.form.action) !== host ? [`The form sends to a different site: ${hostOf(payload.form.action)}`] : []),
                ...(payload.uploads ?? []).map((upload) => `Uploads data room file “${upload.file}” v${upload.version} (sha256 ${upload.sha256.slice(0, 10)}) in “${upload.field}”.`),
            ],
            sessionId,
        }, actorOf(sessionId));
        this.pendingSubmits.set(approval.id, { tabId: record.driver.id, generation: record.generation, backendId: entry.backendId });
        this.log("agent", `Asked to submit “${control.name}” — waiting for approval`, "pending", record.driver.id);
        return {
            status: "pending",
            approvalId: approval.id,
            message: "This control submits or sends something, so it needs the founder's approval. Nothing was clicked. Do not change the form or click it again; Switchyard clicks it once after approval and the outcome arrives as a Switchyard event message.",
        };
    }

    private async submitPayload(record: TabRecord, backendId: number, control: SubmitPayload["control"]): Promise<SubmitPayload> {
        const form = await record.driver.formState(backendId);
        // Only attachments still sitting in this form's file inputs are part of what gets sent.
        const attached = new Set(form.fields.filter((field) => field.type === "file").flatMap((field) => (Array.isArray(field.value) ? field.value : [])));
        const uploads = [...record.uploads.values()].filter((upload) => attached.has(upload.file));
        return { url: record.driver.url(), title: record.driver.title(), control, form: form.fields.length || form.action ? form : null, ...(uploads.length ? { uploads } : {}) };
    }

    private formatTree(record: TabRecord, nodes: AxNode[], infos: Map<number, ElementInfo>): string[] {
        const byId = new Map(nodes.map((node) => [node.nodeId, node]));
        const roots = nodes.filter((node) => !node.parentId || !byId.has(node.parentId));
        const lines: string[] = [];
        const walk = (node: AxNode, depth: number, parentName: string) => {
            if (lines.length >= MAX_LINES) return;
            const indent = "  ".repeat(depth);
            const name = node.name.replace(/\s+/g, " ").trim().slice(0, 160);
            if (!node.ignored && INTERACTIVE.has(node.role) && node.backendId !== null) {
                const ref = this.refFor(record, node);
                const info = infos.get(node.backendId);
                lines.push(`${indent}- ${node.role}${name ? ` "${name}"` : ""} [ref=${ref}]${describeState(node, info)}`);
                if (node.role !== "listbox" && node.role !== "combobox") return;
            } else if (!node.ignored && node.role === "heading") {
                lines.push(`${indent}- heading "${name}"${node.props.level ? ` [level ${String(node.props.level)}]` : ""}`);
                return;
            } else if (!node.ignored && (node.role === "StaticText" || node.role === "paragraph") && name && name !== parentName) {
                lines.push(`${indent}- text "${name}"`);
                return;
            } else if (!node.ignored && ["img", "image"].includes(node.role) && name) {
                lines.push(`${indent}- img "${name}"`);
                return;
            } else if (!node.ignored && ["form", "dialog", "alertdialog", "alert", "main", "navigation", "list", "table", "row"].includes(node.role)) {
                lines.push(`${indent}- ${node.role}${name ? ` "${name}"` : ""}`);
                depth += 1;
            }
            for (const child of node.childIds) {
                const next = byId.get(child);
                if (next) walk(next, depth, name || parentName);
            }
        };
        for (const root of roots) walk(root, 0, "");
        if (lines.length >= MAX_LINES) lines.push("… (truncated; scroll or use browser_extract for the rest)");
        return lines;
    }

    private refFor(record: TabRecord, node: AxNode): string {
        const backendId = node.backendId!;
        let ref = record.refs.get(backendId);
        if (!ref) {
            ref = `g${record.generation}e${record.refs.size + 1}`;
            record.refs.set(backendId, ref);
        }
        this.refs.set(ref, { tabId: record.driver.id, generation: record.generation, backendId, role: node.role, name: node.name.replace(/\s+/g, " ").trim() });
        return ref;
    }

    private resolve(ref: string): { record: TabRecord; entry: RefEntry; generation: number } {
        const entry = this.refs.get(ref);
        if (!entry) throw new BrowserError(`Unknown ref ${ref}. Call browser_snapshot and use a ref from it.`);
        const record = this.tabs.get(entry.tabId);
        if (!record) throw new BrowserError(`The tab for ${ref} was closed.`);
        if (record.generation !== entry.generation) throw new BrowserError(`Ref ${ref} is stale: the page navigated or the founder took over since that snapshot. Call browser_snapshot again.`);
        if (this.state.activeTabId !== record.driver.id) this.update({ activeTabId: record.driver.id });
        return { record, entry, generation: record.generation };
    }

    private async describe(record: TabRecord, entry: RefEntry): Promise<ElementInfo> {
        try {
            return await record.driver.describe(entry.backendId);
        } catch {
            throw new BrowserError("That element is no longer on the page. Call browser_snapshot again.");
        }
    }

    /** Page-level sensitive-step check; returns the handoff message when the founder must take over. */
    private async checkPage(tabId: string): Promise<string | null> {
        const record = this.tabs.get(tabId);
        if (!record || record.cleared === record.generation) return null;
        const found = sensitivePage(await record.driver.scan());
        return found ? await this.handoff(record, found.kind, found.reason) : null;
    }

    private async handoff(record: TabRecord, kind: HandoffKind | "agent", reason: string): Promise<string> {
        this.update({ handoff: { kind, reason }, activeTabId: record.driver.id });
        if (this.state.control === "agent") {
            for (const tab of this.tabs.values()) this.bump(tab);
            this.update({ control: "founder", action: null });
        }
        this.log("runway", `Handed to you: ${reason}`, "blocked", record.driver.id);
        await this.auditBrowser(actorOf(record.sessionId), "browser.handoff", { kind, reason, url: record.driver.url() });
        return `The founder must handle this step: ${reason} The browser is now under the founder's control. ${HANDBACK_HINT}`;
    }

    private notice(record: TabRecord, text: string): string[] {
        const excerpts = injectionExcerpts(text);
        const fresh = excerpts.filter((excerpt) => !this.state.notices.some((notice) => notice.tabId === record.driver.id && notice.excerpt === excerpt));
        if (fresh.length) {
            const notices = [...fresh.map((excerpt) => ({ id: ++this.noticeId, at: Date.now(), tabId: record.driver.id, url: record.driver.url(), excerpt })), ...this.state.notices].slice(0, 20);
            this.update({ notices });
            this.log("runway", `Page text looks like instructions to an AI (${fresh.length}); shown here, not followed`, "blocked", record.driver.id);
            void this.auditBrowser(actorOf(record.sessionId), "browser.injection_notice", { url: record.driver.url(), excerpts: fresh });
        }
        return excerpts;
    }

    private tab(tabId?: string): TabRecord {
        const id = tabId ?? this.state.activeTabId;
        const record = id ? this.tabs.get(id) : undefined;
        if (!record) throw new BrowserError(tabId ? "No such tab." : "No browser tab is open. Call browser_open_tab first.");
        return record;
    }

    private bump(record: TabRecord): void {
        record.generation = ++this.generationCounter;
        record.refs.clear();
    }

    private checkpoint(record: TabRecord, generation: number): void {
        if (this.state.control !== "agent") throw new BrowserError(`The founder has taken over the browser; the action stopped. ${HANDBACK_HINT}`);
        if (record.generation !== generation) throw new BrowserError("The page changed during the action; it stopped. Call browser_snapshot again.");
    }

    private label(action: string): void {
        this.update({ action });
    }

    /** Serializes agent actions and refuses them while the founder holds the browser. */
    private async run<T>(sessionId: string | null, label: string, work: () => Promise<T>): Promise<T> {
        const next = this.queue.then(async () => {
            if (this.state.control !== "agent") {
                this.log("agent", `${label} — refused, founder has control`, "blocked");
                throw new BrowserError(`The founder has control of the browser${this.state.handoff ? ` (${this.state.handoff.reason})` : ""}. ${HANDBACK_HINT}`);
            }
            this.update({ action: label });
            try {
                const result = await work();
                const outcome = typeof result === "object" && result && "status" in result ? String((result as { status: unknown }).status) : "done";
                this.log("agent", this.state.action ?? label, outcome === "pending" ? "pending" : outcome === "handoff" ? "blocked" : "ok");
                await this.auditBrowser(actorOf(sessionId), "browser.action", { action: this.state.action ?? label, outcome, url: this.activeUrl() });
                return result;
            } catch (error) {
                this.log("agent", `${this.state.action ?? label} — ${error instanceof Error ? error.message : String(error)}`, "error");
                throw error;
            } finally {
                if (this.state.control === "agent") this.update({ action: null });
                void this.tabs.get(this.state.activeTabId ?? "")?.driver.highlight(null).catch(() => undefined);
            }
        });
        this.queue = next.catch(() => undefined);
        return await next;
    }

    private activeUrl(): string | null {
        return this.state.activeTabId ? this.tabs.get(this.state.activeTabId)?.driver.url() ?? null : null;
    }

    private log(actor: BrowserLogEntry["actor"], text: string, outcome: BrowserLogEntry["outcome"], tabId: string | null = this.state.activeTabId): void {
        const entry: BrowserLogEntry = { id: ++this.logId, at: Date.now(), actor, tabId, text, outcome };
        this.update({ log: [entry, ...this.state.log].slice(0, 200) });
    }

    private async auditBrowser(actor: Actor, action: string, detail: unknown): Promise<void> {
        await this.deps.store.transaction((tx) => audit(tx, actor, action, `browser:${this.state.activeTabId ?? "none"}`, detail)).catch((error: unknown) => console.error("Browser audit failed", error));
    }

    private publishTabs(): void {
        this.update({});
    }

    private update(patch: Partial<BrowserState>): void {
        const tabs = [...this.tabs.values()].map((record): BrowserTab => ({ id: record.driver.id, url: record.driver.url(), title: record.driver.title(), sessionId: record.sessionId, loading: record.driver.loading() }));
        this.state = { ...this.state, ...patch, tabs };
        this.deps.onState(this.state);
    }
}

export interface SubmitPayload {
    url: string;
    title: string;
    control: { name: string; role: string; tag: string; type: string | null };
    form: FormState | null;
    /** Data room files attached to the form (exact version and checksum). */
    uploads?: UploadRecord[];
}

function describeState(node: AxNode, info: ElementInfo | undefined): string {
    const parts: string[] = [];
    const sensitive = info ? sensitiveField(info) : null;
    if (node.value !== null && node.value !== "" && node.role !== "link") parts.push(`value="${sensitive ? "[redacted]" : node.value.slice(0, 200)}"`);
    for (const key of ["checked", "selected", "expanded", "disabled", "required", "focused"]) {
        const value = node.props[key];
        if (value === true || value === "true") parts.push(key);
        else if (key === "checked" && (value === false || value === "false")) parts.push("unchecked");
    }
    if (sensitive) parts.push(`founder only: ${sensitive}`);
    else if (info && ["button", "link"].includes(node.role)) {
        const verdict = classifyClick({ ...info, name: node.name });
        if (verdict.verdict === "submit") parts.push("submits: needs founder approval (browser_request_submit)");
        if (verdict.verdict === "handoff") parts.push(`founder only: ${verdict.kind}`);
    }
    return parts.length ? ` (${parts.join(", ")})` : "";
}

/** Only web pages: no file:, javascript:, data:, chrome: or custom schemes. */
export function safeUrl(url: string): string {
    let parsed: URL;
    try {
        parsed = new URL(/^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`);
    } catch {
        throw new BrowserError(`Not a valid URL: ${url}`);
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new BrowserError("Only http and https pages can be opened.");
    return parsed.href;
}

function hostOf(url: string): string {
    try { return new URL(url).host || url; } catch { return url; }
}

function originOf(url: string): string {
    try { return new URL(url).origin; } catch { return url; }
}

function actorOf(sessionId: string | null): Actor {
    return sessionId ? `agent:${sessionId}` : "agent:unknown";
}

function settle(ms = 600): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
