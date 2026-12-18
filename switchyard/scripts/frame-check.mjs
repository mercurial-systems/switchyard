// Run after npm run build. Only synthetic companies are used, in a fresh Electron profile.
// node scripts/frame-check.mjs [output directory] [comma-separated routes] [stress|interact|shots|engine]
// SWITCHYARD_FRAME_APP may point to the packaged executable. Frame times are
// renderer rAF intervals, not display presentation timestamps.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import electron from "electron";
import { createWorkspace, draftOrg } from "../core/setup.mjs";

async function measure(stress) {
  const atlas = window.__atlas;
  const actors = [...document.querySelectorAll("canvas.vc-body")];
  const times = [], copies = [], work = [], stalls = [], longTasks = [];
  const observer = new PerformanceObserver(list => {
    for (const e of list.getEntries()) longTasks.push([Math.round(e.startTime), Math.round(e.duration)]);
  });
  observer.observe({type:"longtask"});
  const proto = CanvasRenderingContext2D.prototype, original = proto.drawImage;
  let count = 0, elapsed = 0;
  proto.drawImage = function (...args) {
    const start = performance.now();
    try { return original.apply(this, args); }
    finally { if (this.canvas.classList.contains("vc-body")) { count++; elapsed += performance.now() - start; } }
  };
  const frame = () => new Promise(requestAnimationFrame);
  const rect = actors[0]?.getBoundingClientRect();
  try {
    atlas?.perf();
    const start = await frame();
    count = elapsed = 0;
    let nextWrite = 100;
    const writes = [];
    let prev = start;
    for (;;) {
      const now = await frame(), t = now - start;
      if (now-prev>20) stalls.push([Math.round(now), Math.round(t), Math.round(now-prev)]);
      times.push(now - prev); prev = now;
      copies.push(count); work.push(elapsed); count = elapsed = 0;
      if (stress && t >= nextWrite) {
        writes.push(window.switchyard.append("message.posted",{channel:"townhall",text:"Frame check "+nextWrite}));
        nextWrite += 450;
      }
      if (rect) dispatchEvent(new PointerEvent("pointermove", {clientX:rect.x+120*Math.cos(t/200),clientY:rect.y+100*Math.sin(t/200)}));
      if (atlas && times.length === 1) void atlas.focus("Engineering");
      if (atlas && t > 1100 && t - times.at(-1) <= 1100) void atlas.focus("Sales");
      if (t >= 2500) break;
    }
    await Promise.all(writes);
    if (["hire","map","dept:engineering"].includes(window.__switchyard.route()) && (!actors.length || !copies.some(Boolean))) throw Error("No animated characters");
    if (window.__switchyard.route()==="atlas" && !atlas) throw Error("Atlas did not load");
    const total = times.reduce((a,b)=>a+b,0);
    const pct = (a,p) => +a.sort((x,y)=>x-y)[Math.floor(a.length*p)].toFixed(2);
    return {stalls,longTasks,writes:writes.length,frames:times.length, fps:+(1000*times.length/total).toFixed(2), p95ms:pct(times,.95), maxMs:+times.at(-1).toFixed(2),
      late:times.filter(x=>x>20).length, actors:actors.length, drawnFrames:copies.filter(Boolean).length,
      copies:copies.reduce((a,b)=>a+b,0), copyP95ms:pct(work,.95), atlas:atlas?.perf(), title:document.title};
  } finally { observer.disconnect(); proto.drawImage = original; }
}

