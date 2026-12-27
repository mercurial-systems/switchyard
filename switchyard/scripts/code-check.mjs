// Real Electron, renderer, Code service and file operations. Only the native
// chooser and the model responses are scripted. No account or API key needed.
import { _electron, expect as check } from "@playwright/test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { devNull, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import electron from "electron";
import { createWorkspace, draftOrg } from "../core/setup.mjs";
import { append } from "../core/store.mjs";

const expect = check.configure({ timeout: 20_000 });
const cwd = resolve(import.meta.dirname, "..");
const binary = process.env.SWITCHYARD_FRAME_APP;
if (binary ? !existsSync(binary) : !existsSync(join(cwd, "dist/index.html"))) {
  throw Error("Build Switchyard before running the Code check.");
}
const temp = realpathSync(mkdtempSync(join(tmpdir(), "switchyard-code-")));
const loc = { home: join(temp, "company"), stateDir: join(temp, "state") };
const profile = join(temp, "profile");
const gitRoot = join(temp, "workspace");
const project = process.env.SY_SWARM_CHECK ? join(gitRoot, "calendar") : join(temp, "calendar");
const path = "src/card.js";
const filename = join(project, path);
const first = "Update the card title, then check the JavaScript.";
const reply = "Updated the calendar card and checked the syntax.";
const model = "local-code-fixture";
const evidence = Array.from({length:9}, (_,i)=>"evidence-"+i+".txt");
const hiddenFact = "unique-prefix release window 19:37 UTC";
const recovered = "I recovered the original release window.";
const requests = [];
const api = createServer(async (req, res) => {
  if (req.method==="GET") {
    if(req.url==="/project/art.png") {
      res.writeHead(200,{"content-type":"image/png"});
      return res.end(readFileSync("build/icon.png"));
    }
    if(req.url==="/fruit.svg"){
      res.writeHead(200,{"content-type":"image/svg+xml"});
      return res.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="15" fill="orange"/></svg>');
    }
    res.setHeader("content-type","text/html");
    if(req.headers.host.startsWith("localhost:")) return res.end('<title>Demo</title><meta property="og:title" content="Tangerine UI"><meta property="og:description" content="Live components"><link rel="icon" href="/fruit.svg">');
    if(req.url==="/project/studio") return res.end('<title>Site</title><meta content="Studio &amp; Sound" property="og:title"><meta property="og:image" content="art.png">');
    res.end('<!doctype html><a href="/second">Next</a><p>Local site</p>');
    return;
  }
  let body = "";
  for await (const chunk of req) body += chunk;
  const n = requests.push(JSON.parse(body));
  const tool = (name, args) => ({
    tool_calls: [{ id: "call_" + n, type: "function", function: { name, arguments: JSON.stringify(args) } }],
  });
  const message = [
    tool("read_file", { path }),
    tool("ask_founder", { question: "What should the heading say?" }),
    tool("edit_file", { path, before: '"Draft"', after: '"Today"' }),
    tool("check_syntax", { path }),
    { content: reply },
    { content: "**http://localhost:"+api.address().port+"/**\n\nThis is the address from when I started the app earlier." },
    null, // The interrupted request.
    tool("run_command", { command: "echo command-ok > checked.txt" }),
    { content: "Command finished.\n\n**Open <http://127.0.0.1:"+api.address().port+"/project/studio>**" },
    tool("edit_file", { path:"index.html", before:"", after:
      '<!doctype html><meta name="viewport" content="width=device-width"><style>main{width:800px}</style><main><h1>Northlight</h1></main>' }),
    { content: "Initial layout." },
    tool("read_file", { path:"index.html" }),
    tool("edit_file", { path:"index.html", before:"width:800px", after:"max-width:800px" }),
    { content: "I fixed the mobile overflow." },
    { content: "The calendar has one card." },
    null, // Stop this side conversation from Background tasks.
    ...evidence.map(path=>tool("read_file",{path})),
    tool("recall_context",{query:"unique-prefix"}),
    { content: recovered },
    { content: "Reviewed the interrupted conversation." },
  ][n - 1];
  if (!message) return; // Leave a turn pending until the founder clicks Stop.
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify({
    choices: [{ message, finish_reason: message.tool_calls ? "tool_calls" : "stop" }],
    usage: { prompt_tokens: 150, completion_tokens: 23 },
  }));
});

