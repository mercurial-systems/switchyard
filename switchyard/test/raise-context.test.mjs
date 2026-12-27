import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm, symlink, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { contextFor } from "../electron/raise-context.cjs";
import { companyTool } from "../core/agent/company.mjs";
import { startHarnessRun, supportsAdviceOnly } from "../core/harness.mjs";
import { roleCard } from "../core/promptBlocks.mjs";
import { scratch } from "./helpers.mjs";

test("Raise role context omits desktop paths and the staff workspace's permissions", t => {
  const company = scratch();
  t.after(() => company.cleanup());
  const { roster, byId } = company.snap();
  const agent = byId.agents.get("harriet-stone");
  const role = { home: company.home, agent, roster };
  const delegated = roleCard({ ...role, includeWorkspace: false });
  assert.ok(delegated.includes(agent.name));
  assert.ok(delegated.includes(agent.title));
  assert.ok(!delegated.includes(company.home));
  assert.doesNotMatch(delegated, /Write scope|Role folder/);
  assert.ok(roleCard(role).includes(company.home));
});

test("Ask in Switchyard permits role-bound reads and rejects company writes and external operations", async t => {
  const company = scratch();
  t.after(() => company.cleanup());
  company.go();
  const agentId = "harriet-stone";
  const ac = new AbortController();
  const tools = companyTool(company.opts, agentId, ac.signal, { adviceOnly: true });
  assert.match(await tools.call({ args: ["whoami"] }), /harriet-stone/);
  assert.match(await tools.call({ args: ["kb", "toc"] }), /Knowledge base/);
  const before = company.snap().events.length;
  for (const args of [
    ["say", "townhall", "Unexpected message"], ["task", "create", "--title", "Unexpected"],
    ["--json", "task", "create"], ["goal", "--json", "create"], ["run", "request", agentId],
    ["browser", "open", "https://example.org/"], ["use", "service", "send"], ["fleet", "host", "pwd"],
  ]) await assert.rejects(tools.call({args}), /read-only/);
  await assert.rejects(tools.call({args: ["team", "--as=founder"]}), /Invalid/);
  assert.equal(company.snap().events.length, before);
  company.put("founder", "autonomy.paused", {note: "Stop"});
  await assert.rejects(tools.call({args: ["whoami"]}), /no longer authorized/);
});

test("advice overrides workspace access and autonomy, and honors Stop before launch", async t => {
  const company = scratch();
  t.after(() => company.cleanup());
  const agentId = "harriet-stone";
  const agent = company.snap().byId.agents.get(agentId);
  await mkdir(join(company.home, agent.dir), {recursive: true});
  const start = () => startHarnessRun({
    ...company.opts, agentId, adviceOnly: true, access: "workspace_write",
    engine: {sources: {}},
  });
  assert.equal(supportsAdviceOnly, true);
  assert.throws(start, /paused|stopped/i);
  company.go();
  const run = start();
  const result = await run.done;
  assert.match(result.summary, /Models/);
  const event = company.snap().events.find(e => e.type === "run.started" && e.data.id === run.runId);
  assert.equal(event.data.permissionMode, "read_only");
});

test("Raise refreshes company, record and tracked source within the selected startup",async t=>{
  const base=await realpath(await mkdtemp(join(tmpdir(),"raise-context-")));
  t.after(()=>rm(base,{recursive:true,force:true}));
  const home=join(base,"one"),other=join(base,"two"),repo=join(base,"shipping");
  for(const dir of [home,other])await mkdir(join(dir,"company","knowledge"),{recursive:true});
  const book=join(home,"company","COMPANY.md");
  await writeFile(book,"## What One does\nWe move freight.\n\n## Products\n| Dispatch | Freight matching |\n| Old | retired |\n## Pricing\nService fee 3%.\nAPI key: hidden\n");
  await writeFile(join(other,"company","COMPANY.md"),"## About\nOther workspace");
  await symlink(join(other,"company","COMPANY.md"),join(home,"company","knowledge","link.md"));
  const store={loadRoster:path=>({company:path===home?"One":"Two",departments:[]}),load:({home:h})=>h===home?{
    tasks:[{id:"T-1",title:"Improve routing",repos:["shipping","../other"]}],
    lessons:[{id:"L-1",status:"active",scope:"company",text:"Air freight is seasonal."},{id:"L-2",status:"active",scope:"person",text:"Private freight note."}]
  }:{}};
  const reader=h=>contextFor({home:h,loc:{home:h}},store,{WORK_ROOT:base,CODE_ROOT:base});
  const one=reader(home), two=reader(other);
  const b=await one.brief("air freight");
  assert.equal(b.overview,"We move freight.");
  assert.deepEqual(b.repositories,["shipping"]);
  assert.deepEqual(b.products,["Dispatch — Freight matching"]);
  assert.match(b.fees.join(" "),/3%/);
  assert.ok(b.evidence.some(x=>x.source==="L-1"));
  assert.doesNotMatch(JSON.stringify(b),/Private|hidden|Other workspace/);
  assert.deepEqual(await one.search("Other workspace"),[]);
  await writeFile(book,"## Overview\nWe deliver by sea.");
  assert.equal((await one.brief()).overview,"We deliver by sea.");
  assert.equal((await two.brief()).overview,"Other workspace");
  await mkdir(repo);
  const git=(...args)=>execFileSync("git",args,{cwd:repo});
  git("init","-q");
  await writeFile(join(repo,"fee.ts"),"export const shippingFee = 42;");
  await writeFile(join(repo,"private.ts"),"const shippingFee = 900;");
  await writeFile(join(repo,"draft.ts"),"const shippingFee = 101;");
  git("add","fee.ts","private.ts");
  const result=await one.source("shipping","shippingFee");
  assert.deepEqual(result.hits,[{source:"shipping/fee.ts:1",text:"export const shippingFee = 42;"}]);
  await assert.rejects(two.source("shipping","shippingFee"),/linked/);
  await assert.rejects(one.source("../other","shippingFee"),/linked/);
});