async function interact() {
  const check = (ok,message) => {if (!ok) throw Error(message);};
  const wait = ms => new Promise(r=>setTimeout(r,ms));
  const click = async selector => {
    const el = document.querySelector(selector);
    check(el,selector);
    const {x,y} = el.getBoundingClientRect();
    for (const type of ["pointerdown","pointerup"]) el.dispatchEvent(new PointerEvent(type,{bubbles:true,clientX:x+3,clientY:y+3}));
    el.click(); await wait(350);
  };
  const key = k => dispatchEvent(new KeyboardEvent("keydown",{key:k,metaKey:true}));
  const route = window.__switchyard.route();
  if (route === "dept:engineering:tasks") {
    await window.switchyard.append("task.created",{department:"engineering",title:"Check task navigation",priority:"P2",outcome:"Open the drawer",doneCriteria:["The drawer opens"]});
    await wait(900);
    await click('[data-sy-id="task.card"]');
    check(document.querySelector(".drawer")?.innerText.includes("Check task navigation"),"drawer failed");
    key("Escape"); await wait(300);
    check(!document.querySelector(".drawer"),"drawer close failed");
    key("k"); await wait(400);
    const input = document.querySelector('input[placeholder^="Jump to"]');
    check(input,"palette did not open");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"Check task navigation");
    input.dispatchEvent(new Event("input",{bubbles:true}));
    await wait(300);
    input.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}));
    await wait(400);
    check(document.querySelector(".drawer")?.innerText.includes("Check task navigation"),"palette selection failed");
    key("Escape"); await wait(300);
  }
  if (route === "hire") {
    const canvas = document.querySelector(".hire-card canvas");
    const rect = canvas.getBoundingClientRect();
    const point = (x) => dispatchEvent(new PointerEvent("pointermove",{clientX:rect.x+x,clientY:rect.y+20}));
    point(-80); await wait(450);
    const left = canvas.toDataURL();
    point(110); await wait(450);
    check(left.length > 1000 && canvas.toDataURL() !== left,"missing character motion");
    canvas.parentElement.dispatchEvent(new PointerEvent("pointerover",{bubbles:true}));
    await wait(375);
    const turn = canvas.toDataURL();
    await wait(480);
    check(turn !== canvas.toDataURL(),"missing hover frames");
    canvas.parentElement.dispatchEvent(new PointerEvent("pointerout",{bubbles:true}));
    await click(".hire-card");
    check(document.querySelector(".hire-edit canvas"),"no talking character");
    await click(".hire-edit .quiet");
    check(!document.querySelector(".hire-edit"),"cancel failed");
    key("b"); await wait(400);
    check(document.querySelector(".side-folded"),"fold failed");
    key("b"); await wait(400);
    check(!document.querySelector(".side-folded"),"unfold failed");
    await click('[data-sy-id="rail.map"]');
    check(window.__switchyard.route()==="map","navigation failed");
  }
  if (route === "atlas") {
    await click(".atl-chip");
    check(document.querySelector(".atl-details"),"no chip details");
    await click(".atl-tools button");
    check(!document.querySelector(".atl-details"),"reset failed");
    await click(".atl-legend header");
    check(document.querySelector(".atl-legend.closed"),"legend toggle failed");
    await click(".atl-legend header");
  }
  return {route,passed:true};
}

async function portraits(ids) {
  let checked = 0;
  for (const id of ids) {
    const images = new Set();
    for (const frame of ["open","blink","talk"]) {
      const response = await fetch("/host/cast/s/"+encodeURIComponent(id)+"/"+frame+".png");
      if (!response.ok || response.headers.get("content-type")!=="image/png") throw Error("Missing portrait for "+id);
      const blob = await response.blob();
      const bitmap = await createImageBitmap(blob);
      if (bitmap.width !== 160 || bitmap.height !== 160) throw Error("Unexpected portrait size");
      bitmap.close();
      images.add(await blob.text());
      checked++;
    }
    if (images.size !== 3) throw Error("Duplicate portraits for "+id);
  }
  return {checked};
}

const temp = mkdtempSync(join(process.platform === "darwin" ? "/tmp" : tmpdir(),"switchyard-fps-"));
const home = join(temp,"company"), shots = resolve(process.argv[2] ?? ".tmp/frames");
try {
  mkdirSync(shots,{recursive:true});
  const {roster} = createWorkspace(home,draftOrg({company:"Test Company", founder:{name:"Sam"}, stage:"building", industry:"saas",what:"Build scheduling software",customers:"Local businesses",goal:"Ship a working calendar",tools:[]}));
  const mode = process.argv[4];
  const routes = process.argv[3] ?? (mode === "interact" ? "hire,atlas,dept:engineering:tasks" : mode === "engine" ? "harness" : "hire,map,dept:engineering,atlas");
  const binary = process.env.SWITCHYARD_FRAME_APP;
  const args = ["--user-data-dir="+join(temp,"profile")];
  if (!binary) args.unshift(".");
  const result = spawnSync(binary || electron, args, {
    encoding:"utf8",timeout:150000, env:{...process.env, SWITCHYARD_SMOKE:"1",SWITCHYARD_HOME:home,
      SWITCHYARD_STATE_DIR:join(temp,"record"), SWITCHYARD_SMOKE_RUNS:"",SWITCHYARD_HARNESS_HOME:join(temp,"engine"), SWITCHYARD_SMOKE_HARNESS:mode === "engine" ? "1" : "",
      SWITCHYARD_SMOKE_SHOTS:shots, SWITCHYARD_SMOKE_SIZE:"1180x780", SWITCHYARD_SMOKE_WAIT:"1600",
      SWITCHYARD_SMOKE_HARNESS_EVAL:mode === "engine" ? "("+portraits.toString()+")("+JSON.stringify(roster.agents.map(a=>a.id))+")" : "",
      SWITCHYARD_SMOKE_ROUTES:routes, SWITCHYARD_SMOKE_EVAL:mode === "shots" ? "document.body.innerText.length" :
        mode === "interact" ? "("+interact.toString()+")()" : "("+measure.toString()+")("+(mode==="stress")+")"}});
  console.log(result.stdout);
  const missingEngine = mode === "engine" && routes.split(",").includes("harness") && !result.stdout.includes('harness eval harness: {"checked":'+roster.agents.length*3+'}');
  if (missingEngine || result.status !== 0 || (result.stdout.match(/^eval /gm) ?? []).length !== routes.split(",").length || /renderer errors:|unknown route|smoke failed:|eval .*: "/.test(result.stdout)) {
    console.error(result.stderr,result.error); process.exitCode = 1;
  }
} finally {rmSync(temp,{recursive:true,force:true});}
