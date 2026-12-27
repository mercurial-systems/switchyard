import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { DomainStore, payloadHash } from "../../electron/fundraising/store/domain";

const dir = mkdtempSync(join(tmpdir(), "runway-domain-"));
const path = join(dir, "runway.db");
const key = "a".repeat(64);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("DomainStore", () => {
    it("persists encrypted state, audits writes, and refuses a wrong key", async () => {
        const store = await DomainStore.open(path, key);
        const events: string[] = [];
        store.onChange((event) => events.push(event.type));
        await store.updateProfile({ name: "Acme Rollup", oneLiner: "SVM L2 for payments" }, "agent:abc123");
        await store.updateRaise({ round: "Pre-seed", targetUsd: 2_500_000, instrument: "safe" }, "founder");
        await store.upsertMetrics([{ name: "MRR", value: 12000, unit: "USD" }], "agent:abc123");
        expect(events).toEqual(["profile", "raise", "metrics"]);
        expect((await store.listAudit()).map((event) => event.action)).toEqual(["metrics.upsert", "raise.update", "profile.update"]);
        store.close();

        expect(readFileSync(path).includes("Acme Rollup")).toBe(false);
        const reopened = await DomainStore.open(path, key);
        expect((await reopened.getProfile()).name).toBe("Acme Rollup");
        expect((await reopened.getRaise()).targetUsd).toBe(2_500_000);
        reopened.close();
        await expect(DomainStore.open(path, "b".repeat(64))).rejects.toThrow();
    });

    it("rejects invalid input at the boundary", async () => {
        const store = await DomainStore.open(path, key);
        await expect(store.updateRaise({ targetUsd: -5 }, "founder")).rejects.toThrow();
        await expect(store.updateProfile({ links: [{ label: "x", url: "not a url" }] }, "founder")).rejects.toThrow();
        store.close();
    });

    it("decides approvals first-write-wins, re-hashes edits, and runs only the approved payload", async () => {
        const store = await DomainStore.open(path, key);
        const request = await store.createApproval({ kind: "test", target: "local", summary: "Test", payload: { text: "hi" }, sessionId: "abc123" }, "agent:abc123");
        expect(request.payloadHash).toBe(payloadHash({ text: "hi" }));
        const approved = await store.decideApproval(request.id, "approve", null, "founder", { text: "hello" });
        expect(approved.payloadHash).toBe(payloadHash({ text: "hello" }));
        await expect(store.decideApproval(request.id, "reject", "late", "founder")).rejects.toThrow(/already decided/);
        await expect(store.finishApproval(request.id, request.payloadHash, "succeeded", null)).rejects.toThrow(/exact payload/);
        expect((await store.finishApproval(request.id, approved.payloadHash, "succeeded", null)).status).toBe("succeeded");

        const second = await store.createApproval({ kind: "test", target: "local", summary: "Race", payload: {}, sessionId: null }, "founder");
        const results = await Promise.allSettled([store.decideApproval(second.id, "approve", null, "founder"), store.decideApproval(second.id, "reject", null, "founder")]);
        expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
        store.close();
    });
});

it("Full Access only decides fresh requests from the same verified tool session after successful work",async()=>{
    const store=await DomainStore.open(join(dir,"access.db"),key);
    const request=(sessionId:string)=>store.createApproval({sessionId,target:"test",summary:"local",kind:"test",payload:{text:"local"}},`agent:${sessionId}`);
    try{
        const old=await request("abc");
        const [own,other]=await store.withFullAccess("abc",()=>true,async()=>[await request("abc"),await request("def")] as const);
        expect((await store.getApproval(own.id))?.status).toBe("approved");
        const revoked=await store.withFullAccess("abc",()=>false,()=>request("abc"));
        for(const a of [old,other,revoked])expect((await store.getApproval(a.id))?.status).toBe("pending");
    }finally{store.close();}
});

it("fills missing profile fields live without replacing saved founder edits",async()=>{
    const store=await DomainStore.open(join(dir,"fallback.db"),key);
    try {
        await store.updateProfile({name:"Northlight"},"founder");
        store.profileDefaults=async()=>({name:"Other",oneLiner:"From company guide"});
        expect((await store.getProfile()).oneLiner).toBe("From company guide");
        await store.updateProfile({stage:"Seed"},"founder");
        expect((await store.savedProfile()).oneLiner).toBeNull();
        store.profileDefaults=async()=>({oneLiner:"Revised company guide"});
        expect(await store.getProfile()).toMatchObject({name:"Northlight",oneLiner:"Revised company guide",stage:"Seed"});
        await store.updateProfile({oneLiner:"Founder edit"},"founder");
        expect((await store.getProfile()).oneLiner).toBe("Founder edit");
    } finally {store.close()}
});
