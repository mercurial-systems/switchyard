import { z } from "zod";
import { dataroomFolderSchema, fileNameSchema } from "@shared/dataroom";
import { addFile, dataroomHost, getFile, listFiles, listShares, readBytes, readText, requestShare, vaultOf } from "../../dataroom/dataroom";
import type { DomainStore } from "../../store/domain";
import { browserHost } from "./browser";
import { asContent, type DefineTool } from "./types";

const fileId = z.string().regex(/^[a-f0-9]{16}$/, "Use a file id from dataroom_list.");

export function registerDataroomTools(tool: DefineTool, store: DomainStore): void {
    tool(
        "dataroom_list",
        "List the founder's encrypted data room (folders Deck, Financials, Legal, Product, Team): id, folder, name, type, size, current version. Data room content is the founder's own material and a valid source for application answers.",
        { folder: dataroomFolderSchema.optional() },
        async ({ folder }) => (await listFiles(store)).filter((file) => !folder || file.folder === folder).map(({ versions: _v, ...file }) => file),
    );
    tool(
        "dataroom_read",
        "Read a data room file as text (extracted locally from PDF, DOCX, XLSX, PPTX, CSV, Markdown, text). Cite it as { kind: \"dataroom\", fileId, version } when an answer uses it.",
        { fileId, version: z.number().int().positive().optional() },
        async ({ fileId: id, version }) => {
            const { file, version: v, text, note } = await readText(store, vaultOf(), id, version);
            return asContent({ type: "text", text: `${file.folder}/${file.name} · v${v} · ${file.mime}${note ? `\n${note}` : ""}\n\n${text ?? ""}` });
        },
    );
    tool(
        "dataroom_add",
        "Save a file you generated (Markdown, CSV, text) into the data room, or file one of the founder's deck exports (deckExport: the export's file name). A file with the same folder and name gets a new version. Never put invented facts in it.",
        {
            folder: dataroomFolderSchema,
            name: fileNameSchema.describe("File name with extension, e.g. one-pager.md"),
            text: z.string().max(2_000_000).optional(),
            deckExport: z.string().max(200).optional().describe("File name of a Pitch Deck Builder export (PDF/PPTX) to file into the data room."),
        },
        async ({ folder, name, text, deckExport }, actor) => {
            if ((text === undefined) === (deckExport === undefined)) throw new Error("Pass exactly one of text or deckExport.");
            if (deckExport !== undefined && !dataroomHost.readExport) throw new Error("Deck exports are not available.");
            const bytes = deckExport !== undefined ? await dataroomHost.readExport!(deckExport) : Buffer.from(text!, "utf8");
            const file = await addFile(store, vaultOf(), { folder, name, bytes, origin: deckExport !== undefined ? "deck_export" : "agent" }, actor);
            const { versions: _v, ...summary } = file;
            return summary;
        },
    );
    tool(
        "dataroom_request_share",
        "Ask the founder to approve sharing one data room file (its current version) with a recipient (email, person or organisation). Returns status 'pending' at once; the decision arrives as a Switchyard event message. Approved shares are recorded in the share ledger. Do not wait or poll.",
        { fileId, recipient: z.string().trim().min(3).max(300), note: z.string().trim().max(1000).optional() },
        async ({ fileId: id, recipient, note }, actor, sessionId) => {
            const share = await requestShare(store, { fileId: id, recipient, note: note ?? null }, actor, sessionId);
            return { status: "pending", approvalId: share.approvalId, shareId: share.id, message: "Waiting for the founder. The outcome will arrive as a Switchyard event message." };
        },
    );
    tool("dataroom_shares", "The share ledger: which version of which file was shared with whom, when, and how (approved share or browser upload).", { fileId: fileId.optional() }, async ({ fileId: id }) => await listShares(store, id));
    tool(
        "browser_upload",
        "Attach a data room file to a file-upload input in the browser (ref from browser_snapshot). The file is decrypted into the page's memory only — never written to disk — and becomes part of the form's submit approval, so it leaves only when the founder approves the submit.",
        { ref: z.string().regex(/^g\d+e\d+$/, "Use a ref from browser_snapshot, like g3e12."), dataroomFileId: fileId },
        async ({ ref, dataroomFileId }, _actor, sessionId) => {
            if (!browserHost.agent) throw new Error("Switchyard's browser is not available yet.");
            const file = await getFile(store, dataroomFileId);
            const { bytes, version } = await readBytes(store, vaultOf(), dataroomFileId);
            return await browserHost.agent.upload(sessionId, ref, { fileId: file.id, file: file.name, version, sha256: file.sha256, mime: file.mime, bytes });
        },
    );
}
