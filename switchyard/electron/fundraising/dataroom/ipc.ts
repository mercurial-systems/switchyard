import { hostIpc as ipcMain } from "../host";
import { BrowserWindow, dialog } from "electron";
import { writeFile } from "node:fs/promises";
import { z } from "zod";
import { dataroomFolderSchema } from "@shared/dataroom";
import { audit, type DomainStore } from "../store/domain";
import { addFile, dataroomHost, dataroomSnapshot, deleteFile, moveFile, previewFile, readBytes, renameFile, replaceFile, requestShare, vaultOf } from "./dataroom";

const id = z.string().regex(/^[a-f0-9]{16}$/);
const bytes = z.instanceof(Uint8Array);

export function registerDataroomIpc(store: () => Promise<DomainStore>): void {
    ipcMain.handle("dataroom.snapshot", async () => await dataroomSnapshot(await store()));
    ipcMain.handle("dataroom.upload", async (_event, value) => {
        const input = z.object({ folder: dataroomFolderSchema, name: z.string(), data: bytes }).parse(value);
        return await addFile(await store(), vaultOf(), { folder: input.folder, name: input.name, bytes: input.data, origin: "founder" }, "founder");
    });
    ipcMain.handle("dataroom.replace", async (_event, value) => {
        const input = z.object({ id, data: bytes }).parse(value);
        return await replaceFile(await store(), vaultOf(), input.id, input.data, "founder");
    });
    ipcMain.handle("dataroom.rename", async (_event, value) => {
        const input = z.object({ id, name: z.string() }).parse(value);
        return await renameFile(await store(), input.id, input.name, "founder");
    });
    ipcMain.handle("dataroom.move", async (_event, value) => {
        const input = z.object({ id, folder: dataroomFolderSchema }).parse(value);
        return await moveFile(await store(), input.id, input.folder, "founder");
    });
    ipcMain.handle("dataroom.remove", async (_event, value) => await deleteFile(await store(), vaultOf(), id.parse(value)));
    ipcMain.handle("dataroom.preview", async (_event, value) => await previewFile(await store(), vaultOf(), id.parse(value)));
    ipcMain.handle("dataroom.saveCopy", async (event, value) => {
        const domain = await store();
        const { file, version, bytes: data } = await readBytes(domain, vaultOf(), id.parse(value));
        const window = BrowserWindow.fromWebContents(event.sender);
        const options = { defaultPath: file.name, title: "Save a decrypted copy" };
        const choice = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options);
        if (choice.canceled || !choice.filePath) return false;
        await writeFile(choice.filePath, data);
        await domain.transaction((tx) => audit(tx, "founder", "dataroom.save_copy", `dataroom:${file.id}`, { version, path: choice.filePath }));
        return true;
    });
    ipcMain.handle("dataroom.fileDeckExport", async (_event, value) => {
        if (!dataroomHost.readExport) throw new Error("Deck exports are not available.");
        const name = z.string().max(200).parse(value);
        return await addFile(await store(), vaultOf(), { folder: "Deck", name, bytes: await dataroomHost.readExport(name), origin: "deck_export" }, "founder");
    });
    ipcMain.handle("dataroom.requestShare", async (_event, value) => {
        const input = z.object({ id, recipient: z.string(), note: z.string().max(1000).nullable().optional() }).parse(value);
        return await requestShare(await store(), { fileId: input.id, recipient: input.recipient, note: input.note ?? null }, "founder", null);
    });
}
