import { _electron, expect } from "@playwright/test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { createWorkspace, draftOrg } from "../core/setup.mjs";

// Use a disposable packaged app profile. Smoke mode intentionally locks startup selection.
const binary=process.env.SWITCHYARD_FRAME_APP;
if (!binary) throw Error("Set SWITCHYARD_FRAME_APP to the packaged executable");
if (process.env.SWITCHYARD_HOME || process.env.SWITCHYARD_STATE_DIR || process.env.SWITCHYARD_SMOKE) {
  throw Error("Run with no startup or smoke overrides");
}
// On macOS the same scratch directory can be returned under /var and /private/var.
const temp=realpathSync(mkdtempSync(join(tmpdir(),"switchyard-isolation-"))), data=join(temp,"profile");
const homes=["Northlight","Southlight"].map(company=>{
  const home=join(temp,company);
  createWorkspace(home,draftOrg({company,founder:{name:"Sam"},stage:"building",industry:"saas",what:"Scheduling software",customers:"Local businesses",goal:"Ship a calendar",tools:[]}));
  return home;
});
mkdirSync(data);
writeFileSync(join(data,"home.json"),JSON.stringify({home:homes[0],recent:homes}));
let app;
try {
  app=await _electron.launch({executablePath:binary,args:["--user-data-dir="+data],env:{
    ...process.env,SWITCHYARD_DEV_URL:"",SWITCHYARD_DIST:"",
    SWITCHYARD_HARNESS_HOME:join(temp,"engine"),SWITCHYARD_WORK_ROOT:join(temp,"work")
  }});
  const win=await app.firstWindow();
  win.setDefaultTimeout(20000);
  expect(realpathSync(await app.evaluate(({app})=>app.getPath("userData")))).toBe(data);
  const rail=win.locator('[data-sy-id="rail.raise"]');
  await expect(rail).toBeVisible({timeout:20000});
  const current=()=>win.evaluate(async()=>(await window.switchyard.info()).home);
  const decks=()=>win.evaluate(async()=>(await window.runway.deckList()).map(d=>d.title));
  const seen=new Set();
  for (const home of [...homes,...homes]) {
    if (await current()!==home) {
      // Switching starts a document reload behind the veil. Do not query the
      // newly selected startup from the previous startup's renderer.
      await Promise.all([
        win.waitForEvent("domcontentloaded"),
        win.evaluate(dir=>window.switchyard.archive("open",dir),home),
      ]);
      await win.locator(".sy-veil").waitFor({state:"detached"});
    }
    expect(await current()).toBe(home);
    const company=basename(home);
    await rail.click();
    await expect(win.locator("main.stage .fundraising [data-page]")).toBeVisible({timeout:20000});
    await expect(rail).toBeInViewport();
    await expect(win.locator(".bar .bar-here")).toContainText(company);
    expect(await win.evaluate(async()=>(await window.runway.domainSnapshot()).profile.name)).toBe(company);
    expect(await win.evaluate(async()=>(await window.runway.graph.snapshot()).lists)).toEqual([]);
    const title=company+" only";
    if (!seen.has(home)) {
      expect(await decks()).toEqual([]);
      await win.evaluate(title=>window.runway.deckCreate({title,templateId:"general"}),title);
      seen.add(home);
    }
    expect(await decks()).toEqual([title]);
    expect(await win.evaluate(async()=>(await window.switchyard.raiseSummary()).decks)).toBe(1);
    expect(await win.evaluate(()=>window.__switchyardErrors)).toEqual([]);
    console.log("Verified workspace isolation for",company);
  }
} finally {
  await app?.close();
  rmSync(temp,{recursive:true,force:true});
}
