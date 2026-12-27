import { hostIpc as ipcMain } from "./host";

import { z } from "zod";
import { interactionKindSchema, nextStepSchema, stageSchema, viaSchema } from "@shared/pipeline";
import type { DomainStore } from "./store/domain";
import { addCard, logInteraction, moveCard, pipelineSnapshot, updateCard } from "./pipeline/pipeline";
import { markSent, requestSend, saveDraft } from "./pipeline/outreach";

const id = z.string().min(1).max(64);
const amount = z.number().nonnegative().max(1e13).nullable();

/** Founder-side pipeline and outreach IPC: the same domain actions the agent's tools call. */
export function registerPipelineIpc(store: () => Promise<DomainStore>): void {
    ipcMain.handle("pipeline.snapshot", async () => await pipelineSnapshot(await store()));
    ipcMain.handle("pipeline.add", async (_event, value) => {
        const input = z.object({ investorId: id, stage: stageSchema.default("researching") }).parse(value);
        return await addCard(await store(), input.investorId, input.stage, "founder");
    });
    ipcMain.handle("pipeline.move", async (_event, value) => await moveCard(await store(), z.object({ id, stage: stageSchema, amountUsd: amount.optional() }).parse(value), "founder"));
    ipcMain.handle("pipeline.update", async (_event, value) => await updateCard(await store(), z.object({ id, owner: z.string().max(120).nullable().optional(), amountUsd: amount.optional(), nextStep: nextStepSchema.nullable().optional() }).parse(value), "founder"));
    ipcMain.handle("pipeline.log", async (_event, value) => await logInteraction(await store(), z.object({ id, kind: interactionKindSchema, text: z.string().trim().min(1).max(4000) }).parse(value), "founder"));
    ipcMain.handle("outreach.save", async (_event, value) => await saveDraft(await store(), value as never, "founder"));
    ipcMain.handle("outreach.requestSend", async (_event, value) => {
        const input = z.object({ draftId: id, via: viaSchema.optional() }).parse(value);
        return (await requestSend(await store(), input, "founder", null)).draft;
    });
    ipcMain.handle("outreach.markSent", async (_event, value) => await markSent(await store(), id.parse(value)));
}
