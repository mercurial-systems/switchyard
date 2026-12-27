import { hostIpc as ipcMain } from "../host";

import { z } from "zod";
import { answerValueSchema, outcomeSchema } from "@shared/applications";
import type { DomainStore } from "../store/domain";
import { applicationsSnapshot, deleteApplication, founderAnswer, setOutcome } from "./applications";

const id = z.string().regex(/^[a-f0-9]{16}$/);

export function registerApplicationsIpc(store: () => Promise<DomainStore>): void {
    ipcMain.handle("applications.snapshot", async () => await applicationsSnapshot(await store()));
    ipcMain.handle("applications.setAnswer", async (_event, value) => {
        const input = z.object({ id, key: z.string().max(200), value: answerValueSchema }).parse(value);
        return await founderAnswer(await store(), input.id, input.key, input.value);
    });
    ipcMain.handle("applications.setOutcome", async (_event, value) => {
        const input = z.object({ id, outcome: outcomeSchema, note: z.string().max(1000).nullable().optional() }).parse(value);
        return await setOutcome(await store(), input.id, input.outcome, input.note ?? null, "founder");
    });
    ipcMain.handle("applications.remove", async (_event, value) => await deleteApplication(await store(), id.parse(value)));
}