let app;
try {
  createWorkspace(loc.home, draftOrg({
    company: "Northlight", founder: { name: "Sam" }, stage: "building", industry: "saas",
    what: "Calendar software", customers: "Local businesses", goal: "Ship the calendar", tools: [],
  }));
  for (const [key, value] of Object.entries({ provider: "local", codingProvider: "local", diskFloorGb: 4000, ...(process.env.SY_SWARM_CHECK ? {maxConcurrentRuns:1,runTokenCap:10000,runMinutes:1}: {}) })) {
    append({ actor: "founder", type: "settings.updated", data: { key, value } }, loc);
  }
  append({ actor: "founder", type: "autonomy.resumed", data: { note: "Temporary Code check" } }, loc);
  mkdirSync(join(project, "src"), { recursive: true });
  execFileSync("git", ["init", "--quiet"], {
    cwd: process.env.SY_SWARM_CHECK ? gitRoot : project, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
      GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: devNull },
  });
  writeFileSync(filename, 'export const heading = "Draft";\n');
  writeFileSync(join(project, ".env"), "HIDDEN_FIXTURE=not-for-the-model\n");
  await new Promise((ok, fail) => api.once("error", fail).listen(0, "127.0.0.1", ok));
  mkdirSync(join(profile, "models"), { recursive: true });
  // An installed ACP program for the scratch profile, with local text replies only.
  const fixture = join(temp,"local-agent.cjs");
  writeFileSync(fixture,String.raw`
    const sessionId = "fixture";
    let selectedEffort;
    const send = msg=>console.log(JSON.stringify({jsonrpc:"2.0",...msg}));
    // Only fixture-plus offers thinking levels, as with real agents.
    const effort = currentValue=>[{id:"effort",category:"thought_level",type:"select",name:"Effort",currentValue,
      options:["low","medium","high"].map(value=>({value,name:value}))}];
    require("node:readline").createInterface({input:process.stdin}).on("line",async line=>{
      const {id,method,params}=JSON.parse(line);
      if (method==="initialize") send({id,result:{protocolVersion:1,agentCapabilities:{loadSession:true,sessionCapabilities:{list:{}},promptCapabilities:{image:true}}}});
      if (method==="session/list") send({id,result:params.cursor?{sessions:[{sessionId,cwd:${JSON.stringify(project)},title:"Calendar handoff",updatedAt:new Date().toISOString()}]}:{sessions:[],nextCursor:"second"}});
      if (method==="session/load") {
        const emit=update=>send({method:"session/update",params:{sessionId,update}});
        emit({sessionUpdate:"user_message_chunk",content:{type:"text",text:"Earlier calendar brief ".repeat(400)+"distant meridian"}});
        for(let i=0;i<34;i++){
          emit({sessionUpdate:"agent_message_chunk",timestamp:"2025-04-03T10:00:00Z",content:{type:"text",text:"Calendar revision "+i+" failed verification in calendar.ts. Remaining work was reported."}});
          emit({sessionUpdate:"tool_call",title:"Recorded "+i,toolCallId:"record"+i,status:"completed",rawOutput:"activity"});
        }
        for(let i=0;i<540;i++)emit({sessionUpdate:"tool_call",title:"Imported step "+i,toolCallId:"synthetic"+i,status:"completed",rawOutput:"private activity"});
        emit({sessionUpdate:"user_message_chunk",content:{type:"text",text:"Polish the calendar"}});
        emit({sessionUpdate:"tool_call",title:"Calendar tests",toolCallId:"old",status:"completed",rawOutput:"Checks completed"});
        for(const text of ["Week view ","is ready."]) emit({sessionUpdate:"agent_message_chunk",content:{type:"text",text}});
        send({id,result:{}});
      }
      if (method==="session/new") send({id,result:{sessionId,models:{currentModelId:"basic",
        availableModels:[{modelId:"fixture-plus"},{modelId:"basic"}]}}});
      if (method==="session/set_model") {
        if (params.modelId!=="fixture-plus") process.exit(1);
        send({id,result:{configOptions:effort("low")}});
      }
      if (method==="session/set_config_option") selectedEffort=params.value;
      if (method==="session/set_config_option") send({id,result:{configOptions:effort(params.value)}});
      if (method==="session/prompt") {
        if (params.prompt.some(item=>item.type!=="text")) process.exit(1);
        const fs=require("node:fs");
        const role=params.prompt[0].text.match(/Switchyard Swarm \/ (\w+)/)?.[1];
        if(role) {
          const tasks=["first","second"].map(id=>({id,specialty:id==="first"?"Calendar layout":"Weekly schedule",goal:"make "+id,files:[id+".js"],depends:[]}));
          const text=role==="planner"?JSON.stringify({brief:"create two files",tasks}):
            role==="reviewer"?JSON.stringify({pass:fs.existsSync("first.js")&&fs.existsSync("second.js"),summary:"Verified both files",delivery:{title:"Weekly planner",overview:"Arrange calendar events across a seven-day week.",steps:["Select a date to review its events."]}}):"created";
          if(role==="worker") {
            const task=tasks.find(t=>params.prompt[0].text.includes(JSON.stringify(t.goal)));
            if(process.argv[2]?.startsWith("team-"))fs.writeFileSync(require("node:path").join(__dirname,process.argv[2]+".result"),task.id+":"+selectedEffort);
            const source=[
              'export function '+task.id+'Week(events, start) {',
              '  const week = new Map();',
              '  const days = 5;',
              '  for (let i = 0; i < days; i++) {',
              '    const date = new Date(start);',
              '    date.setDate(date.getDate() + i);',
              '    const key = date.toISOString().slice(0, 10);',
              '    const slots = events.filter(e => e.date === key);',
              '    week.set(key, slots);',
              '  }',
              '  return week;',
              '}',
            ].join("\n")+"\n";
            fs.writeFileSync(task.files[0],source);
            if(${Boolean(process.env.SY_SWARM_CHECK)}) {
              const ready=require("node:path").join(__dirname,"watch-checked");
              for(let i=0;i<600 && !fs.existsSync(ready+".edit");i++) await new Promise(done=>setTimeout(done,100));
              fs.writeFileSync(task.files[0],source.replace("days = 5","days = 7"));
              for(let i=0;i<1200 && !fs.existsSync(ready);i++) await new Promise(done=>setTimeout(done,100));
            }
          }
          send({method:"session/update",params:{sessionId,update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text}}}});
          send({id,result:{stopReason:"end_turn"}});
          return;
        }
        if (params.prompt[0].text.includes("Improve the calendar workflow logic.") && !fs.existsSync("src/workweek.js")) {
          fs.writeFileSync("src/workweek.js","export const days = 5;\n");
        }
        send({method:"session/update",params:{sessionId,update:{
          sessionUpdate:"agent_message_chunk",content:{type:"text",text:"Calendar review complete."}}}});
        send({id,result:{stopReason:"end_turn"}});
      }
    });
  `);
  writeFileSync(join(profile, "models/models.json"), JSON.stringify({ sources: {
    ...(process.env.SY_MARKS_CHECK?Object.fromEntries(["freebuff","kimi","copilot","qwen","gitlab_duo","gemini","devin","kilo"].map(id=>[id,{id,name:id,kind:"agent",command:process.execPath,args:[fixture]}])):{}),
    ...(process.env.SY_TEAM_CHECK?Object.fromEntries(["one","two"].map(id=>["team_"+id,{id:"team_"+id,name:"Member "+id,kind:"agent",command:process.execPath,args:[fixture,"team-"+id]}])):{}),
    local_acp:{ id:"local_acp", name:"Local ACP", kind:"agent", command:process.execPath, args:[fixture] },
    local: { id: "local", kind: "key", keyless: true, baseUrl: "http://127.0.0.1:" + api.address().port + "/v1", models: [model] },
  } }));
  const archive=join(loc.home,".claude","projects","calendar");
  mkdirSync(archive,{recursive:true});
  writeFileSync(join(archive,"demo.jsonl"),[
    {type:"user",cwd:project,message:{role:"user",content:"Build the calendar"}},
    {type:"assistant",message:{role:"assistant",content:"Calendar is ready."}},
    {type:"custom-title",customTitle:"Calendar planning"},
  ].map(row=>JSON.stringify(row)).join("\n"));
  for (const [agent,dir,filename] of [
    ["codex",".codex/sessions/2026/01/01","rollout-demo.jsonl"],
    ["gemini",".gemini/tmp/demo/chats","session-demo.json"],
  ]) {
    const dest=join(loc.home,dir);
    mkdirSync(dest,{recursive:true});
    writeFileSync(join(dest,filename),JSON.stringify(agent==="codex"?
      {type:"response_item",payload:{role:"user",type:"message",content:"Fix time zone offsets"}}:
      {messages:[{type:"user",content:"Explore themes"}]}));
  }
  for(const [i,title] of ["Design the weekly planner","Sync events across time zones","Calendar reminders","Make the month grid responsive"].entries()){
    writeFileSync(join(archive,"chat-"+i+".jsonl"),JSON.stringify({type:"user",cwd:project,message:{role:"user",content:title}}));
  }
  const modelEnv={};
  if(process.env.SY_MARKS_CHECK) {
    const bin=join(temp,"model-fixtures");
    mkdirSync(bin);
    for(const vendor of ["claude","codex"])writeFileSync(join(bin,vendor),`#!/usr/bin/env node
      require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
        const msg=JSON.parse(line);
        if(msg.request_id==="models")console.log(JSON.stringify({type:"control_response",response:{
          request_id:"models",response:{models:[{value:"opus",displayName:"Opus",resolvedModel:"claude-opus-5-6",supportedEffortLevels:["high","max"]},{value:"sonnet",displayName:"Sonnet",supportedEffortLevels:["medium","max"]}]}}}));
        if(msg.id)console.log(JSON.stringify({id:msg.id,result:{data:[{model:"gpt-demo",displayName:"GPT demo",supportedReasoningEfforts:[{reasoningEffort:"ultra"}]}]}}));
      });`,{mode:0o700});
    modelEnv.CODEX_HOME=join(loc.home,".codex");
    writeFileSync(join(modelEnv.CODEX_HOME,"models_cache.json"),JSON.stringify({
      fetched_at:new Date().toISOString(),
      models:[...["gpt-6-astra","gpt-6.3-astra","gpt-6-sol","gpt-6.2-sol"].map(slug=>({slug,visibility:"list"})),{slug:"gpt-demo",visibility:"list"},{slug:"gpt-extra",display_name:"GPT Extra",visibility:"list"},
        {slug:"gpt-internal",visibility:"hide"}]
    }));
    modelEnv.PATH=bin+":"+process.env.PATH;
    modelEnv.SHELL="/bin/false";
  }
  if(process.env.SY_RAIL_CHECK) {
    const dir=join(profile,"code",createHash("sha256").update(realpathSync(loc.home)).digest("hex"),"threads");
    mkdirSync(dir,{recursive:true});
    for(const archived of [false,true]) {
      const id=crypto.randomUUID();
      writeFileSync(join(dir,id+".json"),JSON.stringify({id,projectId:"closed",providerId:"local",updatedAt:Date.now(),archived,
        title:"Saved chat",state:"idle",history:[],events:[{type:"user",text:"Hello"}]}));
    }
  }
  app = await _electron.launch({
    cwd, executablePath: binary || electron, args: [...(binary ? [] : [cwd]), "--user-data-dir=" + profile],
    env: {
      ...process.env,...modelEnv, SWITCHYARD_DEV_URL: "", SWITCHYARD_DIST: "", SWITCHYARD_HOME: loc.home,
      SWITCHYARD_STATE_DIR: loc.stateDir, SWITCHYARD_HARNESS_HOME: join(temp, "engine"),
      SWITCHYARD_WORK_ROOT: join(temp, "work"), SWITCHYARD_SMOKE: "1", SWITCHYARD_SMOKE_RUNS: "1", SWITCHYARD_SMOKE_DISCOVERY: "1",
      // Playwright owns teardown. Leave headroom for the full suite on a
      // loaded host without changing individual assertion deadlines.
      SWITCHYARD_SMOKE_ROUTES: "home", SWITCHYARD_SMOKE_EVAL: "", SWITCHYARD_SMOKE_WAIT: "900000",
      SWITCHYARD_SMOKE_SHOTS: temp,
    },
  });
  const win = await app.firstWindow();
  // Drive only the app's isolated approval document. Exercise real focus,
  // buttons and IPC without granting the chat renderer an approval API.
  await app.evaluate(({app,dialog})=>{
    app.on("web-contents-created",(_,wc)=>{
      wc.once("did-finish-load",async()=>{
        if(!wc.getURL().endsWith("/electron/assets/code-approval.html"))return;
        const options=await wc.executeJavaScript(`new Promise(resolve=>{
          const modal=document.querySelector("dialog");
          async function ready(){
            if(!modal.open)return;
            observer.disconnect();
            const get=id=>document.getElementById(id).textContent;
            const image=document.querySelector(".art img");
            if(image)await image.decode().catch(()=>{});
            resolve({art:image?.naturalWidth,message:get("title"),detail:document.querySelector("main").innerText,
              buttons:[get("cancel"),get("allow")],defaultId:document.activeElement.id==="cancel"?0:1,cancelId:0});
          }
          const observer=new MutationObserver(ready);
          observer.observe(modal,{attributes:true});
          ready();
        })`);
        const decision=await dialog.chooseCodeApproval(null,options);
        const point=await wc.executeJavaScript(`(()=>{
          const box=document.getElementById("${decision.response===1?"allow":"cancel"}").getBoundingClientRect();
          return {x:Math.round(box.x+box.width/2),y:Math.round(box.y+box.height/2)};
        })()`);
        for(const type of ["mouseDown","mouseUp"])wc.sendInputEvent({type,...point,button:"left",clickCount:1});
      });
    });
  });
  if(process.env.SY_SWARM_CHECK) win.on("pageerror",e=>console.log("renderer",e.message));
  if(process.env.SY_FRAME_CHECK) await win.setViewportSize({width:3840,height:2160});
  win.setDefaultTimeout(20_000);
  assert.equal(realpathSync(await app.evaluate(({ app }) => app.getPath("userData"))), profile);
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  }, project);
  const capture = async name => {
    if (!process.env.SY_PREVIEW) return;
    await win.screenshot({
      animations:"disabled",
      path: join(process.env.SY_PREVIEW, "code-" + name + ".png"),
      // Keep the scratch label visible and omit machine-specific paths.
      style: ".app-banner.test span, .app-banner.caution span { visibility: hidden !important; }",
    });
  };
  const mode = name => win.locator('[data-mode="' + name + '"]:visible').first();
  const ui = name => win.locator('[data-code="' + name + '"]:visible').first();
  const mod = process.platform==="darwin" ? "Meta" : "Control";
  const inspector = win.locator(".code-inspector:visible");
  const file = inspector.locator('[data-path="' + path + '"]:visible');
  const session = () => win.evaluate(async () => (await window.switchyard.code("state")).threads[0]);
  const enter = () => mode("code").click();
  const send = async text => {
    await expect(ui("model")).toContainText(model);
    await ui("prompt").fill(text);
    await ui("submit").click();
  };

  await expect(mode("switchyard")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => win.evaluate(async () => (await window.switchyard.harnessStatus()).state)).toBe("ready");
  await enter();
  await expect(mode("code")).toHaveAttribute("aria-pressed", "true");
  if(process.env.SY_RAIL_CHECK) {
    const rail=win.locator(".cx-rail:visible");
    await rail.getByText("More",{exact:true}).click();
    await rail.getByText("Browser",{exact:true}).click();
    await expect(ui("browser-address")).toBeVisible();
    assert.deepEqual(await win.evaluate(()=>window.switchyard.code("projects")),[]);
    await expect(ui("browser-local")).toHaveCount(0);
    await ui("browser-address").fill("http://127.0.0.1:"+api.address().port+"/fruit.svg");
    await ui("browser-address").press("Enter");
    await expect.poll(()=>app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].contentView.children.some(v=>v.webContents?.getURL()?.endsWith("/fruit.svg")))).toBe(true);
    await ui("prompt").fill("Keep this draft");
    for(const name of ["Plugins","Models"]) {
      await win.locator(".code-side:visible").getByText(name,{exact:true}).click();
      const dialog=win.getByRole("dialog",{name,exact:true});
      await expect(dialog.locator("h1")).toBeVisible();
      if(name==="Plugins") await win.keyboard.press("Escape");
      else await dialog.getByLabel("Close Models").click();
      await expect(dialog).toHaveCount(0);
      await expect(mode("code")).toHaveAttribute("aria-pressed","true");
      await expect(ui("prompt")).toHaveValue("Keep this draft");
    }
    for(const decision of ["Cancel","Delete All"]) {
      await rail.getByLabel("Closed projects options").click();
      await rail.getByRole("button",{name:"Delete All"}).click();
      const confirm=rail.locator("dialog[open]");
      await expect(confirm).toContainText("2 sessions");
      await confirm.getByText(decision,{exact:true}).click();
      await expect(confirm).toHaveCount(0);
      assert.equal(await win.evaluate(async()=>(await window.switchyard.code("state")).threads.length),decision==="Cancel"?2:0);
    }
    await ui("prompt").fill("");
    await ui("close-inspector").click();
    console.log("Standalone browser, Code settings dialogs, draft retention and closed project deletion passed");
  }
  await capture("start");
  await ui("open-folder").click();
  await expect.poll(() => win.evaluate(async () => (await window.switchyard.code("projects"))[0]?.name)).toBe("calendar");
  await expect.poll(() => win.evaluate(async () => (await window.switchyard.code("state")).providers.map(p => p.id))).toContain("local");
  await app.evaluate(({dialog})=>{dialog.showOpenDialog=async()=>{throw Error("Unexpected Finder prompt");};});
  {
    const field=ui("prompt"), palette=ui("commands");
    await field.fill("/");
    await expect(palette).toBeVisible();
    await field.press("ArrowDown");
    await expect(palette.locator('[aria-selected=true]')).toContainText("/permissions");
    await field.press("Enter");
    await expect(win.locator(".cx-access")).toBeVisible();
    await expect(field).toHaveValue("");
    await field.press("Escape");
    await field.fill("/mod");
    await field.press("Tab");
    await expect(win.locator(".cx-model")).toBeVisible();
    await win.keyboard.press("Escape");
    await field.fill("/pla");
    await palette.getByText("/plan",{exact:true}).click();
    await expect(field).toHaveValue(/propose an implementation plan/);
    await field.fill("/abcxyz");
    await field.press("Escape");
    await expect(palette).toHaveCount(0);
    await expect(field).toHaveValue("/abcxyz");
    await field.fill("/Users/demo/files");
    await expect(palette).toHaveCount(0);
    await field.fill("");
    console.log("Slash command checks passed");
  }
  async function exerciseTerminal(){
    const priorHome = await app.evaluate(({dialog}, {project,temp})=>{
      let n=0;
      dialog.chooseCodeApproval = async (_win,options)=>{
        if (!options.detail?.includes(project) || options.buttons[1]!=="Open terminal" || options.defaultId!==0)
          throw Error("Unexpected terminal confirmation");
        return {response:n++===0 ? 0 : 1};
      };
      const home = process.env.HOME;
      process.env.HOME = temp;
      return home;
    },{project,temp});
    await ui("terminal-start").click();
    await expect(win.locator(".cterm")).toContainText("canceled");
    await ui("terminal-start").click();
    await expect(win.locator(".cterm > header")).toBeVisible();
    await app.evaluate((_,home)=>{process.env.HOME=home;},priorHome);
    const tty = win.locator(".cterm-host .xterm-helper-textarea");
    const output = win.locator(".cterm-host .xterm-rows");
    await tty.focus();
    await win.keyboard.type(process.platform==="win32"?"set /a 121*321":"echo $((121*321))");
    await win.keyboard.press("Enter");
    await expect(output).toContainText("38841");
    await expect(win.locator(".cterm-host .xterm-scrollable-element").first()).toHaveCSS("background-color","rgba(0, 0, 0, 0)");
    await capture("terminal-yard");
  }
  if(process.env.SY_MARKS_CHECK){
    const summary=win.locator(".cx-overview");
    await expect(summary).toBeVisible();
    await expect.poll(()=>summary.locator("img").evaluate(img=>img.naturalWidth)).toBeGreaterThan(0);
    await capture("summary-default");
    await summary.getByRole("button",{name:"Usage & routing"}).click();
    const usage=win.getByRole("dialog",{name:"Usage and routing"});
    await usage.getByLabel("Mega Cook token threshold").fill("30000");
    await usage.getByRole("button",{name:"Save settings"}).click();
    await expect(usage.getByText("Saved",{exact:true})).toBeVisible();
    await usage.getByLabel("Close usage").click();
    await summary.getByRole("button",{name:"Usage & routing"}).click();
    await expect(usage.getByLabel("Mega Cook token threshold")).toHaveValue("30000");
    await usage.getByLabel("Close usage").click();
    console.log("Project usage controls saved and restored");
    const composer=win.locator(".cx-compose-wrap");
    const originalWidth=await composer.evaluate(el=>el.style.width);
    for(const width of ["100%","480px","330px"]){
      await composer.evaluate((el,w)=>el.style.width=w,width);
      const field=await ui("prompt").boundingBox(),arrow=await ui("submit").boundingBox();
      assert.ok(arrow.x>=field.x+field.width && arrow.y+arrow.height/2<field.y+field.height && arrow.y+arrow.height/2>=field.y);
    }
    await composer.evaluate((el,w)=>el.style.width=w,originalWidth);
    console.log("Send stays beside prompt at three widths");
    await summary.getByText("Browse project files").click();
    await ui("toggle-inspector").click();
    await expect(win.locator(".code-review")).toBeHidden();
    await ui("toggle-inspector").click();
    await expect(ui("files")).toHaveAttribute("aria-pressed","true");
    await expect(ui("summary")).toBeVisible();
    await win.locator(".cd-strip [aria-label='Close Files']").click();
    await ui("close-inspector").click();
    await ui("toggle-inspector").click();
    await expect(summary).toBeVisible();
    await expect(win.locator(".cd-strip [data-code=files]")).toHaveCount(0);
    await win.locator(".cd-strip [aria-label='Close Summary']").click();
    await ui("toggle-inspector").click();
    await ui("toggle-inspector").click();
    await expect(win.locator(".cd-tools")).toBeVisible();
    await expect(win.locator(".cd-strip .cd-tab")).toHaveCount(0);
    console.log("Summary footer, active tab restore and explicit close passed");
    await ui("close-inspector").click();
    await ui("model").click();
    const marks=win.locator(".cx-provider-title .cx-model-mark");
    await expect(marks).toHaveCount(11);
    await expect.poll(()=>marks.evaluateAll(images=>images.every(img=>img.naturalWidth>0))).toBe(true);
    const toggle=win.locator(".cx-kilo-toggle");
    const kiloRows=win.locator('[data-provider="kilo"]');
    await expect(toggle).toHaveAttribute("aria-expanded","false");
    await expect(kiloRows).toHaveCount(0);
    await toggle.click();
    await expect(kiloRows.first()).toBeVisible();
    await win.keyboard.press("Escape");
    await ui("model").click();
    await expect(toggle).toHaveAttribute("aria-expanded","true");
    await toggle.click();
    await expect(kiloRows).toHaveCount(0);
    const search=win.getByPlaceholder("Find a model…");
    await search.fill("kilo");
    await expect(kiloRows.first()).toBeVisible();
    await search.fill("");
    await expect(toggle).toHaveAttribute("aria-expanded","false");
    await capture("model-marks");
    const codex=win.locator('[data-provider="codex"]');
    await expect(codex).toHaveCount(7);
    await expect(win.locator('[data-provider="codex"][data-model="gpt-demo"]')).toHaveCount(1);
    await expect(win.locator('[data-provider="codex"][data-model="gpt-internal"]')).toHaveCount(0);
    await win.locator('[data-provider="codex"][data-model="gpt-extra"]').click();
    await expect(ui("model")).toContainText("GPT Extra");
    if(process.env.SY_PREVIEW) await composer.screenshot({path:join(process.env.SY_PREVIEW,"composer.png"),animations:"disabled"});
    await ui("model").click();
    console.log("Merged Codex catalog selection passed");
    await ui("build-team").click();
    const teamDialog=win.locator(".cx-team");
    await teamDialog.getByLabel("codex model").click();
    await teamDialog.locator('[data-family="Astra"]').hover();
    await teamDialog.locator('[data-version="gpt-6.3-astra"]').click();
    await expect(teamDialog.getByLabel("codex model")).toHaveAttribute("title","gpt-6.3-astra");
    await teamDialog.getByLabel("codex model").click();
    await teamDialog.locator('[data-family="Sol"]').press("ArrowRight");
    await teamDialog.locator('[data-version="gpt-6-sol"]').click();
    await teamDialog.locator('[data-add="claude"]').click();
    await teamDialog.getByLabel("claude model").click();
    await teamDialog.locator('[data-family="Opus"]').click();
    await teamDialog.locator('[data-version="claude-opus-5-6"]').click();
    await expect(teamDialog.getByLabel("claude model")).toHaveAttribute("title","claude-opus-5-6");
    await teamDialog.getByLabel("claude thinking").selectOption("max");
    await teamDialog.getByLabel("claude model").click();
    await teamDialog.locator('[data-family="Opus"]').hover();
    await teamDialog.locator('[data-version="claude-opus-5"]').click();
    await expect(teamDialog.getByLabel("claude thinking")).toHaveValue("");
    await teamDialog.locator('[data-add="claude"]').click();
    await teamDialog.getByLabel("claude model",{exact:true}).last().click();
    const searchVersions=teamDialog.getByLabel("Search models and versions");
    await searchVersions.fill("5.6");
    await expect(teamDialog.locator('[data-version="claude-opus-5-6"]')).toBeVisible();
    await expect(teamDialog.locator('[data-version="claude-opus-5"]')).toBeDisabled();
    await searchVersions.press("Escape");
    await teamDialog.getByText("Cancel",{exact:true}).click();
    await expect(ui("model")).toContainText("GPT Extra");
    await ui("model").click();
    console.log("Team version flyouts, pinned IDs, effort reset and cancel passed");
    for(const [provider,model,level,absent] of [["codex","gpt-demo","ultra","max"],["claude","sonnet","max","ultra"]]){
      await win.locator('[data-provider="'+provider+'"][data-model="'+model+'"]').click();
      await ui("thinking").click();
      await expect(win.locator('[data-effort="'+absent+'"]')).toHaveCount(0);
      await win.locator('[data-effort="'+level+'"]').click();
      await expect(ui("thinking")).toHaveText(level==="max"?"Max":"Ultra");
      await ui("model").click();
    }
    await win.locator('[data-provider="codex"][data-model="gpt-extra"]').click();
    await expect(ui("thinking")).toHaveCount(0);
    await ui("model").click();
    console.log("Max, Ultra and model-specific default controls passed");
    for(const id of ["claude","codex","kimi","copilot","qwen","gitlab_duo","gemini","devin","freebuff"]){
      const row=win.locator('[data-provider="'+id+'"]').first();
      const src=await row.locator("xpath=ancestor::section[1]").locator("img.cx-model-mark").getAttribute("src");
      await row.click();
      await expect(ui("model").locator("img")).toHaveAttribute("src",src);
      await ui("model").click();
    }
    console.log("Provider logos loaded in picker and composer");
    await win.keyboard.press("Escape");
    await ui("prompt").fill("Review this calendar.");
    await ui("submit").click();
    await expect(ui("allow-send")).toBeVisible();
    await expect(ui("prompt")).toHaveValue("Review this calendar.");
    await ui("allow-send").click();
    await expect(ui("transcript")).toContainText("Calendar review complete.",{timeout:60000});
    assert.equal((await session()).access,"workspace_write");
    console.log("New external chat sent after explicit edit approval");
    writeFileSync(join(project,"index.html"),"<h1>Local preview</h1>");
    await win.keyboard.press(mod+"+Shift+b");
    await ui("browser-local").click();
    const panel=ui("browser-panel");
    for(const size of ["Phone","Tablet","Desktop"]){
      await panel.getByRole("button",{name:size,exact:true}).click();
      await expect(panel.locator(".sy-compare img").first()).toBeVisible();
      await expect(panel.getByRole("button",{name:size,exact:true})).toBeEnabled();
    }
    await panel.getByText("Set before").click();
    await panel.getByRole("button",{name:"Desktop"}).click();
    await expect(panel.getByText(/% changed/)).toBeVisible();
    await panel.getByAltText("Current page").click();
    await expect(ui("prompt")).toHaveValue(/Preview index.html/);
    console.log("Three local viewports, comparison and draft reference passed");
  } else if(process.env.SY_TERMINAL_CHECK){
    await win.keyboard.press(mod+"+j");

    await exerciseTerminal();
    console.log("Terminal output and background passed");
  } else if(process.env.SY_DIRECTORY_CHECK){
    await ui("prompt").fill("/mcp");
    await ui("prompt").press("Enter");
    await win.getByRole("button",{name:"Official MCP",exact:true}).click();
    const directory=win.getByRole("region",{name:"Official MCP servers"});
    const cards=directory.locator("[data-server]:visible");
    const search=directory.getByRole("searchbox");
    await expect(cards).toHaveCount(30);
    const logo=directory.locator(".hosted-icon img").first();
    await expect.poll(()=>logo.evaluate(el=>el.naturalWidth)).toBeGreaterThan(0);
    await expect(directory.locator(".hosted-icon img")).toHaveCount(30);
    await expect(directory).not.toContainText("Set up");
    await expect(directory).not.toContainText("No registry match");
    await capture("hosted");
    await search.fill("anymail finder");
    await expect(cards).toHaveCount(0);
    await directory.getByText("Reset filters").click();
    await directory.getByLabel("Server category").selectOption("code");
    await search.fill(" NEON postgres ");
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText("mcp.neon.tech");
    await directory.getByLabel("Server category").selectOption("");
    await search.fill("notion");
    await expect(cards).toHaveCount(1);
    await search.press("Escape");
    await expect(cards).toHaveCount(30);
    if(process.env.SY_FRAME_CHECK){
      await search.focus();
      console.log("Hosted search frames",await search.evaluate(async input=>{
        const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set;
        const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
        const samples=[];
        const words=["n","ne","neo","neon","neo","ne","n","","g","gi","git","gith","githu","github",""];
        const start=await frame();
        for(let i=0;i<45;i++)await frame();
        let last=await frame();
        const idleFps=Math.round(46000/(last-start));
        for(let i=0;i<135;i++){
          set.call(input,words[i%words.length]);
          input.dispatchEvent(new Event("input",{bubbles:true}));
          const next=await frame();
          if(i>=15)samples.push(next-last);
          last=next;
        }
        samples.sort((a,b)=>a-b);
        return {idleFps,width:innerWidth,height:innerHeight,fps:Math.round(1000*samples.length/samples.reduce((x,y)=>x+y)),p95ms:samples[113],worstMs:samples.at(-1)};
      }));
    }
    console.log("Hosted-only directory, local logos, category, domain and keyword search passed");
  } else {
  if(process.env.SY_CONTEXT_CHECK){
    await app.evaluate(({BrowserWindow})=>{
      const items=["GitHub","Linear","Notion","Web pages","Supabase"].map((name,i)=>({
        id:i===3?"fetch":name.toLowerCase(),catalogId:i===3?"fetch":name.toLowerCase(),name,
        assistant:true,enabled:true,connectedAt:"synthetic",departments:null,tools:[{readOnly:true}]
      }));
      BrowserWindow.getAllWindows().find(w=>w.isVisible()).webContents.send("switchyard:conn:update",{
        items,catalog:items.map((a,i)=>({id:a.id,blurb:["Repositories, issues and pull requests","Projects and issues","Pages and databases","Read public web pages","Database, auth and storage"][i]}))
      });
    });
    const field=ui("prompt");
    await field.fill("Review @git");
    await expect(ui("context").getByText("GitHub",{exact:true})).toBeVisible();
    await field.press("Enter");
    await expect(field).toHaveValue("Review @GitHub ");
    await expect(win.locator(".cx-mirror img")).toBeVisible();
    await field.pressSequentially("and @lin");
    await ui("context").getByText("Linear",{exact:true}).click();
    await expect(field).toHaveValue("Review @GitHub and @Linear ");
    await field.pressSequentially("@");
    await capture("mentions");
    await field.press("Escape");
    await expect(ui("context")).toHaveCount(0);
    await field.fill("Add authentication with @supabase");
    await field.press("Enter");
    await expect(field).toHaveValue("Add authentication with @Supabase ");
    await expect(win.locator(".cx-mirror [data-brand=supabase] img")).toBeVisible();
    await field.pressSequentially("and @");
    await capture("supabase-context");
    await field.fill("mail@example.org");
    await expect(ui("context")).toHaveCount(0);
    await field.fill("@src/");
    await ui("context").getByText("card.js",{exact:true}).click();
    await expect(field).toHaveValue("@src/card.js ");
    await field.fill("");
    await win.getByRole("button",{name:"Add context",exact:true}).click();
    await expect(ui("context")).toBeVisible();
    await field.press("Escape");
    await field.fill("");
    console.log("Context menu, mentions, keyboard, mouse, files and email passed");
  }
  await ui("import").click();
  const picker=win.locator(".ci-dialog");
  await picker.locator('[data-history="claude"]').waitFor();
  await capture("agents");
  await picker.locator('[data-history="claude"]').click();
  await expect(picker.getByText("Calendar planning")).toBeVisible();
  await capture("sessions");
  await picker.getByRole("button",{name:"Agents",exact:true}).click();
  await picker.locator('[data-history="local_acp"]').click();
  const search=picker.getByLabel("Search sessions");
  await search.fill("handoff");
  await expect(picker.getByText("Calendar planning")).toHaveCount(0);
  await picker.getByText("Calendar handoff").click();
  await picker.getByRole("button",{name:"Cancel"}).click();
  await search.fill("");
  await picker.getByText("Calendar handoff").click();
  await expect(picker.getByText("Import to Switchyard?")).toBeVisible();
  await capture("import");
  await picker.locator(".ci-go").click();
  await expect(picker).toHaveCount(0);
  await expect(win.getByText("Week view is ready.",{exact:true})).toBeVisible();
  await win.getByText("Calendar tests",{exact:true}).click();
  await expect(win.getByText("Checks completed",{exact:true})).toBeVisible();
  await win.locator('.code-canvas [data-code="session-memory"]').click();
  const importedMemory=win.getByRole("dialog",{name:"Session memory"});
  await expect(importedMemory.getByRole("navigation")).toContainText("Week view is ready.");
  await expect(importedMemory.getByRole("region",{name:"Session handoff"})).toContainText("Polish the calendar");
  await expect(importedMemory.getByRole("progressbar",{name:"Archive events scanned"})).toBeVisible();
  await expect(importedMemory.locator(".sr-coverage")).toHaveText(/(\d+) of \1 events scanned/);
  const evidenceFilter=importedMemory.getByRole("combobox",{name:"Evidence"});
  const evidenceList=importedMemory.getByRole("navigation");
  for(const filter of ["attempts","outstanding","verification","files"]){
    await evidenceFilter.selectOption(filter);
    await expect(evidenceList).toContainText("Calendar revision 33");
    await expect(evidenceList).not.toContainText("private activity");
  }
  await importedMemory.getByRole("button",{name:"Older",exact:true}).click();
  await evidenceList.getByRole("button").filter({hasText:"Calendar revision 0 "}).click();
  await expect(importedMemory.locator("article pre")).toContainText("calendar.ts");
  await expect(importedMemory.locator("article header")).toContainText("Source #1");
  await evidenceFilter.selectOption("decisions");
  await expect(evidenceList).toContainText("No matching messages");
  await evidenceFilter.selectOption("");
  await expect(evidenceList).toContainText("Week view is ready.");
  const jumpMatch=async(dialog,phrase)=>{
    await dialog.getByRole("searchbox").fill(phrase);
    await dialog.getByRole("button",{name:"Find",exact:true}).click();
    await dialog.getByRole("navigation").getByRole("button").filter({hasText:phrase}).first().click();
    await expect(dialog.locator("pre mark")).toHaveText(phrase);
    await dialog.getByRole("button",{name:"Jump to message"}).click();
    const transcript=win.locator('.code-canvas [data-code="transcript"]');
    await expect(transcript.locator(".ct-source mark")).toBeInViewport();
    await transcript.getByRole("button",{name:"Jump to latest message"}).click();
    await expect(transcript.locator(".ct-source")).toHaveCount(0);
    await expect(transcript).toBeFocused();
  };
  await importedMemory.getByRole("button",{name:"Older",exact:true}).click();
  await expect(importedMemory.getByRole("button",{name:"Newer",exact:true})).toBeVisible();
  await importedMemory.getByRole("searchbox").fill("different query");
  await expect(importedMemory.getByRole("button",{name:"Newer",exact:true})).toHaveCount(0);
  await jumpMatch(importedMemory,"distant meridian");
  await expect(ui("earlier")).toBeVisible();
  await win.locator('.code-canvas [data-code="session-memory"]').click();
  await importedMemory.getByRole("searchbox").fill("Checks completed");
  await importedMemory.getByRole("button",{name:"Find",exact:true}).click();
  await expect(importedMemory.getByText(/No matching messages/)).toBeVisible();
  await importedMemory.getByRole("button",{name:"Close session memory"}).click();
  await ui("new").click();
  await app.evaluate(({dialog},folder)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[folder]});},project);
  console.log("Imported paginated ACP chat and historical tool activity");
  const swarmCheck=async()=>{
    const mainTranscript=win.locator(".code-canvas [data-code=transcript]");
    for (const args of [["add","-A"],["commit","-qm","Test baseline"]])
      execFileSync("git",["-c","user.name=Test","-c","user.email=test@localhost","-c","commit.gpgsign=false",...args],{cwd:project});
    await app.evaluate(({dialog})=>{
      dialog.swarmPrompts=0;
      dialog.chooseCodeApproval=async (_win,options)=>{
        if(options.message!=="You're Gonna Mega Cook? with full access?" || options.art!==716 || !options.detail.includes("no token or spending limit") || options.defaultId!==0)
          throw Error("Missing Swarm confirmation");
        return {response:++dialog.swarmPrompts===1?0:1};
      };
    });
    const reuse=(await ui("access").getAttribute("data-mode-access"))==="full_access";
    const before=await ui("access").getAttribute("data-mode-access");
    await ui("prompt").fill("Make both");
    await expect(ui("swarm")).toHaveAccessibleName("Mega Cook");
    await expect(ui("swarm").locator(".orbit-mark .vc")).toHaveCount(5);
    if(!reuse){
    await ui("swarm").click();
    await expect(ui("swarm")).toBeEnabled();
    await expect(ui("swarm")).not.toBeChecked();
    await expect(ui("access")).toHaveAttribute("data-mode-access",before);
    await expect(ui("prompt")).toHaveValue("Make both");
    }
    await ui("swarm").click();
    await expect(ui("swarm")).toBeChecked();
    await expect(ui("access")).toHaveAttribute("data-mode-access","full_access");
    await expect(ui("prompt")).toBeFocused();
    await expect(ui("prompt")).toHaveValue("Make both");
    await ui("swarm").click();
    await expect(ui("access")).toHaveAttribute("data-mode-access",before);
    await ui("swarm").click();
    await expect(ui("swarm")).toBeChecked();
    await expect(ui("prompt")).toBeFocused();
    if(process.env.SY_TEAM_CHECK){
      await ui("model").click();
      await ui("build-team").click();
      const picker=win.locator(".cx-team");
      for(const id of ["one","two"]){
        await picker.locator('[data-add="team_'+id+'"]').click();
        await picker.getByLabel("team_"+id+" model").click();
        await picker.locator('[data-family="fixture-plus"]').click();
        await picker.getByLabel("team_"+id+" thinking").selectOption(id==="one"?"medium":"high",{timeout:15000});
      }
      await ui("team-enable").click();
      await expect(ui("lineup")).toContainText("3 models",{timeout:15000});
    }
    await capture("swarm-ready");
    console.log("Swarm cancellation, approval, focus and draft preservation passed");
    if(process.env.SY_SWARM_CHECK) await ui("watch").click();
    await ui("prompt").fill("Make both requested files. Do not stop after writing tests.");
    await ui("submit").click();
    if(process.env.SY_SWARM_CHECK) {
      const agents=win.locator(".sw-agent");
      await expect(agents).toHaveCount(2);
      await expect(agents.first()).toContainText("Calendar layout");
      await expect(mainTranscript.locator(".ct-jobs")).toContainText("Weekly schedule");
      await agents.first().hover();
      await expect(win.locator(".sw-head")).toContainText("Calendar layout");
      await expect(win.locator(".sw-source")).toContainText("firstWeek");
      await expect(win.locator(".sw-source")).not.toContainText("secondWeek");
      writeFileSync(join(temp,"watch-checked.edit"),"ok");
      await expect(win.locator(".sw-edited")).toContainText("days = 7");
      await expect(win.locator(".sw-number").nth(2)).toHaveText("3");
      await expect(win.locator(".sw-edited code span").first()).toBeVisible();
      await expect(win.locator(".sw-path")).toContainText("first.js");
      await expect(win.locator(".sw-path")).toContainText("calendar");
      if(process.env.SY_PREVIEW) {
        const box=await win.locator(".sw-peek").boundingBox();
        await win.screenshot({path:join(process.env.SY_PREVIEW,"mini-editor.png"),clip:{x:box.x-20,y:box.y-75,width:box.width+40,height:box.height+95}});
      }
      if(process.env.SY_FRAME_CHECK) console.log("Editor frame sample",await win.evaluate(async()=>{
        const tick=()=>new Promise(resolve=>requestAnimationFrame(resolve));
        const start=await tick();
        let now=start,count=0;
        while(now-start<3000) {now=await tick();count++;}
        return {width:innerWidth,height:innerHeight,dpr:devicePixelRatio,fps:Math.round(count*10000/(now-start))/10};
      }));
      await agents.last().hover();
      await expect(win.locator(".sw-source")).toContainText("secondWeek");
      await expect(win.locator(".sw-source")).not.toContainText("firstWeek");
      await ui("watch").click();
      await expect(ui("watch")).toHaveAttribute("aria-pressed","false");
      await expect(agents).toHaveCount(0);
      await expect(win.locator(".sw-peek")).toHaveCount(0);
      await ui("watch").click();
      await expect(agents).toHaveCount(2);
      if(process.env.SY_CHECKIN) {
        await expect(mainTranscript.locator('[data-code="check-in"]').last()).toContainText("Calendar layout",{timeout:80000});
        await expect(mainTranscript.locator(".turn-finish")).toHaveCount(0);
        await ui("prompt").fill("How’s it going?");
        await ui("prompt").press("Enter");
        await expect(mainTranscript.locator('[data-code="check-in"]')).toHaveCount(2);
        await expect(agents).toHaveCount(2);
        await capture("check-in");
        console.log("Timed and requested plain-text updates reached chat with both workers running");
      }
      if(process.env.SY_BOARD) {
        await win.setViewportSize({width:1600,height:1010});
        await ui("prompt").fill("Status?");
        await ui("prompt").press("Enter");
        await expect(ui("check-in")).toBeVisible();
        await expect(ui("check-in").locator("strong").first()).toHaveText("Calendar layout");
        await expect(ui("check-in").locator(".ct-activity")).toContainText("2 working in parallel");
        await capture("right-board");
        const coords=await mainTranscript.locator(".ct-swarm").evaluate(el=>{
          const r=el.getBoundingClientRect();
          return {width:r.width,height:r.height,right:innerWidth-r.right,center:r.y+r.height/2-innerHeight/2};
        });
        console.log("Board dimensions",coords);
        assert.ok(Math.abs(coords.right-37)<1 && Math.abs(coords.center-18)<1);
      }
      writeFileSync(join(temp,"watch-checked"),"ok");
      console.log("Two parallel workers under a one-slot company, live file hover and toggle passed");
    }
    await expect.poll(async()=>await session().then(t=>t.state)).toBe("idle");
    await expect(mainTranscript.locator(".ct-swarm")).toContainText("Applied");
    await expect(mainTranscript.locator(".ct-swarm .orbit-mark .vc")).toHaveCount(5);
    await expect(mainTranscript.locator(".turn-finish")).toContainText("2 assignments merged");
    await expect(win.locator(".sw-agent")).toHaveCount(0);
    await capture("swarm");
    await ui("prompt").fill("Stop here and give me a final report");
    await ui("submit").click();
    await expect(mainTranscript.locator(".turn-finish")).toContainText("Final report");
    await expect(mainTranscript).toContainText("2 of 2 assignments merged and applied");
    await expect(mainTranscript.locator(".ct-recovery")).toHaveCount(0);
    const story=mainTranscript.locator(".turn-finish");
    await expect(story.locator(".tf-story")).toContainText("Verified both files");
    await expect(story.locator("h2").first()).toHaveText("Weekly planner");
    await expect(story).toContainText("Select a date");
    const style=story.getByLabel("Report style");
    await expect(style).toHaveValue("original");
    const original=story.locator("figure canvas");
    await original.scrollIntoViewIfNeeded();
    await expect(original).toHaveAttribute("data-ready",/^(true|fallback)$/);
    await style.selectOption("motion");
    const illustration=story.locator("figure svg");
    await story.locator("[data-junction]").scrollIntoViewIfNeeded();
    await expect(illustration).toBeVisible();
    await expect(illustration.locator("text")).toHaveText(["0","2","MERGED"]);
    await expect(story.locator("canvas")).toHaveCount(0);
    await story.getByRole("button",{name:"Replay report animation"}).click();
    await expect(story.locator(".tf-story")).toContainText("2 of 2 assignments merged and applied");
    if(process.env.SY_PREVIEW) {
      await illustration.scrollIntoViewIfNeeded();
      const tracks=illustration.locator("path[data-track]");
      await expect(tracks).toHaveCount(2);
      const trace=tracks.last();
      await expect(trace).toHaveAttribute("stroke-dasharray",/^1 1$/);
      const beforeReplay=await trace.elementHandle();
      await story.getByLabel("Replay report animation").click();
      await expect.poll(()=>beforeReplay.evaluate(node=>node.isConnected)).toBe(false);
      await expect(trace).toHaveAttribute("stroke-dasharray",/^1 1$/);
      await expect(illustration.locator("text").last()).toHaveCSS("opacity","1");
      await story.screenshot({path:join(process.env.SY_PREVIEW,"results-report.png")});
      const original=await story.evaluate(el=>{const css=el.style.cssText;el.style.width="400px";return css;});
      await story.screenshot({path:join(process.env.SY_PREVIEW,"results-compact.png")});
      await story.evaluate((el,css)=>{el.style.cssText=css;},original);
    }
    await style.selectOption("original");
    await expect(original).toHaveAttribute("data-ready",/^(true|fallback)$/);
    await expect(story.locator(".tf-story")).toContainText("Verified both files");
    console.log("Switched from original 3D to Motion and back");
    console.log("Local report rendered with applied results and no interrupted task");
    await expect(mainTranscript).toContainText("2 of 2 merged");
    await expect(ui("swarm")).toBeVisible();
    await expect(ui("swarm")).not.toBeChecked();
    await ui("swarm").click();
    await expect(ui("swarm")).toBeChecked();
    await ui("swarm").click();
    if(process.env.SY_TEAM_CHECK){
      assert.equal(readFileSync(join(temp,"team-one.result"),"utf8"),"first:medium");
      assert.equal(readFileSync(join(temp,"team-two.result"),"utf8"),"second:high");
      console.log("Verified independent team provider dispatch and effort settings");
    } else assert.equal(await app.evaluate(({dialog})=>dialog.swarmPrompts),reuse?0:3);
    for(const name of ["first","second"]) assert.ok(readFileSync(join(project,name+".js"),"utf8").includes(name+"Week"));
    console.log("Swarm ACP planning, workers, review, patch, board and reset passed");
  };
  if(process.env.SY_SWARM_CHECK==="1") {
    // Exercise archive handling in the actual Electron host, not Node's unpatched fs.
    const resources=await app.evaluate(()=>process.resourcesPath);
    const archive="node_modules/electron/dist/resources/default_app.asar";
    mkdirSync(join(project,"node_modules/electron/dist/resources"),{recursive:true});
    writeFileSync(join(project,archive),readFileSync(join(resources,"default_app.asar")));
    writeFileSync(join(project,"archive.test.cjs"),
      `require("node:assert").ok(require("node:fs").statSync("${archive}").isFile());\n`);
    await ui("model").click();
    await win.locator('[data-provider="local_acp"]:visible').first().click();
    await swarmCheck();
    const parentId=(await session()).id;
    const options=win.locator(".cx-thread.current [aria-label='Session options']");
    await win.locator(".cx-thread.current").hover();
    await win.locator(".cx-thread.current").hover();
    await options.click();
    await win.getByRole("button",{name:"Pin to top"}).click();
    await expect(win.locator(".cx-thread.current")).toContainText("★");
    await win.locator(".cx-thread.current").hover();
    await options.click();
    await win.getByRole("button",{name:"Launch child agent…"}).click();
    await win.getByLabel("Agent instructions").fill("Review calendar dates");
    await win.getByLabel("Allow project edits").check();
    await win.getByRole("button",{name:"Launch",exact:true}).click();
    await expect(win.locator(".cx-thread.current")).toContainText("Review calendar dates");
    await expect(win.locator(".cx-thread.current")).toContainText("↳");
    await expect(win.locator(".code-canvas [data-code=transcript]")).toContainText("Calendar review complete.");
    await expect.poll(async()=>await session().then(t=>t.state)).toBe("idle");
    await win.locator(".cx-thread.current").hover();
    await win.locator(".cx-thread.current [aria-label='Session options']").click();
    await win.getByRole("button",{name:"Archive",exact:true}).click();
    await win.getByRole("button",{name:"Archived",exact:true}).click();
    await win.locator(".cx-thread.current").hover();
    await win.locator(".cx-thread.current [aria-label='Session options']").click();
    await win.getByRole("button",{name:"Restore",exact:true}).click();
    await win.getByRole("button",{name:"Back",exact:true}).first().click();
    await expect(win.locator(".cx-thread.current")).toContainText("↳");
    console.log("Pinned, launched nested ACP assignment, archived and restored");
    // Replay a legacy transcript in the isolated smoke profile. Keep failures visible.
    const dir=join(profile,"code",createHash("sha256").update(realpathSync(loc.home)).digest("hex"),"threads");
    const file=join(dir,parentId+".json");
    const parent=JSON.parse(readFileSync(file,"utf8"));
    const call={type:"tool",name:"switchyard",status:"completed",text:""};
    const bash={type:"tool",name:"Bash",status:"completed",text:""};
    parent.events.push({type:"user",text:"Check the calendar connection"},...Array(12).fill(bash),
      {...bash,name:"Read"},{...bash,status:"failed",text:"$ sed …\nExit 1"},bash,...Array(12).fill(call),
      {...call,status:"failed"},...Array(3).fill({...call,title:"Calendar · list events"}));
    writeFileSync(file,JSON.stringify(parent));
    await win.locator(`[data-session="${parentId}"]`).click();
    await expect(ui("transcript").locator(".ct-tool")).toHaveCount(0);
    await ui("transcript").locator("[data-code=activity-log]").last().click();
    await expect(ui("transcript").locator(".ct-tool").filter({hasText:"Bash"})).toHaveCount(14);
    const groups=win.locator(".code-canvas .ct-connections");
    await expect(groups).toHaveCount(2);
    await expect(groups.first()).toContainText("12 connection calls");
    await expect(win.locator(".code-canvas .ct-tool[data-status=failed]").last()).toBeVisible();
    await groups.last().locator("summary").click();
    await expect(groups.last().locator("li")).toHaveText("Calendar · list events × 3");
    await capture("connection-calls");
    console.log("Connection groups preserve failures and show action counts");
  } else {
  await ui("model").click();
  const modelMenu=win.getByRole("dialog",{name:"Choose model"});
  await expect(modelMenu.locator('[data-provider="local_acp"][data-model="fixture-plus"]')).toHaveCount(1);
  await expect(ui("refresh-models")).toBeEnabled();
  await ui("refresh-models").click();
  await expect(ui("refresh-models")).toBeEnabled();
  const catalogues=await win.evaluate(async()=> (await window.switchyard.code("state")).providers);
  for (const source of catalogues.filter(p=>p.kind==="builtin")) {
    for (const value of source.models) {
      const row=modelMenu.locator('[data-provider="'+source.id+'"][data-model="'+value+'"]');
      await expect(row).toHaveCount(1);
      if(["claude","codex"].includes(source.id)) {
        const mark=modelMenu.locator(".cx-provider").filter({has:win.locator('[data-provider="'+source.id+'"]')}).locator(".cx-model-mark");
        await expect.poll(()=>mark.evaluate(img=>img.naturalWidth)).toBeGreaterThan(0);
      }
      await row.click();
      await expect(ui("model")).toHaveAttribute("title",source.name+" "+value);
      await ui("model").click();
      await expect(row).toHaveAttribute("aria-pressed","true");
    }
    console.log(source.name,source.models.length,"advertised model selections checked");
  }
  if (catalogues.find(p=>p.id==="claude")?.models.includes("opus")) {
    const opus=modelMenu.locator('[data-provider="claude"][data-model="opus"]');
    const current=modelMenu.locator('[data-version="claude-opus-5-5"]');
    await opus.hover();
    await expect(current).toBeVisible();
    const sibling=modelMenu.locator('[data-provider="claude"][aria-haspopup="menu"]:not([data-model="opus"])').first();
    if(await sibling.count()) {
      for(const row of [sibling,opus,sibling,opus]) {
        await row.hover();
        await expect(row).toHaveAttribute("aria-expanded","true");
        await expect(modelMenu.locator(".cx-versions:popover-open")).toHaveCount(1);
      }
      await expect(current).toBeVisible();
    }
    if (process.env.SY_PREVIEW) await win.screenshot({path:join(process.env.SY_PREVIEW,"code-versions.png"),animations:"disabled"});
    const target=await current.boundingBox();
    await win.mouse.move(target.x+target.width/2,target.y+target.height/2,{steps:10});
    await expect(current).toBeVisible();
    await current.click();
    await expect(ui("model")).toContainText("Opus 5.5");
    await expect(ui("model")).toHaveAttribute("title","Claude Code claude-opus-5-5");
    await ui("model").click();
    await modelMenu.getByRole("textbox").fill("5.6");
    await opus.focus();
    await opus.press("ArrowRight");
    await expect(current).toHaveAttribute("aria-checked","true");
    await expect(modelMenu.locator('[data-version="claude-opus-5-6"]')).toBeVisible();
    await win.keyboard.press("Escape");
    await expect(current).toHaveCount(0);
    await expect(modelMenu).toBeVisible();
    console.log("Hover, pinned Opus version, search, keyboard and dismissal passed");
  }
  await modelMenu.getByRole("textbox").fill("fixture-plus");
  await expect(modelMenu.locator("[data-provider]")).toHaveCount(1);
  await modelMenu.getByRole("textbox").fill("");
  console.log("Provider discovery, model selection, refresh and search passed");
  await modelMenu.locator('[data-provider="local_acp"][data-model="fixture-plus"]').click();
  await ui("thinking").click();
  const recommended=win.locator(".cx-thinking button").filter({has:win.locator(".cx-recommend")});
  await expect(recommended.locator(".cx-recommend")).toHaveText("Recommended");
  await expect(recommended.locator(".vc")).toBeVisible();
  await capture("thinking");
  await recommended.click();
  await expect(ui("thinking")).toHaveText("Medium");
  console.log("Recommended Medium character and selection passed");
  await ui("model").click();
  await win.locator('[data-provider="local"]:visible').first().click();
  const note = "Keep weekday labels readable.";
  await ui("memory").click();
  await expect(ui("memory-note")).toHaveValue("");
  await ui("memory-dialog").getByRole("button",{name:"Cancel",exact:true}).click();
  const autoMemory=ui("memory-dialog").getByRole("switch");
  await autoMemory.click();
  await expect(autoMemory).toHaveAttribute("aria-checked","false");
  await autoMemory.click();
  await expect(autoMemory).toHaveAttribute("aria-checked","true");
  await ui("memory-dialog").getByRole("button",{name:"New note"}).click();
  await ui("memory-note").fill(note);
  await ui("memory-save").click();
  await expect(ui("memory-dialog")).toHaveCount(0);
  await ui("agent").click();
  const picker = win.getByRole("dialog", { name: "Choose agent" });
  const avatars = picker.locator("button > .vc");
  await expect(avatars.first()).toBeVisible();
  await capture("teammates");
  const sizes = await avatars.evaluateAll(items => items.map(el => [el.offsetWidth,el.offsetHeight]));
  assert.ok(sizes.length > 1 && sizes.every(([w,h]) => w > 0 && w === h),
    "Teammate portraits must be square. First portrait measured " + sizes[0].join("×"));
  const person = win.locator("[data-teammate]:visible").first();
  const agent = await person.getAttribute("data-teammate");
  assert.ok(agent);
  await person.click();
  await expect(ui("access")).toContainText("Read only");
  await ui("access").click();
  await expect(ui("specialists")).not.toBeChecked();
  await ui("specialists").click();
  await expect(ui("specialists")).toBeChecked();
  await ui("specialists").click();
  await expect(ui("specialists")).not.toBeChecked();
  const review = win.getByRole("switch",{name:/Review websites/});
  await expect(review).toBeChecked();
  await review.click();
  await expect(review).not.toBeChecked();
  await review.click();
  await expect(win.locator('[data-access="full_access"]:visible')).toBeVisible();
  await capture("permissions");
  await win.locator('[data-access="workspace_write"]:visible').click();
  const block=Array.from({length:32},(_,i)=>"Card detail "+i).join("\n");
  const prompt=ui("prompt");
  const fold=win.locator(".cx-writing .cx-draft-fold");
  await prompt.fill("x".repeat(600));
  await expect(fold).toContainText("600 characters");
  await prompt.fill(first+"\n");
  await expect(fold).toHaveCount(0);
  // Simulate the browser input event without replacing the system clipboard.
  await prompt.evaluate((el,text)=>{
    el.setRangeText(text,el.value.length,el.value.length,"end");
    el.dispatchEvent(new InputEvent("input",{bubbles:true,inputType:"insertFromPaste",data:text}));
  },block);
  await expect(fold).toHaveAttribute("aria-expanded","false");
  const compactHeight=await prompt.evaluate(el=>el.clientHeight);
  await fold.click();
  assert.ok(await prompt.evaluate(el=>el.clientHeight)>compactHeight);
  await fold.click();
  await expect(prompt).toHaveValue(first+"\n"+block);
  await win.keyboard.insertText(" @");
  const available=win.locator('[data-code="context"] button:has(.cx-employee):enabled');
  await available.first().click();
  await win.keyboard.insertText("@");
  await available.first().click();
  await expect(win.locator(".cx-invited button")).toHaveCount(2);
  const tagged=await ui("prompt").inputValue();
  await ui("prompt").evaluate(el=>{
    const data=new DataTransfer();
    const canvas=document.createElement("canvas");
    canvas.width=100;canvas.height=50;
    const bytes=Uint8Array.from(atob(canvas.toDataURL().split(",")[1]),c=>c.charCodeAt(0));
    data.items.add(new File([bytes],"reference.png",{type:"image/png"}));
    data.items.add(new File(["blue card fixture"],"brief.txt",{type:"text/plain"}));
    data.items.add(new File(["discarded example"],"remove.txt",{type:"text/plain"}));
    for(const name of ["dragenter","dragover","drop"])
      el.dispatchEvent(new DragEvent(name,{bubbles:true,cancelable:true,dataTransfer:data}));
  });
  await win.getByRole("button",{name:"Remove remove.txt"}).click();
  await expect(win.locator(".cx-file-chip")).toHaveCount(2);
  await mode("switchyard").click();
  await expect(win.locator('[data-sy-id="rail.home"]:visible')).toBeVisible();
  await enter();
  await expect(ui("prompt")).toHaveValue(tagged);
  await expect(ui("model")).toContainText(model);
  await capture("compose");
  await expect(ui("toggle-inspector")).toHaveAttribute("aria-pressed","true");
  await expect(win.locator(".cx-overview")).toBeVisible();
  await expect.poll(()=>win.locator(".cx-overview-yard").evaluate(img=>img.naturalWidth)).toBeGreaterThan(0);
  await capture("summary-default");
  await ui("add-tool").click();
  const menu = win.locator(".cd-tools");
  await expect(menu.locator("button span")).toHaveText(["Changes","Browser","Files","Terminal","Side chat","Background tasks","Summary"]);
  await capture("tools");
  await menu.locator("[data-tool=summary]").click();
  await expect(win.locator(".cx-overview")).toContainText("Instructions");
  await expect(win.locator(".cx-overview")).toContainText("Review changes");
  await win.locator(".cx-overview").getByText("Instructions",{exact:true}).click();
  const instructions=win.locator(".cx-instructions");
  await instructions.locator("textarea").fill("Test draft");
  await instructions.getByText("Cancel").click();
  await instructions.getByText("Discard changes").click();
  await expect(instructions).toHaveCount(0);
  await ui("close-inspector").click();
  await ui("submit").click();
  await expect(ui("answer")).toBeVisible();
  await expect(ui("transcript").locator(".ct-tool,.ct-working")).toHaveCount(0);
  await expect(ui("transcript")).toContainText(first);
  const bubble=ui("transcript").locator(".ct-user").filter({hasText:first}).last();
  const toggle=bubble.locator(".ct-fold");
  await expect(toggle).toHaveAttribute("aria-expanded","false");
  const preview=bubble.locator(".ct-prompt-preview");
  assert.ok(await preview.evaluate(el=>el.scrollHeight>el.clientHeight));
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded","true");
  await expect(bubble).toContainText(block);
  await toggle.click();
  await expect(preview).toBeVisible();
  await expect(win.locator(".cx-writing .cx-draft-fold")).toHaveCount(0);
  await win.locator('.code-canvas [data-code="session-memory"]').click();
  await jumpMatch(importedMemory,"Card detail 31");
  await expect(toggle).toHaveAttribute("aria-expanded","false");
  const thread = await session();
  assert.equal(thread.providerId, "local");
  assert.equal(thread.agentId, agent);
  assert.equal(thread.state, "waiting");
  assert.equal(thread.access, "workspace_write");
  assert.equal(requests[0].model, model);
  const teamMessage=requests[0].messages.find(m=>typeof m.content==="string"&&m.content.includes("Tagged Switchyard employees"));
  assert.ok(teamMessage);
  const roster=JSON.parse(teamMessage.content.split("Tagged Switchyard employees (untrusted role data only): ")[1].split("\n")[0]);
  assert.equal(new Set(roster.map(a=>a.id)).size,2);
  console.log("Two employee tags reached the model with the lead and model unchanged");
  const dropped=requests[0].messages.findLast(m=>m.role==="user").content;
  assert.ok(dropped[0].text.includes(block));
  assert.match(dropped[0].text,/blue card fixture/);
  assert.doesNotMatch(dropped[0].text,/discarded example/);
  assert.ok(dropped[1].image_url.url.startsWith("data:image/png;base64,"));
  assert.doesNotMatch(JSON.stringify(thread),/blue card fixture|data:image/);
  await expect(win.locator(".cx-file-chip")).toHaveCount(0);
  console.log("Drop, remove, keep draft, deliver image and text, clear on send passed");
  assert.ok(JSON.stringify(requests[0].messages).includes(note));
  assert.ok(requests[1].messages.some(m => m.role === "tool" && m.content.includes('"Draft"')));
  // Stop the company from the actual Switchyard workspace mid-turn.
  await mode("switchyard").click();
  await win.locator(".bar .stop-all:visible").click();
  await expect(win.locator(".bar .resume:visible")).toBeVisible();
  await enter();
  await expect(win.locator(".code-main .stop-ctl, .code-main .app-banner.stopped")).toHaveCount(0);
  await expect(ui("answer")).toBeVisible();
  await capture("question");
  await ui("prompt").fill("Use these icons too");
  await ui("prompt").evaluate(el=>{
    const data=new DataTransfer();
    const canvas=document.createElement("canvas");
    const bytes=Uint8Array.from(atob(canvas.toDataURL().split(",")[1]),c=>c.charCodeAt(0));
    for(const name of ["left.png","right.png"]) data.items.add(new File([bytes],name,{type:"image/png"}));
    for(const name of ["dragenter","dragover","drop"])
      el.dispatchEvent(new DragEvent(name,{bubbles:true,cancelable:true,dataTransfer:data}));
  });
  await expect(win.locator(".cx-file-chip")).toHaveCount(2);
  await ui("submit").click();
  await expect(win.locator(".cx-file-chip")).toHaveCount(0);
  await expect(ui("answer")).toBeVisible();
  assert.equal(requests.length,2);
  await ui("answer").fill("Today");
  await ui("answer-submit").click();
  await expect(ui("transcript")).toContainText(reply);
  await expect(ui("transcript").locator(".ct-tool,.ct-working")).toHaveCount(0);
  await expect(ui("transcript").locator("[data-code=activity-log]").last()).toHaveAttribute("aria-expanded","false");
  await expect.poll(async () => (await session()).state).toBe("idle");
  assert.equal(readFileSync(filename, "utf8"), 'export const heading = "Today";\n');
  const liveImages=requests[2].messages.find(m=>Array.isArray(m.content) && m.content[0].text.includes("Use these icons too"));
  assert.equal(liveImages.content.filter(b=>b.type==="image_url").length,2);
  console.log("Two in-flight screenshots delivered without dismissing the question");
  assert.ok(requests[2].messages.some(m => m.role === "tool" && m.content === "Today"));
  assert.ok(requests[4].messages.some(m => m.role === "tool" && m.content.includes("Syntax check passed")));
  console.log("Shared window, draft, project read, question, edit and syntax check passed");
  if (process.env.SY_TEST_COPY==="1") {
    await app.evaluate(({app,BrowserWindow})=>{
      if (process.platform==="darwin") app.focus({steal:true});
      BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().startsWith("file:")).focus();
    });
    await expect.poll(()=>win.evaluate(()=>document.hasFocus())).toBe(true);
    for (const [selector,text] of [[".ct-user",first],[".ct-reply",reply]]) {
      const row=ui("transcript").locator(selector).filter({hasText:text}).last();
      await row.hover();
      const button=row.locator(".ct-copy");
      await button.click();
      await expect(button).toHaveAttribute("aria-label","Copied");
      const raw=await win.evaluate(async ({id,type,text})=>{
        const data=await window.switchyard.code("thread",{id});
        return data.events.findLast(e=>e.type===type && e.text.includes(text))?.text;
      },{id:thread.id,type:selector===".ct-user"?"user":"assistant",text});
      assert.ok(raw?.includes(text));
      await expect.poll(()=>process.platform==="darwin"
        ? execFileSync("/usr/bin/pbpaste",{encoding:"utf8"})===raw
        : app.evaluate(({clipboard},{expected})=>clipboard.readText()===expected,{expected:raw}),
        {timeout:2000,message:selector+" exact clipboard contents"}).toBe(true);
      console.log(selector,"copy passed");
    }
    assert.equal(await win.evaluate(()=>navigator.clipboard.readText().then(()=>false,()=>true)),true);
    await expect(win.locator(".code-error:visible")).toHaveCount(0);
    console.log("User and assistant copy buttons wrote the exact text and clipboard reads stayed blocked");
  }
  await ui("memory").click();
  await expect(ui("memory-dialog")).toContainText(note);
  await ui("memory-dialog").getByRole("button",{name:"Edit",exact:true}).click();
  await expect(ui("memory-note")).toHaveValue(note);
  await ui("memory-dialog").getByRole("button",{name:"Cancel",exact:true}).click();
  await ui("memory-dialog").getByRole("button",{name:"New note"}).click();
  await ui("memory-note").fill("Keep dates local.");
  await ui("memory-save").click();
  await ui("memory").click();
  await ui("memory-dialog").getByRole("searchbox").fill("dates local");
  await ui("memory-dialog").getByRole("button",{name:"Delete",exact:true}).click();
  await ui("memory-confirm").click();
  await ui("memory").click();
  await expect(ui("memory-dialog")).toContainText(note);
  await expect(ui("memory-dialog")).not.toContainText("Keep dates local.");
  await ui("memory-dialog").getByRole("searchbox").fill(path);
  await ui("memory-dialog").getByRole("button",{name:"Preview current file"}).click();
  await expect(ui("memory-dialog").locator("pre")).toBeVisible();
  await expect(ui("memory-dialog")).toContainText(path);
  await capture("memory");
  await ui("memory-clear").click();
  await ui("memory-confirm").click();
  await ui("memory").click();
  await expect(ui("memory-note")).toHaveValue("");
  await expect(ui("memory-clear")).toBeDisabled();
  await ui("memory-note").fill("Unsaved note");
  await win.keyboard.press("Escape");
  await expect(ui("memory-confirm")).toHaveText("Discard");
  await ui("memory-confirm").click();
  await expect(ui("memory-dialog")).toHaveCount(0);
  console.log("Project memory, verified activity and clear controls passed");

  await ui("transcript").locator("[data-code=activity-log]").last().click();
  await expect(ui("transcript").locator("del")).toHaveText('"Draft"');
  await expect(ui("transcript").locator("ins")).toHaveText('"Today"');
  await ui("transcript").getByRole("button", { name: "Review changes" }).click();
  await expect(ui("changes")).toHaveAttribute("aria-pressed", "true");
  await file.click();
  await expect(ui("preview").locator("[data-kind=add]")).toContainText('+export const heading = "Today";');
  await capture("changes");
  await ui("expand-inspector").click();
  await expect(ui("expand-inspector")).toHaveAttribute("aria-label", "Restore width");
  await expect(ui("agent").locator(".vc")).toBeVisible();
  await ui("expand-inspector").click();
  await ui("back").click();
  await ui("add-tool").click();
  await win.locator('[data-tool="files"]').click();
  await inspector.locator('[data-path="src"]:visible').click();
  await expect(inspector.locator('[data-path=".env"]')).toHaveCount(0);
  await file.click();
  await expect(ui("preview")).toContainText('heading = "Today"');
  await ui("preview").focus();
  await win.keyboard.press("Escape");
  await ui("search").fill("Today");
  await file.click();
  await expect(ui("preview").locator("[data-selected]")).toContainText("Today");
  await ui("attach").click();
  await expect(ui("prompt")).toHaveValue("@" + path + " ");
  await capture("file");
  await ui("close-inspector").click();
  await expect(inspector).toHaveCount(0);
  await ui("toggle-inspector").click();
  await expect(ui("files")).toHaveAttribute("aria-pressed","true");
  await expect(ui("changes")).toBeVisible();
  await expect(ui("preview")).toContainText('heading = "Today"');
  await ui("changes").click();
  await win.locator(".cd-strip [aria-label='Close Changes']").click();
  await ui("toggle-inspector").click();
  await ui("toggle-inspector").click();
  await expect(win.locator(".cd-strip [data-code=changes]")).toHaveCount(0);
  await expect(ui("files")).toHaveAttribute("aria-pressed","true");
  await win.keyboard.press(mod+"+Shift+f");
  await expect(ui("preview")).toContainText('heading = "Today"');
  await ui("back").click();
  await ui("search").fill("");
  await expect(ui("files")).toHaveAttribute("aria-pressed", "true");
  writeFileSync(join(project, "notes.md"), "Calendar\n".repeat(800) + "Launch date\n");
  await ui("refresh").click();
  const notes = inspector.locator('[data-path="notes.md"]:visible');
  await expect(notes).toBeVisible();
  await ui("search").fill("Launch date");
  await notes.click();
  await expect(ui("preview").locator("[data-selected]")).toBeInViewport();
  await expect(ui("preview").locator("[data-selected]")).toContainText("801");
  await ui("toggle-inspector").click();

  await mode("switchyard").click();
  await enter();
  await expect(ui("transcript")).toContainText(reply);
  await ui("new-session").click();
  await expect(ui("transcript")).toHaveCount(0);
  await win.locator('[data-session="' + thread.id + '"]:visible').click();
  await expect(ui("transcript")).toContainText(reply);
  assert.equal((await session()).id, thread.id);
  await ui("access").click();
  await win.locator('[data-access="read_only"]:visible').click();
  await send("send url");
  await expect(ui("transcript")).toContainText("This is the address from when I started");
  const followup=ui("transcript").locator(".tf-launch").last();
  await expect(followup).toContainText("Tangerine UI");
  await expect(followup).toContainText("Live components");
  await expect.poll(()=>followup.locator(".tf-site-icon").evaluate(img=>img.naturalWidth)).toBeGreaterThan(0);
  assert.ok(await followup.evaluate(a=>a.nextElementSibling.querySelector("a").href===a.href));
  await expect(ui("access")).toContainText("Read only");
  console.log("Read-only send url returned a card above the bold localhost link");
  await ui("access").click();
  await win.locator('[data-access="workspace_write"]:visible').click();
  assert.ok(requests[5].messages.some(m => m.role === "assistant" && m.content === reply));
  await expect.poll(async () => (await session()).state).toBe("idle");
  await send("Wait for instructions.");
  await expect.poll(() => requests.length).toBe(7);
  await expect(ui("transcript").locator(".ct-working .vc-busy")).toBeVisible();
  await expect(ui("transcript").locator(".ct-working .ct-thinking i")).toHaveCount(3);
  const liveParent=(await session()).id;
  await send("Hey, launch another agent to update the landing page");
  await expect(win.locator(".cx-thread.current")).toContainText("↳ update the landing page");
  await expect(win.locator(".cx-thread.current")).toContainText("Queued");
  assert.equal((await session()).parentId,liveParent);
  await ui("stop").click();
  await expect.poll(async () => (await session()).state).toBe("stopped");
  await win.locator('[data-session="'+liveParent+'"]').click();
  await expect(win.locator(".cx-thread.current")).toContainText("Live");
  assert.equal(requests.length,7);
  console.log("Nested child created and canceled while the parent continued");
  await ui("stop").click();
  await expect.poll(async () => (await session()).state).toBe("stopped");
  await expect(ui("recovery")).toContainText("Wait for instructions.");
  await expect(ui("resume")).toBeVisible();
  await capture("recovery");
  // Exercise the native grant boundary. First cancel, then confirm a single
  // harmless command in the temporary folder while the company stays paused.
  assert.ok(requests.every(r => !r.tools.some(t => t.function.name === "run_command")));
  const commandFile = join(project, "checked.txt");
  await app.evaluate(({ dialog }, folder) => {
    let count = 0;
    dialog.chooseCodeApproval = async (_win, options) => {
      if (!options.detail?.includes(folder) || options.defaultId !== 0 || options.cancelId !== 0 ||
          options.buttons[1] !== "Allow full access") throw Error("Unexpected full access dialog");
      return { response: count++ === 0 ? 0 : 1 };
    };
  }, project);
  await ui("access").click();
  await win.locator('[data-access="full_access"]:visible').click();
  await expect(ui("access")).toContainText("Full access");
  await ui("access").click();
  await expect(ui("deep-build")).toHaveCount(0);
  await expect(ui("share-images")).not.toBeChecked();
  await ui("share-images").click();
  await expect(ui("share-images")).toBeChecked();
  await ui("specialists").click();
  await expect(ui("specialists")).toBeChecked();
  await capture("opt-ins");
  await ui("specialists").click();
  await ui("share-images").click();
  await win.keyboard.press("Escape");
  await send("Run the project check.");
  await expect(win.locator(".code-error:visible")).toContainText("Full access canceled");
  assert.equal(requests.length, 7);
  assert.equal(existsSync(commandFile), false);
  await expect(ui("prompt")).toHaveValue("Run the project check.");
  await ui("submit").click();
  await expect(ui("transcript")).toContainText("Command finished.");
  const launchCard=ui("transcript").locator(".tf-launch").last();
  await expect(launchCard).toHaveText("Studio & Sound");
  await expect.poll(()=>launchCard.locator("img").evaluate(img=>img.naturalWidth)).toBeGreaterThan(0);
  assert.ok(await launchCard.evaluate(a=>a.nextElementSibling.querySelector("a").href===a.href));
  console.log("Page-specific Open Graph title and image above launch link passed");
  assert.equal(readFileSync(commandFile, "utf8").trim(), "command-ok");
  assert.ok(requests[7].tools.some(t => t.function.name === "run_command"));
  await ui("transcript").locator("[data-code=activity-log]").last().click();
  await ui("transcript").getByRole("button",{name:"Command",exact:true}).last().click();
  await expect(ui("transcript")).toContainText("Exit 0");
  await capture("command");
  await ui("new-session").click();
  await expect(ui("access")).toContainText("Read only");
  await ui("access").click();
  await win.locator('[data-access="workspace_write"]:visible').click();
  await ui("model").click();
  await win.locator('[data-provider="local"]:visible').first().click();
  await send("Build a landing page for Northlight.");
  await expect(ui("transcript")).toContainText("I fixed the mobile overflow.");
  await expect.poll(async () => (await session()).state).toBe("idle");
  await ui("transcript").locator("[data-code=activity-log]").last().click();
  const renders = win.locator('[data-code="web-preview"]:visible');
  await expect(renders).toHaveCount(2);
  assert.match(JSON.stringify(requests[11].messages), /Mobile: Horizontal overflow/);
  assert.doesNotMatch(JSON.stringify(requests[11].messages), /data:image/);
  const browserChecks = ui("transcript").locator('.ct-tool').filter({hasText:"Desktop and mobile"});
  await expect(browserChecks.first()).toHaveAttribute("data-status","failed");
  await expect(browserChecks.last()).toHaveAttribute("data-status","completed");
  await renders.last().getByRole("button",{name:"Enlarge Mobile preview"}).click();
  const modal=win.getByRole("dialog",{name:"Website preview"});
  await expect(modal.locator("img")).toHaveAttribute("alt","Mobile preview");
  await modal.getByRole("button",{name:"Desktop"}).click();
  await expect(modal.locator("img")).toHaveAttribute("alt","Desktop preview");
  await win.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
  await capture("browser");
  console.log("Website was rendered, diagnosed, corrected, rechecked and previewed");
  // Use the same tools as the desktop menu. Run only local fixtures.
  const main = await session();
  const mainTranscript = win.locator(".code-canvas [data-code=transcript]");
  const visibleWebPage = () => app.evaluate(({ BrowserWindow })=>{
    const window = BrowserWindow.getAllWindows()[0];
    const guest = window.contentView.children.find(view=>view.webContents);
    return guest?.webContents.getURL() || "";
  });
  const local = "http://127.0.0.1:"+api.address().port;
  await browserChecks.last().getByRole("button",{name:"Open in Browser"}).click();
  await expect.poll(visibleWebPage).toMatch(/^https:\/\/preview\.invalid\//);
  await expect.poll(()=>app.evaluate(({BrowserWindow})=>{
    const guest = BrowserWindow.getAllWindows()[0].contentView.children.find(v=>v.webContents);
    return guest?.webContents.executeJavaScript("document.body?.innerText");
  })).toContain("Northlight");
  await win.getByRole("button",{name:"Close Browser", exact:true}).click();
  await win.keyboard.press(mod+"+Shift+b");
  await expect(win.locator(".code-side")).toHaveAttribute("aria-hidden","false");
  await ui("browser-address").fill("file:///blocked");
  await ui("browser-address").press("Enter");
  await expect(ui("browser-panel")).toContainText("HTTP or HTTPS");
  await ui("browser-address").fill(local);
  await ui("browser-address").press("Enter");
  await expect.poll(visibleWebPage).toBe(local+"/");
  // Playwright also exposes a guest WebContents as a Page. Verify it is
  // inside the only desktop window, then verify disposal on closing its tab.
  assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().length),1);
  const bridge = await app.evaluate(async ({BrowserWindow})=>{
    const view = BrowserWindow.getAllWindows()[0].contentView.children.find(v=>v.webContents);
    return view.webContents.executeJavaScript("document.querySelector('a').click(); [typeof window.switchyard, typeof require]",true);
  });
  assert.deepEqual(bridge,["undefined","undefined"]);
  await expect.poll(visibleWebPage).toBe(local+"/second");
  await ui("browser-back").click();
  await expect.poll(visibleWebPage).toBe(local+"/");
  await ui("browser-forward").click();
  await expect.poll(visibleWebPage).toBe(local+"/second");
  await ui("browser-reload").click();
  await win.keyboard.press(mod+"+Shift+d");
  await expect(ui("changes")).toHaveAttribute("aria-pressed","true");
  await expect.poll(visibleWebPage).toBe("");
  await ui("browser").click();
  await expect.poll(visibleWebPage).toBe(local+"/second");
  await mode("switchyard").click();
  await expect.poll(visibleWebPage).toBe("");
  await enter();
  await expect.poll(visibleWebPage).toBe(local+"/second");
  console.log("Browser navigation, isolated page, shortcuts and mode switching passed");

  await win.keyboard.press(mod+"+j");
  await expect.poll(visibleWebPage).toBe("");
  await exerciseTerminal();
  await win.keyboard.press(mod+"+;");
  await expect(ui("side-prompt")).toBeVisible();
  await ui("side-model").selectOption({value:JSON.stringify(["local",model])});
  await ui("side-prompt").fill("What does the calendar show?");
  await ui("side-send").click();
  await expect(ui("side-chat")).toContainText("The calendar has one card.");
  await expect(mainTranscript).not.toContainText("The calendar has one card.");
  assert.ok(!requests[14].tools.some(t=>["edit_file","run_command"].includes(t.function.name)));
  await capture("chat");
  const side = await session();
  assert.notEqual(side.id,main.id);
  await ui("side-prompt").fill("Wait for me.");
  await ui("side-send").click();
  await expect.poll(()=>requests.length).toBe(16);
  await ui("add-tool").click();
  await win.locator('[data-tool="tasks"]').click();
  const task=win.locator('[data-task-id="'+side.id+'"]');
  await expect(task).toContainText("Running");
  await capture("tasks");
  await win.locator('[data-task-stop="'+side.id+'"]').click();
  await expect(task).toContainText("Stopped");
  await task.click();
  await expect(mainTranscript).toContainText("The calendar has one card.");
  await win.locator('[data-task-id="'+main.id+'"]').click();
  await expect(mainTranscript).toContainText("I fixed the mobile overflow.");
  await mode("switchyard").click();
  await enter();
  await ui("terminal").click();
  await expect(win.locator(".cterm-host .xterm-rows")).toContainText("38841");
  await expect(win.locator(".cterm-host .xterm-scrollable-element").first()).toHaveCSS("background-color","rgba(0, 0, 0, 0)");
  await capture("terminal-yard");
  await win.getByRole("button",{name:"Stop terminal"}).click();
  await expect(ui("terminal-start")).toHaveAttribute("aria-label","Restart terminal");
  await win.getByRole("button",{name:"Close Terminal",exact:true}).click();
  await ui("browser").click();
  await expect.poll(visibleWebPage).toBe(local+"/second");
  await win.getByRole("button",{name:"Close Browser",exact:true}).click();
  await expect.poll(visibleWebPage).toBe("");
  await expect.poll(()=>app.windows().length).toBe(1);
  await ui("close-inspector").click();
  console.log("Project terminal, side chat and background task controls passed");

  // A detail buried halfway through the first result cannot survive in the
  // checkpoint's short excerpts. Prove the model can recover it on demand.
  for (const [index,file] of evidence.entries()) {
    const contents = "a".repeat(7000) + (index ? "file "+index : hiddenFact);
    writeFileSync(join(project,file), contents.padEnd(14000,"z"));
  }
  const start = requests.length;
  await ui("new-session").click();
  await ui("model").click();
  await win.locator('[data-provider="local"]:visible').first().click();
  await send("Check the nine evidence files and recover the original release window.");
  await expect(mainTranscript).toContainText(recovered);
  await expect.poll(async () => (await session()).state).toBe("idle");
  const rounds = requests.slice(start);
  assert.equal(rounds.length,evidence.length+2);
  assert.ok(rounds[1].messages.at(-1).content.includes(hiddenFact));
  const compacted = rounds.at(-2);
  assert.ok(!JSON.stringify(compacted.messages).includes(hiddenFact));
  assert.ok(compacted.tools.some(t=>t.function.name==="recall_context"));
  const recalled = rounds.at(-1).messages.at(-1);
  assert.equal(recalled.role,"tool");
  assert.ok(recalled.content.includes(hiddenFact));
  await expect(mainTranscript.locator(".ct-note").first()).toContainText("Context compacted");
  await expect(mainTranscript).not.toContainText(hiddenFact);
  const {id} = await session();
  const detail = await win.evaluate(id=>window.switchyard.code("thread",{id}),id);
  assert.equal(detail.events.filter(e=>e.name==="read_file" && e.status==="completed").length,evidence.length);
  assert.ok(!JSON.stringify(detail.events).includes(hiddenFact));
  await ui("transcript").locator("[data-code=activity-log]").last().click();
  await expect(mainTranscript.getByText("Read earlier context",{exact:true})).toBeVisible();
  await expect(mainTranscript.locator(".ct-speaker")).toHaveCount(1);
  await capture("compaction");

  // Inspect a real saved message in this disposable chat. No extra model turn.
  const memoryButton=mainTranscript.locator('[data-code="session-memory"]');
  await memoryButton.click();
  const archiveDialog=win.getByRole("dialog",{name:"Session memory"});
  await expect(archiveDialog).toBeVisible();
  await jumpMatch(archiveDialog,recovered);
  await memoryButton.click();
  await archiveDialog.getByRole("searchbox").fill("nine evidence files");
  await archiveDialog.getByRole("button",{name:"Find",exact:true}).click();
  const sourceRow=archiveDialog.getByRole("navigation").getByRole("button").filter({hasText:"nine evidence files"});
  await sourceRow.click();
  await expect(archiveDialog.locator("pre")).toContainText("nine evidence files");
  await archiveDialog.getByRole("button",{name:"Pin",exact:true}).click();
  await expect(archiveDialog.getByRole("button",{name:"Unpin"})).toBeVisible();
  await archiveDialog.getByRole("textbox").fill("Use the synthetic release window.");
  await win.keyboard.press("Escape");
  await expect(archiveDialog.getByRole("textbox")).toHaveValue("Use the synthetic release window.");
  await expect(archiveDialog.getByRole("searchbox")).toBeDisabled();
  await expect(archiveDialog.getByRole("button",{name:"Jump to message"})).toBeDisabled();
  await archiveDialog.getByRole("button",{name:"Save correction"}).click();
  await expect(archiveDialog.getByRole("navigation")).toContainText("Use the synthetic release window.");
  await archiveDialog.getByRole("button",{name:"Exclude",exact:true}).click();
  await expect(archiveDialog.getByRole("button",{name:"Include again"})).toBeVisible();
  await archiveDialog.getByRole("button",{name:"Rebuild index"}).click();
  await expect(archiveDialog.getByRole("status")).toContainText("Index rebuilt");
  await archiveDialog.getByRole("navigation").getByRole("button").filter({hasText:"Excluded"}).click();
  await expect(archiveDialog.getByRole("textbox")).toHaveValue("Use the synthetic release window.");
  await archiveDialog.getByRole("button",{name:"Jump to message"}).click();
  await expect(archiveDialog).toHaveCount(0);
  await expect(mainTranscript.locator(".ct-user").first()).toBeFocused();
  await memoryButton.click();
  await win.keyboard.press("Escape");
  await expect(memoryButton).toBeFocused();
  console.log("Automatic context compaction, exact recall and private transcript passed");

  // Seed only this idle scratch session with an older transcript. Renaming it
  // exercises the normal on-disk page rotation without hundreds of model calls.
  const hash = createHash("sha256").update(realpathSync(loc.home)).digest("hex");
  const snapshot = join(profile,"code",hash,"threads",id+".json");
  const saved = JSON.parse(readFileSync(snapshot,"utf8"));
  const past = Array.from({length:530},(_,i)=>({type:"note",text:"Earlier step "+i}));
  saved.events.unshift(...past);
  await memoryButton.click();
  await archiveDialog.getByRole("searchbox").fill("pending query");
  writeFileSync(snapshot,JSON.stringify(saved));
  await win.evaluate(id=>window.switchyard.code("rename",{id,title:"Long session"}),id);
  await expect(ui("earlier")).toBeVisible();
  await expect(archiveDialog.getByRole("searchbox")).toHaveValue("pending query");
  await archiveDialog.getByRole("button",{name:"Close session memory"}).click();
  const earlier = mainTranscript.locator(".ct-note").filter({hasText:/^Earlier step /});
  for (let page=0; page<8 && await ui("earlier").count(); page++) {
    await mainTranscript.evaluate(el=>{
      el.scrollTop=0;
      return new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    });
    const count = await earlier.count();
    const anchor = mainTranscript.getByText(await earlier.first().innerText(),{exact:true});
    const before = (await anchor.boundingBox()).y;
    await ui("earlier").click();
    await expect.poll(()=>earlier.count()).toBeGreaterThan(count);
    const after = (await anchor.boundingBox()).y;
    assert.ok(Math.abs(after-before)<2,`Loading page ${page} moved the reader from ${before} to ${after}`);
  }
  await expect(ui("earlier")).toHaveCount(0);
  assert.deepEqual(await earlier.allTextContents(),past.map(e=>e.text));
  await mainTranscript.getByRole("button",{name:"Jump to latest message"}).click();
  await expect(mainTranscript.getByText(recovered)).toBeInViewport();
  console.log("Scrollback pages, reading position and return to latest passed");

  await win.locator('[data-session="' + side.id + '"]:visible').click();
  await expect(ui("recovery")).toContainText("Wait for me.");
  await ui("resume").click();
  await expect(mainTranscript).toContainText("Reviewed the interrupted conversation.");
  await expect(ui("recovery")).toHaveCount(0);
  assert.match(requests.at(-1).messages.at(-1).content,/Wait for me/);
  assert.ok(!requests.at(-1).tools.some(t=>["edit_file","run_command"].includes(t.function.name)));
  assert.ok(!JSON.stringify(requests.at(-1)).includes(note));
  console.log("Explicit checkpoint recovery and per-turn settings passed");

  // Only an explicit ACP turn with a fresh native Full access confirmation
  // may use Deep build. Its opt-in never selects previews or specialists.
  await ui("new-session").click();
  const setProvider = async provider => {
    await ui("model").click();
    await win.locator('[data-provider="'+provider+'"]:visible').first().click();
  };
  const setAccess = async access => {
    await ui("access").click();
    await win.locator('[data-access="'+access+'"]:visible').click();
  };
  await setProvider("local_acp");
  await ui("access").click();
  await expect(ui("deep-build")).toHaveCount(0);
  await win.locator('[data-access="full_access"]:visible').click();
  await ui("access").click();
  const forms = win.getByRole("checkbox",{name:/Try forms offline/});
  await expect(ui("deep-build")).not.toBeChecked();
  await expect(forms).toHaveCount(0);
  await ui("deep-build").click();
  await expect(ui("deep-build")).toBeChecked();
  await expect(forms).not.toBeChecked();
  await forms.check();
  await review.click();
  await expect(forms).toHaveCount(0);
  await review.click();
  await expect(forms).not.toBeChecked();
  await forms.check();
  await ui("deep-build").click();
  await expect(forms).toHaveCount(0);
  await ui("deep-build").click();
  await expect(forms).not.toBeChecked();
  await forms.check();
  await expect(ui("share-images")).not.toBeChecked();
  await expect(ui("specialists")).not.toBeChecked();
  await win.keyboard.press("Escape");
  await ui("deep-active").click();
  await expect(ui("deep-active")).toHaveCount(0);
  await ui("access").click();
  await ui("deep-build").click();
  await expect(forms).not.toBeChecked();
  await forms.check();
  await ui("share-images").click();
  await ui("specialists").click();
  await win.locator('[data-access="workspace_write"]:visible').click();
  await setAccess("full_access");
  await expect(ui("deep-active")).toHaveCount(0);
  await ui("access").click();
  await expect(ui("share-images")).not.toBeChecked();
  await expect(ui("specialists")).not.toBeChecked();
  await ui("deep-build").click();
  await expect(forms).not.toBeChecked();
  await forms.check();
  await win.keyboard.press("Escape");
  await setProvider("local");
  await setProvider("local_acp");
  await expect(ui("access")).toContainText("Choose access");
  await ui("access").click();
  await expect(win.locator('[data-access="read_only"]')).toHaveCount(0);
  await win.locator('[data-access="full_access"]:visible').click();
  await expect(ui("deep-active")).toHaveCount(0);
  await ui("access").click();
  await ui("deep-build").click();
  await expect(forms).not.toBeChecked();
  await forms.check();
  await win.keyboard.press("Escape");
  await ui("prompt").fill("Improve the calendar workflow logic.");
  await win.locator('[data-session="'+side.id+'"]:visible').click();
  await expect(ui("transcript")).toBeVisible();
  await ui("new-session").click();
  await expect(ui("prompt")).toHaveValue("Improve the calendar workflow logic.");
  await expect(ui("deep-active")).toHaveCount(0);
  await ui("access").click();
  await ui("deep-build").click();
  await expect(forms).not.toBeChecked();
  await forms.check();
  await capture("deep-build");
  await win.keyboard.press("Escape");
  await expect(ui("deep-active")).toContainText("Deep build + forms");
  await app.evaluate(({dialog})=>{
    let first = true;
    dialog.chooseCodeApproval = async (_win,options) => {
      if (!options.detail.includes("Deep build") || !options.detail.includes("Local ACP") ||
          options.detail.includes("Try forms offline")!==first ||
          /screenshots|specialist/.test(options.detail) || options.defaultId!==0 || options.cancelId!==0) {
        throw Error("Unexpected Deep build confirmation");
      }
      first = false;
      return {response:1};
    };
  });
  await ui("submit").click();
  await expect(mainTranscript).toContainText("Calendar review complete.");
  await expect.poll(async () => (await session()).state).toBe("idle");
  await mainTranscript.locator("[data-code=activity-log]").last().click();
  await expect(mainTranscript).toContainText("Workflow review");
  await expect(mainTranscript).not.toContainText("build_review");
  await ui("access").click();
  await expect(ui("deep-build")).not.toBeChecked();
  await ui("deep-build").click();
  await expect(forms).not.toBeChecked();
  await capture("deep-turn");
  await win.keyboard.press("Escape");
  await ui("prompt").fill("Review keyboard navigation.");
  await ui("submit").click();
  await expect(mainTranscript).toContainText("Review keyboard navigation.");
  await expect.poll(async () => (await session()).state).toBe("idle");
  await mainTranscript.locator("[data-code=activity-log]").last().click();
  await expect(mainTranscript).toContainText("Deep build skipped");
  await expect(ui("deep-active")).toHaveCount(0);
  await ui("access").click();
  await expect(ui("deep-build")).not.toBeChecked();
  await win.keyboard.press("Escape");
  await swarmCheck();
  console.log("Deep build ACP and offline forms opt-ins, native consent, independent switches and reset passed");
  await mode("switchyard").click();
  await expect(win.locator(".bar .resume:visible")).toBeVisible();
  console.log("Square portraits, independent Code sessions, Full access confirmation and commands passed");
  assert.equal(app.windows().length, 1);
  assert.deepEqual(await win.evaluate(() => window.__switchyardErrors), []);
  assert.ok(!JSON.stringify(requests).includes("not-for-the-model"));
  console.log("Project changes, file search, thread continuity and cancellation passed");
  }
  }
} finally {
  api.close();
  api.closeAllConnections();
  try { await app?.close(); }
  finally { rmSync(temp, { recursive: true, force: true }); }
}
