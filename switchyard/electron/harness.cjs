// In-process Switchyard Harness. Only main sees the model registry and live handles.
const { ipcMain } = require("electron");
const { which, userPath } = require("./userpath.cjs");
const os = require("node:os");


exports.create = ({ core, coreFor, LOC, SMOKE, SMOKE_WRITES, send, extra, busy, onConnections }) => {
  let state = "off", since = Date.now(), error = null, active, discovery, booting;
  const runs = new Map(), plans = new Map();
  const status = () => ({ state, since, error, home: LOC.home, engine: "Switchyard", codex: active?.sources.codex.command ?? null, settingsFile: "" });
  const publish = (next, problem = null) => {
    state = next; error = problem; since = Date.now();
    send("switchyard:harness:state", status());
  };
  const builtin = (id, command, models) => ({ id, kind: "builtin", command, enabled: !!command, models,
    error: command ? null : "Install "+(id === "claude" ? "Claude Code" : "Codex")+" and sign in, or choose another source in Models." });
  const usage = () => ({ providers: [...plans].map(([providerId, p]) => ({providerId,usage:{windows:{
    fiveHour: {usedPercent: Date.now()-p.ts < 5*3600000 ? p.fiveHour : null},
    weekly: {usedPercent: Date.now()-p.ts < 7*86400000 ? p.weekly : null},
  }}})) });
  async function load() {
    publish("starting");
    discovery?.abort();
    discovery = new AbortController();
    const {signal} = discovery;
    try {
      const [{harness},claude,codex,list,PATH] = await Promise.all([core(),which("claude"),which("codex"),extra(),userPath()]);
      if (signal.aborted) return;
      const sources = Object.create(null);
      const native=async(id,local)=>{
        const saved=list.find(s=>s.kind==='builtin'&&s.managed&&s.id===id);
        if(!saved)return local;
        const {verify,catalogue}=await import('../core/agent/managed.mjs');
        const hash=catalogue().find(s=>s.id===id)?.artifact.binaryHash;
        if(!hash||hash!==saved.binaryHash)return local;
        try{await verify(saved.command,hash);return saved.command;}catch{return local;}
      };
      sources.claude = builtin("claude",await native("claude",claude),["anthropic/sonnet-5-5","anthropic/opus-5-5"]);
      sources.codex = builtin("codex",await native("codex",codex),[]);
      for (const s of list) {
        if (s.id==="claude" || s.id==="codex" || s.kind!=="agent" || !["gemini","grok","devin"].includes(s.id)) continue;
        sources[s.id]={...s,enabled:true,models:s.models??[],args:s.args??(s.id==="opencode"?["acp"]:[])};
      }
      const {poolFor}=await import('../core/agent/router.mjs');
      for(const src of Object.values(sources))src.quotaPool=poolFor(src);
      active = { sources, PATH, onPlan: (id,windows) => plans.set(id,{...windows,ts:Date.now()}) };
      publish("ready");
      // Company ACP discovery and the Code picker share one in-flight
      // request. Built-in Code catalogues never replace the company policy.
      active.refreshModels = async (id,force=false) => {
        if (signal.aborted || !Object.hasOwn(sources,id)) return;
        if (SMOKE && process.env.SWITCHYARD_SMOKE_DISCOVERY!=="1") return;
        const source=sources[id];
        if (!source.enabled) return;
        if (source.probing) return source.probing;
        const ttl=force ? 0 : source.catalogueError ? 15000 : 300000;
        if (Date.now()-source.checkedAt<ttl) return;
        const probe=AbortSignal.any([signal,AbortSignal.timeout(source.managed?60000:15000)]);
        source.probing=(async()=>{
          try {
            if (source.kind==="agent") {

              const {inspectAgent,codingDefault}=await import('../core/agent/external.mjs');
              const fs=require('node:fs/promises');
              const cwd=await fs.mkdtemp(require('node:path').join(os.tmpdir(),'sy-discovery-'));
              const info=await inspectAgent({id,command:source.command,args:source.args,binaryHash:source.binaryHash,cwd,signal:probe,env:{...process.env,PATH}})
                .finally(()=>fs.rm(cwd,{force:true,recursive:true,maxRetries:2}).catch(()=>{}));
              if(signal.aborted)return;
              source.models=info.models;
              source.defaultModel=codingDefault(info.current,info.models);
              source.replacesDefault=source.defaultModel!==info.current;
              source.efforts={'':info.levels,...(info.current?{[info.current]:info.levels}:{})};
              source.supportsImages=info.images;
              // Some agents open a session with an expired login. A refusal of a
              // real request outranks that until a sign-in or a reply succeeds.
              require('./agent-status.cjs').ready(source);
              source.error=null;
            } else {
              const {vendorModels}=await import("../core/agent/code-models.mjs");
              source.codeCatalogue=await vendorModels({id,command:source.command,PATH,signal:probe});
            }
            source.catalogueError=false;
          } catch (e) {
            if(signal.aborted)return;
            if(source.kind==='agent')require('./agent-status.cjs').failure(source,e);
            else source.readiness=/sign in/i.test(e.message)?'needs sign-in':'unavailable';
            source.catalogueError=true;
            if (source.kind==="agent") source.error="Could not refresh the agent model list.";
          } finally { source.checkedAt=Date.now(); }
        })().finally(()=>{delete source.probing;});
        return source.probing;
      };
      // Thinking levels depend on the model, so ask only for the one selected.
      const inspecting=new Map();
      active.inspectModel=async(id,model)=>{
        const source=Object.hasOwn(sources,id)&&sources[id];
        if(signal.aborted||!source?.enabled||source.kind!=="agent"||typeof model!=="string")return;
        if(SMOKE && process.env.SWITCHYARD_SMOKE_DISCOVERY!=="1")return;
        if(!source.efforts)await active.refreshModels(id);
        if(signal.aborted||!source.efforts||Object.hasOwn(source.efforts,model)||!source.models.includes(model))return;
        const catalogue=source.models;
        const key=JSON.stringify([id,model,source.checkedAt]);
        if(!inspecting.has(key))inspecting.set(key,(async()=>{
          const {inspectAgent}=await import('../core/agent/external.mjs');
          const fs=require('node:fs/promises');
          const cwd=await fs.mkdtemp(require('node:path').join(os.tmpdir(),'sy-discovery-'));
          try{
            const info=await inspectAgent({id,command:source.command,args:source.args,binaryHash:source.binaryHash,cwd,model,
              signal:AbortSignal.any([signal,AbortSignal.timeout(30000)]),env:{...process.env,PATH}});
            if(source.models===catalogue)source.efforts={...source.efforts,[model]:info.levels};
          }catch{/* The composer hides the control and the agent keeps its default. */}
          finally{await fs.rm(cwd,{force:true,recursive:true,maxRetries:2}).catch(()=>{});}
        })().finally(()=>inspecting.delete(key)));
        return inspecting.get(key);
      };
      if(!SMOKE||process.env.SWITCHYARD_SMOKE_DISCOVERY==="1")
        void require('./agent-status.cjs').restore(active,signal,onConnections);
    } catch (e) { if (!signal.aborted) publish("down",e.message); }
  }
  function boot() {
    if (runs.size || busy?.()) throw new Error("Stop active runs before reloading Models.");
    return booting ??= load().finally(()=>{booting=null;});
  }
  async function startRun(opts) {
    const {harness}=await coreFor(opts.home);
    if (state!=="ready") throw new Error(error || "Harness is starting");
    const h=harness.startHarnessRun({...opts,engine:active,onExit:data=>{
      runs.delete(data.id);
      opts.onExit?.(data);
    }});
    runs.set(h.runId,{h,home:opts.home,stateDir:opts.stateDir});
    return h;
  }
  function engineConfig() {
    const providers=Object.create(null);
    for (const s of Object.values(active?.sources??{})) providers[s.id]={enabled:s.enabled,readiness:s.readiness,checkingConnection:s.checkingConnection,...require('./agent-status.cjs').publicStatus(s),models:s.models.map(id=>({id,enabled:true}))};
    return {providers};
  }
  async function providers() {
    const {harness}=await core();
    return Object.values(active?.sources??{}).map(s=>({
      providerId:s.id,enabled:s.enabled,credentials:!s.enabled?"missing":s.kind==="key"?"available":"unknown",
      ...harness.planWindows(usage(),s.id),
    }));
  }
  const planPause=async id=>(await core()).harness.planPaused(usage(),id);
  const current=r=>r && r.home===LOC.home && r.stateDir===LOC.stateDir;
  const session=id=>[...runs.values()].find(r=>current(r)&&r.h.sessionId===id)?.h;
  function questions(ids) {
    const out={};
    if (Array.isArray(ids)) for (const id of ids.slice(0,32)) {
      const q=session(id)?.question();
      if (q) out[id]=q.title.slice(0,300);
    }
    return out;
  }
  const windows = new WeakSet();
  function handle(channel,fn,write=false) {
    ipcMain.handle("switchyard:harness:"+channel,(e,...args)=>{
      if (!windows.has(e.sender) || e.senderFrame !== e.sender.mainFrame) throw new Error("Harness requires the Switchyard window");
      if (write && SMOKE && !SMOKE_WRITES) throw new Error("Read-only smoke test");
      return fn(...args);
    });
  }
  handle("status",status);
  handle("providers",providers);
  handle("restart",async ()=>{await boot();return state==="ready";},true);
  handle("question",id=>session(id)?.question()??null);
  handle("answer",(id,q,value)=>{
    const answered=session(id)?.answer(q,value)??false;
    if (answered) send("switchyard:harness:notice",{kind:"answered",sessionId:id,title:null,agentId:null});
    return answered;
  },true);
  handle("steer",(id,value)=>{const r=runs.get(id);return current(r)?r.h.steer(value):false;},true);
  async function shutdown() {
    discovery?.abort();
    const handles=[...runs.values()].map(r=>r.h);
    for (const h of handles) h.stop("Switchyard closed");
    await Promise.allSettled(handles.map(h=>h.done));
    active=null; state="off";
  }
  // Shared by Code and Raise in main only. Credentials never cross the renderer bridge.
  async function engineForSession() {
    if (booting) await booting;
    if (state !== "ready" || !active) throw new Error(error || "Harness is starting");
    return active;
  }
  return {engineForSession,engineForRaise:engineForSession,registerWindow: win=>windows.add(win.webContents),boot,reboot:boot,status,providers,startRun,engineConfig,planPause,shutdown,questions};
};
