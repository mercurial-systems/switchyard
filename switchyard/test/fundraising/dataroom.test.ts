import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync, deflateSync } from "node:zlib";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { BrowserAgent, type AxNode, type FormField, type TabDriver } from "../../electron/fundraising/browser/agent";
import type { ElementInfo, PageScan } from "../../electron/fundraising/browser/classify";
import { addFile, deleteFile, listFiles, listShares, moveFile, onDataroomShareDecision, readText, recordUploadShares, renameFile, requestShare } from "../../electron/fundraising/dataroom/dataroom";
import { extractText } from "../../electron/fundraising/dataroom/extract";
import { Vault } from "../../electron/fundraising/dataroom/vault";
import { DomainStore } from "../../electron/fundraising/store/domain";

const dir = mkdtempSync(join(tmpdir(), "runway-dataroom-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const KEY = "k".repeat(64);
const SECRET = "Q3 revenue was 461,203 USD — confidential";

describe("vault", () => {
    it("round-trips, leaves no plaintext on disk, and fails with the wrong key", async () => {
        const root = join(dir, "v1");
        const vault = new Vault(root, KEY);
        const id = await vault.put(Buffer.from(SECRET));
        expect((await vault.get(id)).toString()).toBe(SECRET);
        const [name] = readdirSync(root);
        expect(name).toBe(`${id}.rwv`);
        const raw = readFileSync(join(root, name!));
        expect(raw.includes(Buffer.from("Q3 revenue"))).toBe(false);
        expect(raw.includes(Buffer.from(SECRET))).toBe(false);
        await expect(new Vault(root, "x".repeat(64)).get(id)).rejects.toThrow(/could not be decrypted/);
    });

    it("detects tampering and blobs swapped between ids", async () => {
        const root = join(dir, "v2");
        const vault = new Vault(root, KEY);
        const a = await vault.put(Buffer.from("file A"));
        const b = await vault.put(Buffer.from("file B"));
        const path = join(root, `${a}.rwv`);
        const raw = readFileSync(path);
        raw[raw.length - 1] ^= 1;
        writeFileSync(path, raw);
        await expect(vault.get(a)).rejects.toThrow();
        renameSync(join(root, `${b}.rwv`), join(root, `${a}.rwv`));
        await expect(vault.get(a)).rejects.toThrow(/could not be decrypted/);
    });

    it("refuses traversal, foreign names and symlinks", async () => {
        const root = join(dir, "v3");
        const vault = new Vault(root, KEY);
        await vault.put(Buffer.from("x"));
        for (const bad of ["../../etc/passwd", "..", "a".repeat(31), `${"a".repeat(32)}/../x`, "A".repeat(32)]) await expect(vault.get(bad)).rejects.toThrow(/Invalid vault file reference/);
        const outside = join(dir, "outside.txt");
        writeFileSync(outside, "not in the vault");
        const linked = "b".repeat(32);
        symlinkSync(outside, join(root, `${linked}.rwv`));
        await expect(vault.get(linked)).rejects.toThrow(/not a regular file/);
        const realRoot = join(dir, "real-root");
        mkdirSync(realRoot);
        symlinkSync(realRoot, join(dir, "linked-root"));
        await expect(new Vault(join(dir, "linked-root"), KEY).put(Buffer.from("x"))).rejects.toThrow(/not a plain directory/);
    });
});

describe("text extraction", () => {
    it("reads Markdown, CSV, DOCX, XLSX, PPTX and simple and CID-font PDFs", () => {
        expect(extractText("notes.md", Buffer.from("# Plan\nShip it"))).toContain("Ship it");
        expect(extractText("m.csv", Buffer.from("month,mrr\nOct,46000"))).toContain("Oct,46000");
        const docx = zip({ "word/document.xml": `<w:document><w:body><w:p><w:r><w:t>Ledgerline closes books</w:t></w:r><w:r><w:t xml:space="preserve"> 62% faster.</w:t></w:r></w:p><w:p><w:r><w:t>Second &amp; last</w:t></w:r></w:p></w:body></w:document>` });
        expect(extractText("memo.docx", docx)).toBe("Ledgerline closes books 62% faster.\nSecond & last");
        const xlsx = zip({
            "xl/workbook.xml": `<workbook><sheets><sheet name="Model" sheetId="1"/></sheets></workbook>`,
            "xl/sharedStrings.xml": `<sst><si><t>Month</t></si><si><t>MRR</t></si><si><t>Oct</t></si></sst>`,
            "xl/worksheets/sheet1.xml": `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>46000</v></c></row></sheetData></worksheet>`,
        });
        expect(extractText("model.xlsx", xlsx)).toBe("--- Sheet: Model ---\nMonth,MRR\nOct,46000");
        const pptx = zip({ "ppt/slides/slide2.xml": `<p:sld><a:p><a:r><a:t>Traction</a:t></a:r></a:p></p:sld>`, "ppt/slides/slide1.xml": `<p:sld><a:p><a:r><a:t>Ledgerline</a:t></a:r></a:p></p:sld>` });
        expect(extractText("deck.pptx", pptx)).toBe("--- Slide 1 ---\nLedgerline\n--- Slide 2 ---\nTraction");
        expect(extractText("simple.pdf", simplePdf("BT /F1 12 Tf 72 700 Td (Hello \\(data\\) room) Tj ET"))).toBe("Hello (data) room");
        // CID font with a ToUnicode map, as Chromium's print-to-PDF writes: glyph 0001 → "R", range 0002-0003 → "u","v", 0004 → "way".
        const cmap = "begincmap\n2 beginbfchar\n<0001> <0052>\n<0004> <007700610079>\nendbfchar\n1 beginbfrange\n<0002> <0003> <0075>\nendbfrange\nendcmap";
        expect(extractText("cid.pdf", simplePdf("BT /F1 12 Tf [<000100020003> -300 <0004>] TJ ET", cmap))).toBe("Ruv way");
        expect(extractText("photo.png", Buffer.from([0x89, 0x50]))).toBeNull();
    });
});

describe("data room", () => {
    let store: DomainStore;
    let vault: Vault;
    beforeEach(async () => {
        store?.close();
        const base = mkdtempSync(join(dir, "room-"));
        store = await DomainStore.open(join(base, "runway.db"), KEY);
        vault = new Vault(join(base, "vault"), KEY);
    });

    it("versions, renames, moves and deletes files; the database never holds the bytes", async () => {
        const first = await addFile(store, vault, { folder: "Financials", name: "model.csv", bytes: Buffer.from(SECRET), origin: "founder" }, "founder");
        const second = await addFile(store, vault, { folder: "Financials", name: "MODEL.csv", bytes: Buffer.from("v2 numbers"), origin: "agent" }, "agent:abc");
        expect(second.id).toBe(first.id);
        expect(second.version).toBe(2);
        expect((await readText(store, vault, first.id, 1)).text).toBe(SECRET);
        expect((await readText(store, vault, first.id)).text).toBe("v2 numbers");
        await expect(addFile(store, vault, { folder: "Financials", name: "../escape.csv", bytes: Buffer.from("x"), origin: "founder" }, "founder")).rejects.toThrow();
        await renameFile(store, first.id, "operating-model.csv", "founder");
        await moveFile(store, first.id, "Deck", "founder");
        const other = await addFile(store, vault, { folder: "Deck", name: "deck.md", bytes: Buffer.from("# deck"), origin: "founder" }, "founder");
        await expect(renameFile(store, other.id, "operating-model.csv", "founder")).rejects.toThrow(/already has/);
        expect((await listFiles(store)).map((file) => `${file.folder}/${file.name}`).sort()).toEqual(["Deck/deck.md", "Deck/operating-model.csv"]);
        const blobs = readdirSync(join(vault["root"]));
        expect(blobs).toHaveLength(3);
        await deleteFile(store, vault, first.id);
        expect(readdirSync(join(vault["root"]))).toHaveLength(1);
        expect((await listFiles(store)).map((file) => file.name)).toEqual(["deck.md"]);
        await expect(readText(store, vault, first.id)).rejects.toThrow(/No data room file/);
    });

    it("shares only through an approval, and the ledger records exactly what went to whom", async () => {
        const file = await addFile(store, vault, { folder: "Legal", name: "cap-table.csv", bytes: Buffer.from("holder,shares"), origin: "founder" }, "founder");
        const share = await requestShare(store, { fileId: file.id, recipient: "partner@fund.example" }, "agent:abc", "abc");
        expect(share.status).toBe("pending");
        const approval = (await store.getApproval(share.approvalId!))!;
        expect(approval).toMatchObject({ kind: "share", status: "pending", payload: { fileId: file.id, version: 1, sha256: file.sha256, recipient: "partner@fund.example" } });
        // The founder narrows the recipient while approving; the ledger records the approved payload.
        const edited = { ...(approval.payload as object), recipient: "maria@fund.example" };
        await onDataroomShareDecision(store, await store.decideApproval(approval.id, "approve", null, "founder", edited));
        expect((await listShares(store, file.id))[0]).toMatchObject({ status: "approved", recipient: "maria@fund.example", version: 1, sha256: file.sha256 });
        expect((await store.getApproval(approval.id))?.status).toBe("succeeded");

        const second = await requestShare(store, { fileId: file.id, recipient: "someone@else.example" }, "agent:abc", "abc");
        await onDataroomShareDecision(store, await store.decideApproval(second.approvalId!, "reject", "not yet", "founder"));
        expect((await listShares(store, file.id)).map((row) => row.status).sort()).toEqual(["approved", "rejected"]);
        expect((await store.listAudit()).map((event) => event.action)).toContain("dataroom.share_approved");
    });
});

/** A form with a text field, a file input, a plain text input (not a file input) and a submit button. */
class UploadTab implements TabDriver {
    readonly id = "tab1";
    clicks: number[] = [];
    files: string[] = [];
    company = "";
    private readonly form = { action: "http://127.0.0.1/apply", method: "post", role: null };
    private readonly infos: Record<number, ElementInfo> = {
        2: { tag: "input", role: "textbox", type: "text", name: "Company", href: null, autocomplete: null, fieldName: "company", form: this.form },
        3: { tag: "input", role: "button", type: "file", name: "Pitch deck", href: null, autocomplete: null, fieldName: "deck", form: this.form },
        4: { tag: "button", role: "button", type: "submit", name: "Submit application", href: null, autocomplete: null, fieldName: null, form: this.form },
    };
    url() { return "http://127.0.0.1/apply"; }
    title() { return "Apply"; }
    loading() { return false; }
    async navigate() {}
    async axNodes(): Promise<AxNode[]> {
        const node = (backendId: number, role: string, name: string): AxNode => ({ nodeId: String(backendId), parentId: "root", childIds: [], ignored: false, role, name, value: null, backendId, props: {} });
        return [{ nodeId: "root", childIds: ["2", "3", "4"], ignored: false, role: "RootWebArea", name: "Apply", value: null, backendId: 100, props: {} }, node(2, "textbox", "Company"), node(3, "button", "Pitch deck"), node(4, "button", "Submit application")];
    }
    async describe(backendId: number) { return this.infos[backendId]!; }
    async formState() {
        return { action: this.form.action, method: "post", fields: [{ label: "Company", name: "company", type: "text", value: this.company }, { label: "Pitch deck", name: "deck", type: "file", value: this.files }] as FormField[] };
    }
    async setFieldValues() {}
    async formSchema() { return []; }
    async fillForm() { return []; }
    async setFiles(_id: number, files: Array<{ name: string; data: string }>) { this.files = files.map((file) => file.name); return this.files; }
    async highlight() {}
    async click(backendId: number) { this.clicks.push(backendId); }
    async type(_id: number, text: string) { this.company = text; }
    async select() { return ""; }
    async scroll() {}
    async scan(): Promise<PageScan> { return { captchaFrames: 0, captchaText: false, passwordFields: 0, otpFields: 0, paymentFields: 0, accountText: false }; }
    async text() { return ""; }
    async hasText() { return true; }
    async screenshot() { return Buffer.from(""); }
    close() {}
}

describe("browser upload", () => {
    it("attaches in memory, is part of the gated submit payload, and lands in the ledger only after the approved submit", async () => {
        const base = mkdtempSync(join(dir, "upload-"));
        const store = await DomainStore.open(join(base, "runway.db"), KEY);
        const vault = new Vault(join(base, "vault"), KEY);
        const file = await addFile(store, vault, { folder: "Deck", name: "deck.pdf", bytes: Buffer.from("%PDF-1.4 deck"), origin: "founder" }, "founder");
        const tab = new UploadTab();
        const agent = new BrowserAgent({ store, openTab: async () => tab, notify: async () => undefined, onState: () => undefined });
        await agent.openTab("s1", "http://127.0.0.1/apply");
        const snap = await agent.snapshot("s1");
        const ref = (name: string) => new RegExp(`"${name}" \\[ref=(g\\d+e\\d+)\\]`).exec(snap)![1]!;
        const upload = { fileId: file.id, file: file.name, version: 1, sha256: file.sha256, mime: file.mime, bytes: Buffer.from("%PDF-1.4 deck") };
        await expect(agent.upload("s1", ref("Company"), upload)).rejects.toThrow(/not a file upload field/);
        expect(await agent.upload("s1", ref("Pitch deck"), upload)).toMatchObject({ status: "done", attached: ["deck.pdf"] });
        await agent.type("s1", ref("Company"), "Ledgerline");

        const pending = await agent.click("s1", ref("Submit application")) as { status: string; approvalId: string };
        expect(pending.status).toBe("pending");
        expect(tab.clicks).toEqual([]);
        const approval = (await store.getApproval(pending.approvalId))!;
        expect(approval.payload).toMatchObject({ uploads: [{ fileId: file.id, file: "deck.pdf", version: 1, sha256: file.sha256, field: "Pitch deck" }], form: { fields: [{ name: "company", value: "Ledgerline" }, { name: "deck", value: ["deck.pdf"] }] } });
        await recordUploadShares(store, approval);
        expect(await listShares(store)).toHaveLength(0);

        // A file swapped in the page after the request no longer matches the approved payload.
        tab.files = ["other.pdf"];
        await agent.executeSubmit(await store.decideApproval(approval.id, "approve", null, "founder"));
        expect(tab.clicks).toEqual([]);
        expect((await store.getApproval(approval.id))?.status).toBe("failed");

        tab.files = ["deck.pdf"];
        const again = await agent.click("s1", ref("Submit application")) as { approvalId: string };
        await agent.executeSubmit(await store.decideApproval(again.approvalId, "approve", null, "founder"));
        expect(tab.clicks).toEqual([4]);
        const done = (await store.getApproval(again.approvalId))!;
        expect(done.status).toBe("succeeded");
        await recordUploadShares(store, done);
        expect(await listShares(store)).toMatchObject([{ fileId: file.id, version: 1, sha256: file.sha256, recipient: "127.0.0.1", via: "browser_upload", status: "shared" }]);
        store.close();
    });
});

/** A stored+deflated zip with the given entries (enough for Office files). */
function zip(entries: Record<string, string>): Buffer {
    const locals: Buffer[] = [], centrals: Buffer[] = [];
    let offset = 0;
    for (const [name, content] of Object.entries(entries)) {
        const data = deflateRawSync(Buffer.from(content));
        const nameBytes = Buffer.from(name);
        const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(data.length, 18); local.writeUInt16LE(nameBytes.length, 26);
        const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(8, 10); central.writeUInt32LE(data.length, 20); central.writeUInt16LE(nameBytes.length, 28); central.writeUInt32LE(offset, 42);
        locals.push(local, nameBytes, data);
        centrals.push(central, nameBytes);
        offset += 30 + nameBytes.length + data.length;
    }
    const cd = Buffer.concat(centrals);
    const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(entries).length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, cd, end]);
}

function simplePdf(content: string, toUnicode?: string): Buffer {
    const stream = deflateSync(Buffer.from(content));
    const objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
        `<< /Length ${stream.length} /Filter /FlateDecode >>\nstream\n${stream.toString("latin1")}\nendstream`,
        toUnicode ? "<< /Type /Font /Subtype /Type0 /BaseFont /Inter /ToUnicode 6 0 R >>" : "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        ...(toUnicode ? [`<< /Length ${toUnicode.length} >>\nstream\n${toUnicode}\nendstream`] : []),
    ];
    return Buffer.from(`%PDF-1.4\n${objects.map((body, i) => `${i + 1} 0 obj\n${body}\nendobj\n`).join("")}trailer << /Root 1 0 R >>\n%%EOF`, "latin1");
}
