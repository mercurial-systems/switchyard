import { z } from "zod";
import type { Actor } from "./domain";

export const DATAROOM_FOLDERS = ["Deck", "Financials", "Legal", "Product", "Team"] as const;
export const dataroomFolderSchema = z.enum(DATAROOM_FOLDERS);
export type DataroomFolder = z.infer<typeof dataroomFolderSchema>;

/** Display name only; the bytes live in the vault under a random blob id, never under this name. */
export const fileNameSchema = z.string().trim().min(1).max(200).refine((name) => !/[/\\]/.test(name) && !name.includes("\u0000") && name !== "." && name !== "..", "File names cannot contain slashes.");

export const MAX_DATAROOM_BYTES = 50 * 1024 * 1024;

export interface DataroomVersion {
    version: number;
    size: number;
    sha256: string;
    mime: string;
    actor: Actor;
    createdAt: number;
}

export interface DataroomFile {
    id: string;
    folder: DataroomFolder;
    name: string;
    mime: string;
    size: number;
    version: number;
    sha256: string;
    origin: "founder" | "agent" | "deck_export";
    createdAt: number;
    updatedAt: number;
    updatedBy: Actor;
    versions: DataroomVersion[];
}

/** One row of the share ledger: which exact version of a file went (or was asked to go) to whom. */
export interface DataroomShare {
    id: string;
    fileId: string;
    fileName: string;
    version: number;
    sha256: string;
    recipient: string;
    via: "approval" | "browser_upload";
    approvalId: string | null;
    status: "pending" | "approved" | "rejected" | "shared";
    note: string | null;
    requestedBy: Actor;
    at: number;
    decidedAt: number | null;
}

export interface DataroomSnapshot {
    files: DataroomFile[];
    shares: DataroomShare[];
}

export interface DataroomPreview {
    mime: string;
    kind: "image" | "pdf" | "text" | "none";
    /** Raw bytes for images and PDFs. */
    data: Uint8Array | null;
    /** Extracted text for documents, spreadsheets and plain text. */
    text: string | null;
}

export interface DataroomBridge {
    snapshot(): Promise<DataroomSnapshot>;
    upload(input: { folder: DataroomFolder; name: string; data: Uint8Array }): Promise<DataroomFile>;
    replace(input: { id: string; data: Uint8Array }): Promise<DataroomFile>;
    rename(input: { id: string; name: string }): Promise<DataroomFile>;
    move(input: { id: string; folder: DataroomFolder }): Promise<DataroomFile>;
    remove(id: string): Promise<void>;
    preview(id: string): Promise<DataroomPreview>;
    /** Decrypts a copy to a place the founder picks in a save dialog. */
    saveCopy(id: string): Promise<boolean>;
    fileDeckExport(name: string): Promise<DataroomFile>;
    requestShare(input: { id: string; recipient: string; note?: string | null }): Promise<DataroomShare>;
}
