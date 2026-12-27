// Models in the desktop app (core/models.mjs holds the catalogue and the rules): which of the founder's own model
// sources are on, their keys in this computer's key vault, and the engine config that follows from them. The engine
// reads its config when it starts, so a change is saved first and applied by restarting the engine (Apply).
const { ipcMain, app } = require("electron");
const { execFile } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { which } = require("./userpath.cjs");

exports.create = function create({ SMOKE, send, hx, busy }) {
  const DIR = path.join(app.getPath("userData"), "models");
  const FILE = path.join(DIR, "models.json");
  const handle = (ch, fn) => ipcMain.handle(`switchyard:models:${ch}`, (e, arg) => fn(arg ?? {},e.sender));
  let modp = null;
  const M = () => (modp ??= import(pathToFileURL(path.join(__dirname, "..", "core", "models.mjs")).href));
  const {versionCache}=require("./provider-store.cjs");
  const read = () => { try { const j = JSON.parse(fs.readFileSync(FILE, "utf8")); return j && typeof j.sources === "object" ? j : { sources: {} }; } catch { return { sources: {} }; } };
  const write = (st) => { fs.mkdirSync(DIR, { recursive: true, mode: 0o700 }); fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(st, null, 2), { mode: 0o600 }); fs.renameSync(`${FILE}.tmp`, FILE); };
  const noWrites = () => { if (SMOKE && !process.env.SWITCHYARD_SMOKE_ACCOUNT) throw new Error("smoke runs don't change model sources"); };
  const mark = list => crypto.createHash("sha256").update(JSON.stringify(list)).digest("hex");
  let applied = null;
  const installs=new Map();
  const nativeStatus=new Map();
  const included=()=>import('../core/agent/bundled.mjs');
  async function configured() {
    const m=await M();
    const saved=read();
    const list=m.usable(Object.values(saved.sources));
    // Paths to bundled files change across application updates and moves.
    for(const source of list)if(source.included){
      const {pins,sourceDir}=await included();
      const p=Object.hasOwn(pins,source.id)&&pins[source.id];
      if(!p)throw Error('Unknown included agent');
      source.command=path.join(app.isPackaged?path.join(process.resourcesPath,'agent-bundles'):sourceDir,source.id,p.entry);
      source.binaryHash='included:'+source.id;
      source.version=p.version;
    }
    return list;
  }
  async function extra() {
    const list = await configured();
    applied = mark(list);
    const restore=new Set(read().connectedAgents??[]);
    return list.map(s=>s.kind==='agent'&&restore.has(s.id)?{...s,restoreConnection:true}:s);
  }
  async function pending() { return mark(await configured()) !== applied; }

  const version = (bin) => new Promise((ok) => execFile(bin, ["--version"], { timeout: 4000 }, (e, out) => ok(e ? null : String(out).trim().split("\n")[0].slice(0, 60))));
  const versions=versionCache(version);
  const agentBin=(_id,command)=>which(command);
  async function state() {
    const m=await M(), st=read();
    const hstatus = hx().status(); const cfg = await hx().engineConfig();
    const rows = await Promise.all(m.sourcesView().map(async (s) => {
      const on = s.kind === "builtin" ? true : Boolean(st.sources[s.id]); const saved = st.sources[s.id] ?? null;
      const bin = saved?.managed?saved.command:s.command ? await agentBin(s.id,s.command) : null;
      const p = cfg?.providers?.[s.id] ?? null;
      const models = (p?.models ?? []).filter((x) => x.enabled).map((x) => x.id);
      return { ...s, on, installed: s.kind === "key" ? true : Boolean(bin), path: bin, readiness:nativeStatus.get(s.id)??p?.readiness,connectionIssue:p?.connectionIssue,loginConfirmed:p?.loginConfirmed,checkingConnection:p?.checkingConnection,managed:saved?.managed,version: saved?.managed?saved.version:bin && s.kind === "builtin" ? await versions.get(bin) : null,
        hasKey: false, baseUrl: saved?.baseUrl ?? s.baseUrl, models: saved?.models ?? [], inEngine: Boolean(p) && p.enabled !== false, engineModels: models };
    }));
    const sources=rows.filter(s=>s.kind!=='agent'||s.installed||s.on||m.sourceEntry(s.id)?.signIn!=='Use the vendor’s own sign-in');
    const {catalogue}=await import('../core/agent/managed.mjs');
    const agents=[...(await included()).bundled(),...catalogue()].map(({artifact,...item})=>({...item,installed:st.sources[item.id]?.managed===true,
      updating:installs.has(item.id),rollback:!!st.previous?.[item.id]}));
    for(const src of sources){
      if(!src.installed||agents.some(a=>a.id===src.id))continue;
      agents.push({id:src.id,name:src.name,installed:false,rollback:false,version:'',license:'Local copy'});
    }
    return {vaultLocked:false,agents,loginIds:SMOKE?[]:login.ids,sources,engine:hstatus.state,pending:await pending(),busy:busy(),vault:"none",readOnly:SMOKE&&!process.env.SWITCHYARD_SMOKE_ACCOUNT};
  }
  const changed = async () => { const s = await state(); send("switchyard:models:update", s); return s; };

  handle("state", state);
  const login=require('./agent-login.cjs');
  handle('cancelLogin',({id},sender)=>login.cancel(sender,id));
  handle("probeAgent",async({id,signIn=false,reopen=false},sender)=>{
    if(!(await M()).sourceEntry(id))throw Error("Unsupported community provider.");
    if(reopen)return login.reopen(sender,id);
    noWrites();
    const eng=await hx().engineForSession();
    if(id==='claude'||id==='codex'){
      if(SMOKE || !eng.sources[id]?.enabled)throw Error('Native provider unavailable.');
      const {authenticate}=require('./code-login.cjs');
      const result=signIn?await login.withLogin(sender,id,signal=>authenticate(eng,id,signal,'connect')):await authenticate(eng,id,AbortSignal.timeout(15000),'check');
      nativeStatus.set(id,result==='signedOut'?'needs sign-in':'signed in');
      if(result!=='signedOut')await eng.refreshModels(id,true);
      return changed();
    }
    if(!Object.hasOwn(eng.sources,id)||eng.sources[id].kind!=='agent')throw Error("Apply this agent first.");
    if(signIn){
      const source=eng.sources[id];
      // Signing in never restarts the engine, so other agents can keep working.

      if(SMOKE || !source.enabled)
        throw Error('Check this agent while idle before signing in.');
      await login.withLogin(sender,id,async (signal,remember)=>{
        try{await login.launch(source,signal,remember);}
        catch(error){
          if(!['GOOGLE_PROJECT','GOOGLE_ACCESS'].includes(error.code))throw error;
          require('./agent-status.cjs').failure(source,error);
          return;
        }
        signal.throwIfAborted();
        if(source.probing)await source.probing;
        signal.throwIfAborted();
        require('./agent-status.cjs').signedIn(source);
        await eng.refreshModels(id,true);
        if((source.readiness==='session ready'||source.loginConfirmed)&&!signal.aborted&&!sender.isDestroyed()){
          const win=require('electron').BrowserWindow.fromWebContents(sender);
          if(win){if(win.isMinimized())win.restore();win.show();win.focus();}
        }
      });
    }else await eng.refreshModels(id,true);
    const agent=eng.sources[id];
    if(!SMOKE&&agent.managed&&(agent.readiness==='session ready'||agent.loginConfirmed)){
      const st=read();
      if(st.sources[id]?.managed&&!(st.connectedAgents??[]).includes(id)){
        st.connectedAgents=[...(st.connectedAgents??[]),id];
        write(st);
      }
    }
    return changed();
  });
  handle("cancelInstall",({id})=>{installs.get(id)?.abort();});
  handle("installAgent",async({id})=>{
    noWrites();
    if(!(await M()).sourceEntry(id))throw Error("Invalid agent.");
    if(installs.has(id))throw Error("Setup is already running.");
    const controller=new AbortController();
    installs.set(id,controller);
    try {
      const {install}=await import('../core/agent/managed.mjs');
      const bundle=await included();
      const src=bundle.bundled().some(b=>b.id===id)?await bundle.includedSource(id):await install(path.join(DIR,'agents'),id,{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(240000)])});
      controller.signal.throwIfAborted();
      const st=read(),old=st.sources[id];
      if(old&&!old.managed)throw Error('Turn off your existing source first. Your installation is unchanged.');
      if(old && !src.included && old.command!==src.command)(st.previous??={})[id]=old;
      st.sources[id]=src;write(st);
    }finally{installs.delete(id);}
    return changed();
  });
  handle("rollbackAgent",async({id})=>{
    noWrites();
    const st=read(),old=st.previous?.[id];
    if(!old?.managed || !st.sources[id]?.managed)throw Error('No previous managed version.');
    await (await import('../core/agent/managed.mjs')).verify(old.command,old.binaryHash);
    st.previous[id]=st.sources[id];st.sources[id]=old;write(st);
    return changed();
  });
  handle("scan", () => { versions.clear(); return changed(); });
  /** Turn a source on (or change it): { id, models?, baseUrl?, key?, name?, command?, args? }. */
  handle("enable", async (input) => {
    noWrites(); const m = await M();
    if(m.sourceEntry(input.id)?.kind!=="agent")throw Error("Choose a supported local agent.");
    const base = m.sourceEntry(input.id);
    const fields={id:input.id};
    if ((base?.kind ?? (input.command ? "agent" : "key")) === "agent") {
      const bin = await agentBin(input.id,base?.command ?? String(input.command ?? ""));
      if (!bin) throw new Error(`${base?.name ?? input.name ?? "that program"} is not installed on this computer${base?.install ? ` (${base.install})` : ""}`);
      fields.path = bin;
    }
    const src = m.cleanSource(fields);
    const st = read(); st.sources[src.id] = src; write(st);
    return changed();
  });
  handle("disable", async ({ id }) => {
    noWrites(); const st=read();delete st.sources[id];write(st);

    return changed();
  });
  handle("apply", async () => {
    noWrites();
    if (busy()) throw new Error("agents are working right now; apply when they finish, or press Stop first");
    await hx().reboot();
    for (let i = 0; i < 80 && hx().status().state === "starting"; i++) await new Promise((z) => setTimeout(z, 500));
    // each agent program is asked for its models just after the engine starts: give them a moment, then report
    setTimeout(() => void changed().catch(() => {}), 12_000); setTimeout(() => void changed().catch(() => {}), 40_000);
    return changed();
  });
  let pendingUpdate;
  function publishConnections(){
    if(pendingUpdate)return;
    pendingUpdate=setTimeout(()=>{
      pendingUpdate=null;
      void changed().catch(()=>{});
    },250);
  }
  return { extra, state, publishConnections };
};
