import { team } from "../../host";
import { z } from "zod";
import { companyProfilePatchSchema, metricInputSchema, raisePatchSchema } from "@shared/domain";
import type { DomainStore } from "../../store/domain";
import { founderFacts, type DefineTool } from "./types";

export function registerCompanyTools(tool: DefineTool, store: DomainStore): void {
    const knowledge=team?.knowledge;
    if(knowledge){
        tool("switchyard_brief","Read the current startup overview, dated fees, product catalog, departments and linked repo names. Internal reference only.",{},async()=>knowledge.brief());
        tool("switchyard_search","Search active startup company memory, decisions, work, product guide, Atlas, glossary, inventory and knowledge docs. Returns private excerpts and source references. Use short, specific terms.",{query:z.string().trim().min(3).max(180)},async({query})=>knowledge.search(query));
        tool("switchyard_source","Find literal text in tracked local source files of an explicitly task-linked repo from switchyard_brief. Read only. Cite file and line, do not infer production status.",{repo:z.string().min(1).max(91),query:z.string().trim().min(3).max(100)},async({repo,query})=>knowledge.source(repo,query));
    }
    tool("company_get_profile", "Read the founder's company profile from Switchyard (name, one-liner, sector, stage, location, traction, team, links). When connected, check switchyard_brief and switchyard_search for missing facts.", {}, async () => await store.getProfile());
    tool("company_update_profile", `Update fields of the company profile. Fields not included are unchanged; team and links replace the whole list. ${founderFacts}`, { patch: companyProfilePatchSchema }, async ({ patch }, actor) => await store.updateProfile(patch, actor));
    tool("raise_get", "Read the current raise: round, target and committed USD, instrument, valuation cap, use of funds, timeline.", {}, async () => await store.getRaise());
    tool("raise_update", `Update fields of the current raise (amounts in whole USD). ${founderFacts}`, { patch: raisePatchSchema }, async ({ patch }, actor) => await store.updateRaise(patch, actor));
    tool("metrics_get", "List the company's recorded metrics (MRR, users, growth, retention, burn, runway…).", {}, async () => await store.listMetrics());
    tool("metrics_upsert", `Create or update metrics by name. ${founderFacts}`, { metrics: z.array(metricInputSchema).min(1).max(30) }, async ({ metrics }, actor) => await store.upsertMetrics(metrics, actor));
}
