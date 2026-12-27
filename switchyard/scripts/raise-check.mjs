import { _electron, expect } from "@playwright/test";
import { readFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join,resolve } from "node:path";
import { tmpdir } from "node:os";
import { createWorkspace,draftOrg } from "../core/setup.mjs";
import electron from "electron";
import { createServer } from "node:http";
import { append,load } from "../core/store.mjs";
import assert from "node:assert/strict";
const temp=mkdtempSync(join(tmpdir(),"switchyard-raise-")), home=join(temp,"company"), data=join(temp,"p");
const binary=process.env.SWITCHYARD_FRAME_APP;
const cwd=resolve(import.meta.dirname, "..");
const mock=join(cwd,"test/fundraising-e2e");
createWorkspace(home,draftOrg({company:"Northlight",founder:{name:"Sam"},stage:"building",industry:"saas",what:"Scheduling software",customers:"Local businesses",goal:"Ship a calendar",tools:[]}));
append({actor:"founder",type:"autonomy.resumed",data:{note:"Synthetic Raise checks"}},{home,stateDir:join(temp,"record")});
const loc={home,stateDir:join(temp,"record")};
for (const [key,value] of Object.entries({provider:"local",codingProvider:"local",diskFloorGb:0})) {
  append({actor:"founder",type:"settings.updated",data:{key,value}},loc);
}
for (const agent of load(loc).roster.agents) mkdirSync(join(home,agent.dir),{recursive:true});
const guide=join(home,"company","COMPANY.md");
const updateGuide=rate=>writeFileSync(guide,"## About\nNorthlight schedules local services.\n\n## Products and services\n| Product | Description |\n| --- | --- |\n| Daybook | Booking calendar |\n\n## Fees\nBooking fee "+rate+"%.");
updateGuide(2);
// Real network stack, deterministic local model. Check the native loop can
// inspect the very same deck created by the installed ACP fixture.
const requests=[];
const api=createServer(async (req,res)=>{
  let body=""; for await (const chunk of req) body+=chunk;
  const request=JSON.parse(body);
  requests.push(request);
  const message=requests.length===1
    ? {tool_calls:[{id:"read",type:"function",function:{name:"deck_list",arguments:"{}"}}]}
    : {content:requests.length === 2 ? "Found the Spring deck." : "Review the milestones."};
  res.end(JSON.stringify({choices:[{message,finish_reason:message.tool_calls?"tool_calls":"stop"}],usage:{prompt_tokens:120,completion_tokens:16}}));
});
await new Promise(resolve=>api.listen(0,"127.0.0.1",resolve));
const models=join(data,"models");
mkdirSync(models,{recursive:true});
writeFileSync(join(models,"models.json"), JSON.stringify({sources:{
  local:{kind:"key",id:"local",keyless:true,baseUrl:"http://127.0.0.1:"+api.address().port+"/v1",models:["fixture"]},
  gemini:{
  kind:"agent", id:"gemini", command:process.execPath,
  args:[join(mock,"mock-agent.mjs"),join(temp,"agent.log")],models:["scripted"]
}}}));
let app, warnings="";
try {
  app=await _electron.launch({cwd,executablePath:binary || electron,args:[...binary?[]:[cwd],"--user-data-dir="+data],env:{...process.env,SWITCHYARD_DEV_URL:"",SWITCHYARD_DIST:"",SWITCHYARD_HOME:home,SWITCHYARD_STATE_DIR:join(temp,"record"),SWITCHYARD_HARNESS_HOME:join(temp,"engine"),SWITCHYARD_SMOKE:"1",SWITCHYARD_SMOKE_ROUTES:"home",SWITCHYARD_SMOKE_WAIT:"180000",SWITCHYARD_SMOKE_SHOTS:temp,SWITCHYARD_SMOKE_RUNS:"1"}});
  app.process().stderr.on("data",b=>{warnings+=b;console.log(b.toString().slice(0,400))});
  const win=await app.firstWindow();
  win.setDefaultTimeout(18000);
  const rail=win.locator('[data-sy-id="rail.raise"]');
  const root=win.locator("main.stage .fundraising");
  const capture=async name=>{
    if (!process.env.SY_PREVIEW) return;
    await win.screenshot({path:join(process.env.SY_PREVIEW,name+".png")});
  };
  // Require one shared document. The original sidebar and bar should still
  // be interactive after opening Raise, switching tools and returning Home.
  const sidebar=await win.locator("aside.side").elementHandle();
  const shell=async page=>{
    await expect(root.locator('[data-page="'+page+'"]')).toBeVisible({timeout:25000});
    await expect(rail).toBeInViewport();
    await expect(rail).toHaveClass(/\bactive\b/);
    await expect(win.locator(".bar .bar-here")).toContainText("Raise");
    await expect(win.locator(".bar .stop-ctl")).toBeVisible();
    assert.ok(await sidebar.evaluate(el=>el.isConnected && el.getAttribute("aria-hidden")==="false"));
    assert.equal(app.windows().length,1);
  };
  const visit=async page=>{
    await root.locator('[data-raise-tab="'+page+'"]').click();
    await shell(page);
    assert.equal(await win.evaluate(()=>window.__switchyard.route()),"raise:"+page);
  };
  await rail.click();
  await shell("home");
  await expect.poll(()=>win.evaluate(async()=>(await window.runway.domainSnapshot()).profile.name),{timeout:15000}).toBe("Northlight");
  console.log("Raise and Northlight linked inside the existing shell");
  await expect.poll(()=>win.evaluate(async()=>(await window.runway.bootstrap()).daemon.state),{timeout:45000}).toBe("ready");

  const prompt=root.locator(".raise-prompt");
  const member=prompt.locator(".yard-member");
  await member.click();
  const picker=win.locator(".yard-picker:popover-open");
  await expect(picker.getByRole("option").nth(1)).toBeVisible();
  await expect(picker.locator(".vc-body").nth(1)).toBeVisible();
  const frames=await win.evaluate(async()=>{
    const canvas=document.querySelector(".yard-picker:popover-open canvas.vc-body");
    if(!canvas||matchMedia("(prefers-reduced-motion: reduce)").matches)return null;
    const proto=CanvasRenderingContext2D.prototype,original=proto.drawImage;
    let draws=0;
    proto.drawImage=function(...args){if(this.canvas===canvas)draws++;return original.apply(this,args)};
    try {
      const times=[];
      for(let i=0;i<121;i++)times.push(await new Promise(requestAnimationFrame));
      const duration=(times.at(-1)-times[0])/1000;
      return {fps:120/duration,characterFps:draws/duration};
    } finally {proto.drawImage=original}
  });
  console.log("Roster frame sample",frames);
  if(frames)assert.ok(frames.characterFps>0);
  await capture("team-menu");
  await win.keyboard.press("ArrowDown");
  await win.keyboard.press("Enter");
  await expect(member).toHaveAttribute("value",/.+/);
  const agent=prompt.locator('select[aria-label="Agent"]');
  await expect(agent).toHaveCSS("appearance","base-select");
  await agent.click();
  await capture("agent-menu");
  await win.keyboard.press("Escape");
  await capture("raise");

  await win.evaluate(()=>{
    window.__work=[];
    window.switchyard.onRaiseActivity(e=>window.__work.push(e.tab));
    new MutationObserver(()=>{
      if (document.querySelector("[data-agent-cursor]")) window.__sawCursor=true;
    }).observe(document.body,{childList:true,subtree:true});
  });
  const sheet=win.locator(".team-sheet[open]");
  await root.locator(".team-open").click();
  await sheet.locator(".yard-member").click();
  const searchName=await picker.locator("[role=option] b").nth(1).innerText();
  await capture("ask-menu");
  await picker.getByRole("combobox").fill(searchName);
  await expect(picker.getByRole("option")).toHaveCount(1);
  await win.keyboard.press("Enter");
  await expect(sheet.locator(".yard-name")).toHaveText(searchName);
  const memberId=await sheet.locator(".yard-member").getAttribute("value");
  assert.ok(memberId);
  const draft="The plan is approved. Execute it now and build the seed deck.";
  await sheet.getByRole("textbox").fill(draft);
  await sheet.getByRole("button",{name:"Work in Raise"}).click();
  await expect(member).toHaveAttribute("value",memberId);
  await expect(prompt.locator("textarea")).toHaveValue(draft);

  // Verify the actual lazy-loaded page content, not just a changed route.
  const screens={
    overview:".overview-title",company:'[aria-label="Committed toward target"]',
    graph:'text="Investor Graph"',pipeline:'text="Pipeline"',
    applications:'text="Find programs"',dataroom:'[aria-label="Folders"]',
    approvals:'text="Nothing waiting"',browser:"[data-browser-status]",
    settings:'[aria-label="Settings sections"]',deck:".studio-home"
  };
  for (const [page,selector] of Object.entries(screens)) {
    await visit(page);
    await expect(root.locator("[data-page]").locator(selector).first()).toBeVisible({timeout:12000});
    await capture(page==="deck"?"studio":page);
  }
  // Both asset origins must work in the first document, including in an
  // installed copy. The print route has an independent protocol session.
  const preview=await win.evaluate(async()=>{
    const template=await fetch("presenton://assets/templates/general/template.json");
    const icon=new Image();
    icon.src="presenton://icons/bold/target-bold.svg";
    await icon.decode();
    return {template:(await template.json()).id,icon:icon.naturalWidth};
  });
  assert.equal(preview.template,"general");
  assert.ok(preview.icon>0);
  const spring=await win.evaluate(()=>window.runway.deckCreate({title:"Spring",templateId:"general"}));
  assert.ok(spring.deckId);
  assert.equal(await win.evaluate(async()=>(await window.runway.graph.snapshot()).lists.length),0);

  // Switch tools without losing the selected teammate or the unsent draft.
  await visit("home");
  await expect(member).toHaveAttribute("value",memberId);
  await expect(prompt.locator("textarea")).toHaveValue(draft);
  await agent.selectOption("gemini");
  await prompt.getByRole("button",{name:"Send prompt"}).click();
  const generated=()=>win.evaluate(async()=>(await window.runway.deckList()).find(d=>d.slideCount===4)?.id);
  await expect.poll(generated,{timeout:35000}).toBeTruthy();
  const deckId=await generated();
  const activity=await win.evaluate(()=>window.__work);
  console.log("ACP generated four slides",activity);
  assert.ok(activity.includes("deck"));
  assert.ok(await win.evaluate(()=>window.__sawCursor));
  await expect(win.locator("[data-agent-cursor]")).toHaveCount(0,{timeout:15000});
  for(const format of ["pdf","pptx"]){
    const file=await win.evaluate(({deckId,format})=>window.runway.deckExport(deckId,format),{deckId,format});
    assert.equal(file.format,format);
    assert.ok(file.bytes>0);
    console.log("exported",format);
  }
  await visit("console");
  await expect(root.getByRole("button",{name:"Session context"})).toBeVisible();
  await capture("console");
  await visit("deck");
  await root.locator("[data-raise-sessions]").click();
  const recent=win.locator("[data-session-list] button");
  await expect(recent).toHaveCount(1);
  await win.getByRole("textbox",{name:"Find a conversation"}).fill("gemini");
  await capture("recent");
  await recent.click();
  await shell("console");
  // Cmd/Ctrl+K must still open Switchyard's global search with Raise on screen.
  await win.keyboard.press("ControlOrMeta+k");
  const search=win.getByPlaceholder("Jump to an agent, department, space or task…");
  await expect(search).toBeVisible();
  await search.fill("Pitch decks");
  await search.press("Enter");
  await shell("deck");

  // Confirm an unassigned agent gets refreshed company evidence in the same conversation.
  const start=agentId=>win.evaluate(async id=>(await window.runway.createSession({agentId:id})).summary.id,agentId);
  const send=(sessionId,text)=>win.evaluate(input=>window.runway.sendMessage(input),{sessionId,text,delivery:"queue",autonomy:"ask-external"});
  const sid=await start("gemini");
  for(const rate of [2,3]){
    updateGuide(rate);
    await send(sid,"What does Northlight do now?");
    await expect.poll(()=>{
      const rows=readFileSync(join(temp,"agent.log"),"utf8").trim().split("\n").map(line=>JSON.parse(line));
      const prompt=rows.filter(x=>x.type==="prompt"&&x.input.includes("What does Northlight")).at(-1);
      return prompt?.raw.includes("Daybook")&&prompt.raw.includes("Booking fee "+rate+"%");
    },{timeout:25000}).toBe(true);
    await expect.poll(()=>win.evaluate(async id=>(await window.runway.getSession(id)).summary.status,sid),{timeout:20000}).toBe("idle");
  }
  console.log("Switchyard context refreshed on follow-up");
  const native=await start("switchyard");
  const latest=()=>win.evaluate(async id=>(await window.runway.getSession(id)).messages.at(-1)?.blocks.at(-1)?.text,native);
  await send(native,"List the existing decks.");
  await expect.poll(latest,{timeout:12000}).toBe("Found the Spring deck.");
  assert.equal(requests.length,2);
  assert.ok(requests[0].messages.some(m=>m.content.includes("Northlight")));
  assert.ok(requests[0].tools.some(t=>t.function.name==="deck_list"));
  assert.ok(!requests[0].tools.some(t=>t.function.name==="edit_file"));
  assert.ok(requests[1].messages.some(m=>m.role==="tool" && m.content.includes("Spring")));
  console.log("Switchyard native loop read the deck through Raise tools");
  const askTeam=()=>win.evaluate(agentId=>window.yard.ask({agentId,question:"What should I review?",tab:"deck"}),memberId);
  assert.equal(await askTeam(),"Review the milestones.");
  assert.equal(requests.length,3);
  assert.ok(requests[2].tools.some(t=>t.function.name==="switchyard"));
  assert.ok(!requests[2].tools.some(t=>t.function.name==="edit_file"));
  console.log("Ask team completed in the read-only Harness");
  await win.locator(".bar .stop-all").click();
  await expect(win.locator(".bar .resume")).toBeVisible();
  await assert.rejects(askTeam(), /stopped|paused/i);
  await send(native,"List the existing decks.");
  await expect.poll(latest).toMatch(/stopped/i);
  assert.equal(requests.length,3);
  console.log("Company Stop All prevented further model requests");

  await win.locator('[data-sy-id="rail.home"]').click();
  await expect(root).not.toBeVisible();
  await win.locator('[data-sy-id="rail.ceo"]').click();
  await win.locator('.raise-brief [data-sy-id="raise.deck"]').click();
  await shell("deck");
  assert.equal(await win.evaluate(async()=>(await window.runway.deckList()).length),2);
  assert.equal(await win.evaluate(async()=>(await window.switchyard.raiseSummary()).decks),2);
  assert.deepEqual(await win.evaluate(()=>window.__switchyardErrors),[]);
  console.log("Shared navigation, Founder’s Office deep link and persistence passed");
} catch(e) {
  if (app) {
    const win=app.windows()[0];
    console.error(await win?.evaluate(()=>({route:window.__switchyard?.route(),errors:window.__switchyardErrors,alerts:[...document.querySelectorAll('[role=alert]')].map(el=>el.innerText.slice(0,256))})).catch(()=>null));
    if (win && process.env.SY_PREVIEW) await win.screenshot({path:join(process.env.SY_PREVIEW,"failure.png")}).catch(()=>{});
  }
  throw e;
} finally {
  api.close(); api.closeAllConnections();
  await app?.close();
  rmSync(temp,{recursive:true,force:true});
}
assert.doesNotMatch(warnings,/unhandledRejection|uncaughtException|renderer errors/);
