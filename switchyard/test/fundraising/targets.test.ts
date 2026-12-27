import { test, expect } from "vitest";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DomainStore } from "../../electron/fundraising/store/domain";
import { GraphDomain } from "../../electron/fundraising/store/graph";
import { importTargets } from "../../electron/fundraising/store/import-targets";

test("new companies start empty, local imports are atomic, private and isolated", async () => {
    const dir = mkdtempSync(join(tmpdir(), "raise-import-"));
    const path = join(dir, "first.db");
    const a = await DomainStore.open(path, "a".repeat(64));
    const b = await DomainStore.open(join(dir, "second.db"), "b".repeat(64));
    try {
        const id = "abc123";
        const source = { kind:"import", evidence:"Test", confidence:null, retrievedAt:null, sourceUrl:null };
        const node = { id, name:"Synthetic sample target", kind:"firm", facts:{}, source, since:null, createdAt:1, updatedAt:1 };
        const list = { id:"sample", name:"Test group", description:null, members:[{id,note:null,addedAt:2}], createdAt:1 };
        const json = JSON.stringify({nodes:[node],lists:[list]});
        const graph = new GraphDomain(a);
        expect((await graph.snapshot()).nodes).toHaveLength(0);
        await expect(importTargets(a,JSON.stringify({nodes:[],lists:[list]}))).rejects.toThrow("missing");
        expect((await graph.snapshot()).lists).toHaveLength(0);
        await expect(importTargets(a,json)).resolves.toEqual({nodes:1,lists:1});
        await expect(importTargets(a,json)).rejects.toThrow("already exist");
        expect((await graph.snapshot()).nodes).toHaveLength(1);
        expect((await new GraphDomain(b).snapshot()).lists).toHaveLength(0);
        expect(readFileSync(path).includes(node.name)).toBe(false);
    } finally {
        a.close(); b.close(); rmSync(dir,{recursive:true,force:true});
    }
});
