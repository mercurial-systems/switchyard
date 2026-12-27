// Code sessions live in Switchyard's private app data, never in a project or a
// company export. The renderer only supplies IDs from the native folder picker.
const fs = require("node:fs");
const path = require("node:path");
const recall=require("./code-recall.cjs");
const scrollback = require("./code-scrollback.cjs");
const progress = require("./code-progress.cjs");
const cards = require("./code-card.cjs");
const reports = require("./code-report.cjs");
const continuity = require("./code-continuity.cjs");
const { createHash, randomUUID } = require("node:crypto");

const digest=data=>createHash("sha256").update(JSON.stringify(data)).digest("hex");
// Keep route identities outside the transcript. A model alias can resolve
// differently after a catalogue refresh, even with the same display name.
function seatKey(source,model,effort,scope){
  const selected=model || source.defaultModel;
  const resolved=source.codeCatalogue?.find(row=>selected?row.value===selected:row.isDefault);
  return digest([source.id,scope,source.binaryHash,model||"",selected,resolved?.resolved??resolved?.value,effort??""]);
}
const restoreTeam="Restore the original Mega Cook team, models and thinking levels, or describe the task again.";
const validId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
// Interrupted turns are visible in the transcript but absent from model history.
const continuation = /^(?:please\s+)?(?:continue|resume|keep going|try again|retry|go on|carry on|move on|pick up where (?:you|we) left off)(?:(?:\s*[,;.!…–—-]\s*|\s+)(?:and\s+)?(?:move on|keep going|go on|carry on|please|with (?:the )?(?:task|swarm|project)))?[.!…\s]*$/i;
async function retryGoal(store,thread){
  const row=thread.retrySnapshot ? thread.retargetGoal :
    await store.recall(thread,{action:"retry",event:thread.swarmGoal??thread.checkpoint?.from});
  if(!Number.isSafeInteger(row?.n) || !recall.safe(row.text) || !row.text.trim() ||
     reports.request(row.text) || continuation.test(row.text.trim()) || row.text.includes("\n\n📎 "))
    throw Error("The original Mega Cook request is unavailable or ambiguous. Describe the task again.");
  return row;
}
// Refreshes can mutate a provider object in place. Keep in-flight dispatch
// and its window bound to the configuration that received this history.
function snapshotSource(source){
  return {...source,args:Array.isArray(source.args)?[...source.args]:source.args,
    codeCatalogue:source.codeCatalogue?.map(row=>({...row}))};
}
const retryRequest=row=>"Continue the interrupted task. Check what actually exists in the project first. Original request:\n"+row.text;
const running = t => t.state === "running" || t.state === "waiting";
const header = ({report, swarm, events, question, history, activity, previewOptOut, pageEnds, checkpoint, archiveStart, continuityScope, retargetGoal, swarmGoal, ...thread}) => thread;
const detail = ({history, activity, previewOptOut, pageEnds, checkpoint, archiveStart, continuityScope, retargetGoal, swarmGoal, ...thread}) => ({
  ...thread,
  // Older sessions also stored reports for ordinary answers.
  report:reports.present(thread.report,thread.swarm) ? thread.report : undefined,
  swarm:thread.swarm && {...thread.swarm,nodes:progress.namedNodes(thread.swarm.nodes)}, earlier:pageEnds?.at(-1) ?? 0, recovery:continuity.recovery({...thread,checkpoint,continuityScope}),
});
const message = e => e?.message || "Code session failed.";
function input(value, limit, label) {
  if (typeof value !== "string" || !value.trim() || value.length > limit || value.includes("\0")) {
    if (!Number.isFinite(limit)) throw Error("Enter a valid "+label+".");
    throw Error("Enter a " + label + " up to " + limit + " characters.");
  }
  return value.trim();
}

// Keep only summaries and active turns in memory. Replace complete snapshots
// atomically at turn boundaries so a crash never leaves half a JSON document.
function companyDirectory(userData, ctx) {
  const hash = createHash("sha256").update(fs.realpathSync(ctx.home)).digest("hex");
  return path.join(userData,"code",hash);
}
async function threadStore(userData, ctx) {
  const dir = path.join(companyDirectory(userData,ctx), "threads");
  fs.mkdirSync(dir, {recursive:true,mode:0o700});
  const entries = new Map();
  const archive=recall.queue();
  function background(id){
    try {archive.schedule(file(id));}
    catch {console.warn("Could not schedule session indexing.");}
  }
  function file(id) {
    if (typeof id !== "string" || !validId.test(id)) throw Error("Invalid Code session.");
    return path.join(dir, id + ".json");
  }
  function read(id) {
    const t = JSON.parse(fs.readFileSync(file(id), "utf8"));
    if (t.id !== id || !Array.isArray(t.events) || !Array.isArray(t.history) || !scrollback.validPages(t.pageEnds)) {
      throw Error("Invalid Code session data.");
    }
    return t;
  }
  function write(t,initial = false,flush = false) {
    const dest = file(t.id);
    let snapshot = t;
    if (!running(t)) {
      try { snapshot = scrollback.stage(dest,t); }
      catch { console.warn("Could not page Code scrollback. Keeping the full transcript.",t.id); }
    }
    if (!initial || snapshot !== t) scrollback.replace(dest,snapshot,flush || snapshot !== t);
    entries.set(t.id, header(snapshot));
    if(!initial && !running(snapshot))background(t.id);
  }
  // Approval lives outside editable/imported transcripts. Never persist provider
  // arguments (which may contain credentials) or trust a renderer access flag.
  const grantPath=id=>file(id)+".access";
  const identity=t=>digest([dir,t.id,t.projectId,t.providerId,t.model,t.agentId]);
  function approved(t,scope) {
    if(!t || t.access!=="full_access") return false;
    try {
      const saved=JSON.parse(fs.readFileSync(grantPath(t.id),"utf8"));
      return saved.identity===identity(t) && (scope===undefined || saved.scope===digest(scope));
    } catch {return false;}
  }
  function retryGrant(t,seats,goal){
    let saved;
    try { saved=JSON.parse(fs.readFileSync(grantPath(t.id),"utf8")); }
    catch { throw Error(restoreTeam); }
    const retry=saved?.retry;
    if(!retry || t.access!=="full_access" || saved?.identity!==identity(t) || retry.event!==goal.n ||
       t.swarmGoal!==goal.n || !/^[a-f0-9]{64}$/.test(retry.request) ||
       JSON.stringify(retry.seats)!==JSON.stringify(seats))throw Error(restoreTeam);
    return retry.request===digest(goal.text);
  }
  function grant(t,scope,retry) {
    scrollback.replace(grantPath(t.id),{identity:identity(t),scope:digest(scope),retry},true);
  }
  function revoke(id) {fs.rmSync(grantPath(id),{force:true});}
  const files=await fs.promises.readdir(dir,{withFileTypes:true});
  const indexed=await require("./session-index.cjs").scan(dir,files);
  let reads=0;
  for (const f of files) {
    if(f.isDirectory() && f.name.endsWith(".json.recall")){
      const id=f.name.slice(0,-12);
      if(validId.test(id) && !fs.existsSync(file(id)))archive.remove(file(id));
    }
    // Finish a deletion interrupted after unlinking its head.
    if (f.isDirectory() && f.name.endsWith(".json.pages")) {
      const id = f.name.slice(0,-11);
      if (validId.test(id) && !fs.existsSync(file(id))) {
        try { scrollback.remove(file(id)); }
        catch { console.warn("Could not delete Code scrollback",id); }
      }
    }
    if (!f.isFile() || !f.name.endsWith(".json")) continue;
    const id = f.name.slice(0,-5);
    if (!validId.test(id)) continue;
    if(indexed.has(id)) {
      entries.set(id,header(indexed.get(id)));
      continue;
    }
    // Keep the fallback responsive on machines without the Rust helper.
    if(++reads%4===0) await new Promise(resolve=>setImmediate(resolve));
    try {
      const t = read(id);
      if (running(t)) {
        t.state = "stopped";
        delete t.queuedForEdits;
        if (t.swarm && t.swarm.phase!=="Applied") {
          t.swarm.phase="Stopped";
          t.swarm.running=0;
          for (const n of t.swarm.nodes) if (["queued","running"].includes(n.status)) n.status="stopped";
        }
        for (const event of t.events) {
          if (event.type==="tool" && ["running","pending","in_progress"].includes(event.status)) event.status = "stopped";
        }
        t.question = null;
        t.events.push({type:"note", text:"Switchyard closed before this turn finished."});
        write(t);
      } else write(t,true);
    } catch { console.warn("Could not load a Code session", id); }
  }
  for(const id of entries.keys())background(id);
  return {
    async recall(t,args,signal){
      if(!entries.has(t.id))throw Error("Session was deleted.");
      return archive.schedule(file(t.id),{...args,id:t.id,projectId:t.projectId,providerId:t.providerId,scope:t.continuityScope},signal);
    },
    close:archive.close,entries, write, approved, grant, retryGrant, revoke, dir:path.dirname(dir),
    earlier: (t,before) => scrollback.earlier(file(t.id),t,before),
    get(id) {
      if (!entries.has(id)) throw Error("Code session not found in this company.");
      return read(id);
    },
    remove(id) {
      if (!entries.has(id)) throw Error("Code session not found in this company.");
      revoke(id);
      fs.rmSync(file(id)+".swarm",{recursive:true,force:true});
      fs.unlinkSync(file(id));
      entries.delete(id);
      archive.remove(file(id));
      scrollback.remove(file(id));
    },
  };
}

function overlaps(a,b) {
  const within = (parent,child) => {
    const rel = path.relative(parent,child);
    return !path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + path.sep);
  };
  return within(a,b) || within(b,a);
}

exports.create = ({importHome,active,hx,canRun,userData,projects,send,onRelease,checkWebsite}) => {
  const libraries=new WeakMap();
  // A draft never grants access by itself. A one-use approval is bound to
  // the current shell document and the validated execution context.
  const swarmApprovals=new WeakMap();
  const stores = new Map(), runs = new Map(), opening = new Set();
  // Screenshots can include project data. Keep only a few recent renders in
  // memory. Never put their bytes into the company log or the model history.
  const previews = new Map();
  function dropPreviews(ctx,projectId,id) {
    for (const [key,item] of previews) {
      if (item.ctx===ctx && item.projectId===projectId && (!id || item.id===id)) previews.delete(key);
    }
  }
  function cachePreview(ctx,thread,screenshots) {
    const bytes = screenshots.reduce((n,png)=>n+png.length,0);
    if (bytes > 16*1024*1024) return;
    const key = randomUUID();
    previews.set(key,{ctx,id:thread.id,projectId:thread.projectId,screenshots,bytes});
    while (previews.size > 6 || [...previews.values()].reduce((n,p)=>n+p.bytes,0)>32*1024*1024) {
      previews.delete(previews.keys().next().value);
    }
    return key;
  }
  let closing = false;
  const runtime = () => import("../core/agent/code.mjs");
  const guard = ctx => {
    if (closing || ctx !== active()) throw Error("Open Code in the active company.");
  };
  const requireRun = ctx => {
    guard(ctx);
    if (!canRun(ctx)) throw Error("Code sessions cannot start in this window.");
  };
  const notify = (ctx,id) => {
    if (closing || active() !== ctx) return;
    try { send(ctx,{id}); } catch { /* Window closed while this turn was streaming. */ }
  };
  function reservations(home) {
    const local = [...runs.values()].filter(r => r.ctx.home === home);
    return {hasSessions:local.length>0,count:local.reduce((sum,r)=>sum+r.slots,0), hasAgent:id=>Boolean(id && local.some(r=>r.thread.agentId === id))};
  }
  function busy(home,projectId) {
    const matches = r => (!home || r.ctx.home === home) && (!projectId || r.projectId === projectId);
    return [...runs.values()].some(matches) || [...opening].some(matches);
  }

  function start(ctx, store, thread, launch, prompt, runCode, rememberCode, memory, resume, authority, scope) {
    let projectMemory;
    try { projectMemory = memory.recall(prompt); }
    catch { thread.events.push({type:"note",text:"Project memory is unavailable. Clear it to start fresh."}); }
    const activity = [thread.activity,projectMemory,launch.projectMap].filter(Boolean).join("\n");
    const fileActivity = [thread.activity,launch.projectMap].filter(Boolean).join("\n");
    const started=Date.now();
    delete thread.report;
    const folder=path.join(store.dir,"threads",thread.id+".json.swarm",memory.key);
    const hasSnapshot=()=>fs.existsSync(path.join(folder,"state.json"));
    if(launch.swarm) {
      const restore=continuation.test(prompt.trim()) && thread.swarm?.phase!=="Applied" &&
        thread.continuityScope===memory.key && hasSnapshot();
      if(!restore && hasSnapshot()) throw Error("This session has unpublished work. Continue it with Mega Cook or start a new session.");
      if(restore) {
        const refs=thread.swarm?.appRefs;
        if(refs) bindApps(launch.appRefs,refs,launch.swarmRequest+"\n"+thread.events
          .filter((e,i)=>e.type==="user" && (thread.pageEnds?.at(-1)??0)+i>=(thread.archiveStart??0))
          .map(e=>e.text).join("\n"));
        else launch.swarm.legacyBefore=fs.statSync(path.join(folder,"state.json")).mtimeMs;
      }
      launch.swarm.checkpoint={folder,resume:restore};
    }
    delete thread.swarm;
    delete thread.retrySnapshot;
    delete thread.retargetGoal;
    thread.checkpoint = continuity.begin(thread,prompt,resume,launch.source);
    const {id} = thread;
    const controller = new AbortController(), {signal} = controller;
    const queue = [], notes = [], steering = [], tools = new Map();
    let pending, finishTimer, changeTimer, outputSize = 0;
    const stop = (why = "Stopped by you.") => {
      if (!signal.aborted) controller.abort(new Error(why));
    };
    const save = (flush = false) => {
      clearTimeout(finishTimer);
      finishTimer = null;
      thread.updatedAt = Date.now();
      store.write(thread,false,flush);
    };
    const update = (immediate = false) => {
      thread.updatedAt = Date.now();
      store.entries.set(id, header(thread));
      if (immediate) {
        clearTimeout(changeTimer);
        changeTimer = null;
        save(true);
        notify(ctx,id);
      } else {
        // Coalesce token deltas before asking the renderer to read a snapshot.
        changeTimer ??= setTimeout(() => { changeTimer = null; notify(ctx,id); }, 65);
        finishTimer ??= setTimeout(() => {
          try { save(); } catch { stop("Could not save the Code session."); }
        }, 2000);
      }
    };
    const add = (type,text) => thread.events.push(type === "assistant"
      ? {type,text,agentId:thread.agentId,at:Date.now()} : {type,text,at:Date.now()});
    // Answers and steering are part of the current turn, even across reloads.
    const followMessage=(text,choice=false)=>thread.events.push({type:"user",text,at:Date.now(),inTurn:true,...(choice?{localChoice:true}:{})});
    const describeProgress=progress.coordinator(started);
    const toolTimes=new WeakMap();
    let nextUpdate=started+60000;
    const checkIn=(requested=false)=>{
      if(thread.queuedForEdits || signal.aborted || pending || (!requested && Date.now()<nextUpdate)) return;
      const text=describeProgress({now:Date.now(),toolTimes,swarm:thread.swarm,requested,
        actions:thread.swarm?undefined:thread.events.slice(startIndex).filter(e=>e.type==="tool")});
      if(!text) return;
      nextUpdate=Date.now()+60000;
      const title=thread.swarm?.phase;
      thread.events.push({type:"note",name:"progress",activity:progress.activityLine(thread.swarm),title:title==="Building"?"Implementation":title||(requested?"Status":"Progress"),text,agentId:thread.agentId});
      update();
    };
    let firstAction,limited=false,changedFiles=[],metered;
    launch.meter=(tokens,cost)=>{metered={tokens,cost};};
    // Discovery cannot see an expired login. Remember what a real request showed.
    const accountRejected=value=>{
      const source=launch.engine?.sources?.[thread.providerId];
      if(source?.kind!=="agent" || !value && !source.authRejected) return;
      if(value) source.authRejected=true;
      else delete source.authRejected;
      source.readiness=value?"needs sign-in":"session ready";
    };
    const markAction=()=>{firstAction??=Date.now()-started;};
    const onText = text => {
      if(text)markAction();
      if (signal.aborted || !text) return;
      nextUpdate=Date.now()+60000;
      outputSize += text.length;
      if (outputSize > 512000) return stop("Output limit reached. Continue in a new turn.");
      const last = thread.events.at(-1);
      if (last?.type === "assistant") last.text += text;
      else add("assistant", text);
      update();
    };
    const onTool = ({ id:callId, name, kind, title, status, path:rel, result, screenshots, notice }) => {
      if (signal.aborted) return;
      if (notice===true) {
        const text=String(title).slice(0,300);
        if(!thread.events.slice(startIndex).some(e=>e.type==="note" && e.text===text)) { add("note",text); update(); }
        return;
      }
      if (tools.size > 1024 || thread.events.length > 5000) return stop("Tool limit reached. Continue in a new turn.");
      const key = callId || randomUUID();
      let event = tools.get(key);
      if (!event) {
        event = {type:"tool", at:Date.now(), agentId:thread.agentId, name:(name || title || "Tool").slice(0,300), path:rel};
        thread.events.push(event);
        tools.set(key,event);
        toolTimes.set(event,Date.now());
      }
      const transition = event.status!==status || (rel && event.path!==rel);
      if (launch.source.kind==="agent" && typeof kind==="string") event.kind = kind.slice(0,32);
      if (rel) event.path = rel;
      if (["build_review","delegate_specialist","switchyard"].includes(name) && typeof title==="string") event.title = title.slice(0,100);
      if (name === "browser_check" && screenshots?.length) event.previewId = cachePreview(ctx,thread,screenshots);
      // Only direct API tools and the host verifier use this path. Model
      // command titles start with "$ ". Never promote adapter-supplied labels.
      if(launch.source.kind==="key"){
        if(["edit_file","read_file","undo_edit","create_directory"].includes(name) && continuity.fileName(event.path))
          event.hostFile=name;
        const check=name==="run_command"?title:name;
        if(recall.hostChecks.has(check) && ["check_syntax","browser_check","run_command"].includes(name))
          event.hostCheck=check;
      }
      event.status = status;
      event.text = String(result ?? title ?? "").slice(0,16000);
      outputSize += event.text.length;
      if (outputSize > 512000) return stop("Output limit reached. Continue in a new turn.");
      if (!["running","pending","in_progress"].includes(status)) tools.delete(key);
      // A missing capability is information, not an action that may be incomplete.
      if (status!=="unavailable") continuity.tool(thread.checkpoint,event,tools);
      // Flush intent before the native tool can act, and its outcome before
      // requesting more work. A torn turn can only leave an uncertain action.
      update(!!thread.checkpoint && !!transition);
    };
    const ask = async ({title,options}) => {
      signal.throwIfAborted();
      if (pending || typeof title !== "string" || !title.trim()) throw Error("Invalid or concurrent question.");
      thread.question = {id:randomUUID(), title:title.slice(0,4000), options};
      thread.state = "waiting";
      if (thread.checkpoint?.external) thread.checkpoint.waiting=true;
      add("note",thread.question.title);
      update(true);
      return new Promise((resolve,reject) => {
        const cancel = () => { pending = null; reject(signal.reason); };
        signal.addEventListener("abort",cancel,{once:true});
        pending = value => {
          signal.removeEventListener("abort",cancel);
          pending = null;
          resolve(value);
        };
      });
    };
    const answer = (questionId,value) => {
      const q = thread.question;
      if (!q || !pending || q.id !== questionId) throw Error("This question is no longer waiting.");
      const option = q.options?.find(o => o.id === value);
      if (q.options?.length && !option) throw Error("Choose a listed response.");
      const text = option?.label || input(value,8000,"reply");
      if (!option) { notes.push(text); continuity.steer(thread.checkpoint,text); }
      followMessage(text,!!option);
      thread.question = null;
      thread.state = "running";
      if (thread.checkpoint) delete thread.checkpoint.waiting;
      pending(option?.id ?? text);
      update(true);
    };
    const later=[];
    const steer = (text,refs,files) => {
      if (signal.aborted) throw Error("This turn is stopping. Your draft is still here.");
      text = input(text,Infinity,"direction");
      const attached=attachments({attachments:files},launch.codeFullAccess,launch);
      const suffix=attached?"\n\n📎 "+attached.references.map(f=>f.name).join(" · "):"";
      if(!attached && (reports.request(text) || progress.statusQuestion(text))) {
        followMessage(text);
        checkIn(true);
        update(true);
        return;
      }
      const separate=/^(?:\/next\b|(?:please\s+)?(?:separate(?:ly| task)|unrelated(?: task)?|next task|after (?:you(?:'re done| finish)|this (?:task|job|run))))[\s,:.-]+/i;
      const next=separate.test(text) || (attached && launch.profile().source!==launch.source && launch.profile().source.id!==launch.source.id) || ["Applying","Applied"].includes(thread.swarm?.phase);
      if(/^\/next\s*$/i.test(text)) throw Error("Add the task after /next.");
      const goal=text.replace(/^\/next\s+/i,"").trim();
      bindApps(next?new Map():launch.appRefs,refs,text);
      if(attached) launch.hasLiveFiles=true;
      const item={text:goal,refs,files,attached};
      if(next) {
        later.push(item);
        add("note","Queued after this task · "+goal+suffix);
      } else {
        followMessage(goal+suffix);
        queue.push(item);
        add("note",launch.swarm?"Queued for the next Mega Cook checkpoint. Active workers will finish their current step.":"Queued for the next agent step.");
        continuity.steer(thread.checkpoint,goal);
      }
      update(true);
    };
    const takeSteering=accept=>{
      const incoming=queue.splice(0);
      if(incoming.length) {
        const status=launch.swarm?"Mega Cook picked up your update.":"Agent picked up your update.";
        if(thread.events.at(-1)?.type==="note" && thread.events.at(-1).text.startsWith("Queued for the next"))
          thread.events.at(-1).text=status;
        else add("note",status);
        update();
      }
      return incoming.map(({text,refs,attached})=>{
        notes.push(text);
        steering.push(text);
        const direction=refs?.length?text+"\nUse the Switchyard MCP tools for these selected connection IDs: "+JSON.stringify(refs.map(r=>r.id)):text;
        return attached ? accept(direction,attached) : direction;
      });
    };
    const startIndex = thread.events.length;
    if(launch.swarm && !launch.swarm.checkpoint.resume)
      thread.swarmGoal=(!launch.retargeted && launch.retryGoal)?launch.retryGoal.n:(thread.pageEnds?.at(-1)??0)+startIndex;
    if(!launch.swarm)delete thread.swarmGoal;
    add("user",resume?.external ? "Review interruption." : resume?.reviewOnly ? "Review interrupted work in read-only mode."
      : resume ? "Resume interrupted work." : launch.retargeted ? launch.retryGoal.text : prompt);
    if(launch.attached) thread.events.at(-1).text+="\n\n📎 "+launch.attached.references.map(f=>f.name).join(" · ");
    if(launch.waitFor) {
      thread.queuedForEdits=true;
      add("note","Queued for project edits. This agent will start automatically when the current writer finishes.");
    }
    // Bind the actual event after routing/team notes, before any planner call.
    if(scope)store.grant(thread,scope,launch.swarm && !launch.swarm.checkpoint.resume ? {
      seats:launch.seatKeys,event:thread.swarmGoal,request:digest(launch.retryGoal?.text??prompt),
    }:undefined);
    else store.revoke(thread.id);
    save(true);
    const run = {ctx,workers:new Map(),slots:launch.swarm || launch.waitFor?0:1,projectId:thread.projectId,thread,root:launch.cwd,stop,answer,steer};
    run.profile=launch.changeProfile;
    runs.set(id, run);
    const progressTimer=setInterval(()=>checkIn(),5000);
    run.done = (async () => {
      try {
        if(launch.waitFor) {
          // Wait in submission order. Stop must release this child immediately,
          // without canceling its parent or letting a sibling jump the queue.
          const stopped=new Promise(resolve=>signal.addEventListener("abort",resolve,{once:true}));
          for(;;) {
            const ahead=[...runs.values()];
            const writer=ahead.slice(0,ahead.indexOf(run)).find(r=>r.thread.access!=="read_only" && overlaps(run.root,r.root));
            if(!writer) break;
            await Promise.race([writer.done,stopped]);
            signal.throwIfAborted();
          }
          await launch.recheck();
          signal.throwIfAborted();
          delete launch.waitFor;
          delete launch.recheck;
          delete thread.queuedForEdits;
          run.slots=1;
          add("note","Project available. Starting the assignment.");
          update(true);
        }
        changedFiles = [];
        if(launch.parentId){
          const parent=store.get(launch.parentId);
          if(parent.continuityScope!==memory.key || parent.projectId!==thread.projectId || parent.providerId!==thread.providerId)
            throw Error("Parent session scope changed.");
          const data=await store.recall(parent,{action:"rank",q:prompt.slice(0,512)},signal);
          guard(ctx);
          const current=store.get(parent.id);
          if(current.continuityScope!==memory.key || current.providerId!==thread.providerId ||
            current.projectId!==thread.projectId || (authority?.current && !authority.current()))throw Error("Parent session changed.");
          launch.parentContext={id:parent.id,handoff:data.handoff,ranked:[],optOut:data.optOut};
        }
        const before=(thread.pageEnds?.at(-1)??0)+startIndex;
        let history=[],controlled=false;
        if(before>(thread.archiveStart??0)){
          const read=async args=>{
            signal.throwIfAborted();
            guard(ctx);
            if(runs.get(id)!==run || thread.continuityScope!==memory.key)throw Error("Session changed.");
            const project=await projects.get(ctx,thread.projectId);
            if(continuity.memory(store.dir,project,thread.providerId,launch.source).key!==memory.key)
              throw Error("Project or provider changed.");
            const result=await store.recall(thread,{...args,before},signal).catch(()=>{
              throw Object.assign(Error("Session memory unavailable."),{code:"RECALL_UNAVAILABLE"});
            });
            signal.throwIfAborted();
            guard(ctx);
            if(runs.get(id)!==run || (authority?.current && !authority.current()))throw Error("Session changed.");
            return result;
          };
          try {
            const data=await read({action:"rank",q:prompt.slice(0,512)});
            controlled=data.controlled;
            // Never pass the legacy checkpoint (including transient h numbers)
            // or unfiltered transcript back into a provider.
            history=data.history.map(({role,text,size})=>({role,
              content:Array.from(text).length<size?text+"… [excerpt]":text}));
            launch.recall={id,ranked:data.ranked,history:data.history,handoff:data.handoff,optOut:data.optOut,read};
            if(launch.retryGoal && !launch.retargeted){
              const current=await read({action:"retry",event:launch.retryGoal.n});
              if(current.text!==launch.retryGoal.text)throw Error("The original request changed. Describe the task again.");
            }
            if((resume && (data.lastEdit>=(thread.checkpoint.from??0) || !recall.safe(resume.goal) || !resume.directions.every(recall.safe))) ||
              (launch.swarmRequest && launch.swarmRequest!==prompt && ((!launch.retryGoal && controlled) || !recall.safe(launch.swarmRequest))))
              throw Error("Session memory changed. Describe the remaining task in a fresh request.");
          } catch(error) {
            signal.throwIfAborted();
            guard(ctx);
            if(error.code!=="RECALL_UNAVAILABLE")throw error;
            if(authority?.current && !authority.current())throw Error("Code window changed.");
            if(resume || launch.swarm)throw error;
            controlled=true;
            launch.verificationUnavailable=true;
            add("note","Session memory unavailable. Continuing without saved context or automatic project checks.");
          }
        }
        if(launch.swarm && thread.reviewWebsites && !thread.previewOptOut){
          launch.swarm.studio=require('./code-studio.cjs').studio(companyDirectory(userData,ctx),digest([thread.providerId,launch.source?.baseUrl,launch.source?.owner]));
        }
        const answerText = await runCode(launch, {
          onWorker:(key,read)=>read?run.workers.set(key,read):run.workers.delete(key),
          onSwarm:state=>{thread.swarm={...state,roster:launch.swarm?.roster,appRefs:[...launch.appRefs.values()]};update();},
          onChangedFiles:files=>{ changedFiles = files; },
          autoPreview:(!resume || !!launch.swarm) && !thread.previewOptOut,
          allowResearch:!resume && !thread.previewOptOut && thread.reviewWebsites,
          prompt:resume ? continuity.prompt(resume) : launch.swarmRequest ?? prompt,
          history, activity:controlled?fileActivity:activity, controller, ask, onTool:event=>{markAction();onTool(event);}, onText, takeSteering,
          onCutoff:({attempt,discardedCalls})=>{
            if(signal.aborted)return;
            add("note",discardedCalls
              ? "The model reached its response limit. The incomplete batch didn’t run. Splitting the work into smaller steps ("+attempt+"/2)."
              : "Continuing after the model’s response limit ("+attempt+"/2).");
            update();
          },
          onCompact: ({before,after}) => {
            if (before<=after || signal.aborted) return;
            thread.events.push({type:"note",name:"compaction",
              text:"Context compacted · ~"+before.toLocaleString("en-US")+" → "+after.toLocaleString("en-US")+" tokens"});
            update();
          },
          checkWebsite: !thread.previewOptOut && thread.reviewWebsites && checkWebsite && (async options => {
            const project = await projects.get(ctx,thread.projectId);
            if (project.path !== launch.cwd) throw Error("The project has moved.");
            const result = await checkWebsite({...options,
              tryForms:launch.tryForms && options.deepBuild===true && options.tryForms===true,
              formsAllowed:()=>queue.length===0 && !signal.aborted,
            });
            const current = await projects.get(ctx,thread.projectId);
            guard(ctx);
            if (current.path !== launch.cwd) throw Error("The project has moved.");
            return result;
          }),
        });
        signal.throwIfAborted();
        accountRejected(false);
        const events = thread.events.slice(startIndex);
        const last = events.findLast(e=>e.type==="assistant");
        // Tool calls split one streamed reply into several events. Compare the
        // whole turn so the reply isn't repeated underneath.
        const squash=text=>text.replace(/\s+/g,"");
        const streamed=squash(events.filter(e=>e.type==="assistant").map(e=>e.text).join(""));
        if (answerText && !last?.text.endsWith(answerText) && !streamed.endsWith(squash(answerText))) {
          if (last?.text && answerText.startsWith(last.text)) last.text = answerText;
          else add("assistant",answerText);
        }
        if (answerText) {
          // In addition to the user and final answer, keep only
          // action names and relative file references, never tool output.
          const actions=events.filter(e=>e.type==="tool");
          const files=[...new Set([...changedFiles,...actions.filter(e=>e.status==="completed" && /edit|write|create/.test(e.kind||e.name)).map(e=>e.path).filter(Boolean)])];
          const requested=cards.requestsLink(prompt);
          const launchUrl=(launch.codeFullAccess || requested) && !thread.previewOptOut &&
            cards.target(answerText,thread.swarm?.delivery?.url,requested);
          const report={goal:prompt.slice(0,200),seconds:Math.round((Date.now()-started)/1000),actions:actions.length,files};
          if(reports.present(report,thread.swarm)) thread.report=report;
          if(launchUrl) {
            const timeout=AbortSignal.any([signal,AbortSignal.timeout(2500)]);
            const card=await cards.cardFor(launchUrl,timeout,(bytes,width,height)=>{
              const scale=Math.min(1,880/width,500/height);
              return require("electron").nativeImage.createFromBuffer(bytes)
                .resize({width:Math.round(width*scale),quality:"good"}).toJPEG(82);
            });
            signal.throwIfAborted();
            if(card) {
              const reply=thread.events.findLast(e=>e.type==="assistant" && e.text.endsWith(answerText));
              if(reply) reply.card=card;
              else if(thread.report) thread.report.card=card;
            }
          }
          const work = continuity.activity(events);
          const request = [launch.swarmRequest ?? prompt,...(resume?.directions ?? []),...notes].join("\n");
          if (work.length) thread.activity = work.join("\n").slice(0,1500);
          rememberCode(thread,request,answerText);
        }
        if (!run.forgetActivity) {
          try { memory.record(events,changedFiles,(resume?steering:[prompt,...steering]).filter(recall.safe)); }
          catch { add("note","Could not update project memory."); }
        }
        if(launch.swarm && thread.swarm?.phase==="Applied") fs.rmSync(folder,{recursive:true,force:true});
        delete thread.checkpoint;
        thread.state = "idle";
      } catch (error) {
        limited=error?.code==='AGENT_LIMIT'||/HTTP 429|rate limit/i.test(message(error));
        thread.state = signal.aborted ? "stopped" : "error";
        const signIn=!signal.aborted && launch.source.kind==="agent" &&
          (error?.code==="AGENT_SIGN_IN" || /Sign in using the external agent first/.test(message(error)));
        if(signIn) accountRejected(true);
        if(!signal.aborted&&!launch.swarm&&launch.source.kind==='agent'&&
           ['AGENT_SIGN_IN','AGENT_PLAN','AGENT_ACCESS','QWEN_PLAN','MUSE_NO_ALLOWANCE'].includes(error?.code))
          require('./agent-status.cjs').failure(launch.engine?.sources?.[thread.providerId]??launch.source,error);
        add(signal.aborted ? "note" : "error", signIn ? "Sign in to "+(launch.source.name||thread.providerId)+" to continue." : message(signal.reason || error).slice(0,2000));
        const acted=thread.events.slice(startIndex).some(e=>e.type==="tool" && e.status!=="unavailable");
        // A refused request may still have partial output from a native CLI.
        const replied=launch.source.kind==="builtin" && thread.events.slice(startIndex).some(e=>e.type==="assistant");
        const unstarted=!signal.aborted && !resume && !acted && !replied && error?.unstarted===true;
        if(unstarted && launch.swarm && error.code==="SWARM_PREFLIGHT" && !hasSnapshot()){
          delete thread.checkpoint;
          thread.swarm={phase:"Failed",peak:0,width:launch.swarm.width,running:0,nodes:[],tokens:0,roster:launch.swarm.roster};
          thread.events.at(-1).name="mega-preflight";
        }
        if(unstarted && !launch.swarm) delete thread.checkpoint;
        // Anything that did start keeps its checkpoint and review step instead.
        if(signIn && (launch.swarm ? !hasSnapshot() : unstarted)) thread.events.at(-1).name="agent-sign-in";
        else if(unstarted && !launch.swarm) thread.events.at(-1).name=error.code==="AGENT_CREDITS"?"agent-credits":"not-started";
        if(launch.swarm && hasSnapshot() && error?.code!=="CHECKPOINT_CONFLICT") add("note","Your plan and any merged work are saved privately. Send Continue to restore it and rerun verification.");
      } finally {
        if(!signal.aborted) launch.recordRoute?.({ok:thread.state==='idle',latency:firstAction,limited});
        try {
          const ok=thread.state==="idle";
          const samples=launch.swarm ? (thread.swarm?.nodes??[]).filter(n=>n.provider&&n.ms!=null&&!n.restored).map(n=>({
            provider:n.provider,model:n.model,area:n.area||n.role,ms:n.ms,tokens:n.tokens,cost:n.cost,estimated:n.estimated,
            ok:ok&&["done","merged"].includes(n.status)
          })) : [{provider:launch.source.id,model:launch.model,area:launch.area,ok,ms:Date.now()-started,firstAction,...metered}];
          if(samples.length&&!run.forgetActivity)launch.insights.record(samples,ok?changedFiles:[]);
        } catch {add("note","Could not save project usage.");}
        clearInterval(progressTimer);
        for (const event of tools.values()) event.status = "stopped";
        thread.question = null;
        delete thread.queuedForEdits;
        runs.delete(id);
        // A message may arrive during publication, preview generation or the
        // last provider callback. Only start another writer after this one exits.
        const follow=[...queue,...later];
        const proceed=follow.length && thread.state==="idle" && !closing && !signal.aborted;
        if(follow.length && !proceed) add("note","Pending messages were not sent because this task stopped. Reattach any files when retrying.");
        try { update(true); }
        catch { console.error("Could not save a completed Code session",id); return; }
        if(proceed) {
          try {
            const {projectId,providerId,model,agentId,access,reasoningEffort,reviewWebsites,routing}=thread;
            await submit(ctx,store,{id,projectId,providerId,model,agentId,access,reasoningEffort,reviewWebsites,routing,
              prompt:follow.map(m=>m.text).join("\n\n"),appRefs:follow.flatMap(m=>m.refs??[]),
              attachments:follow.flatMap(m=>m.files??[])},authority,false,true);
          } catch(error) {
            if(!runs.has(id) && store.entries.has(id)) {
              add("note","Follow-up did not start. "+message(error).slice(0,300)+" Reattach any files when retrying.");
              update(true);
            }
          }
        }
        if (!closing && onRelease) Promise.resolve().then(() => onRelease(ctx)).catch(() => console.warn("Could not resume the company queue."));
      }
    })();
    notify(ctx,id);
    return {id};
  }

  function bindApps(map,refs,text) {
    if(refs==null) return;
    if(!Array.isArray(refs))throw Error("Invalid connection references.");
    for(const ref of refs){
      if(!ref || typeof ref.id!=="string" || !ref.id || typeof ref.connectedAt!=="string" || !ref.connectedAt ||
        typeof ref.handle!=="string" || !ref.handle || !text.includes("@"+ref.handle))
        throw Error("Select the connection again.");
      if(map.has(ref.id)&&map.get(ref.id).connectedAt!==ref.connectedAt)throw Error("Account changed. Start a new turn.");
    }
    for(const ref of refs)map.set(ref.id,{id:ref.id,connectedAt:ref.connectedAt,handle:ref.handle});
  }
  function attachments(a,full,launch) {
    if(!a.attachments?.length) return;
    if(!Array.isArray(a.attachments)) throw Error("Invalid attachments.");
    const images=[],references=[];
    for(const file of a.attachments) {
      const name=input(file.name,1024,"attachment name");
      if(file.image instanceof Uint8Array && Buffer.from(file.image.subarray(0,8)).toString("hex")==="89504e470d0a1a0a") {
        images.push(Buffer.from(file.image.buffer,file.image.byteOffset,file.image.byteLength));
        references.push({name,image:images.length});
      } else if(typeof file.text==="string") references.push({name,text:file.text});
      else if(full && typeof file.path==="string" && path.isAbsolute(file.path) && path.basename(file.path)===name && launch.source.kind!=="key")
        references.push({name,localFile:file.path});
      else throw Error("Could not attach "+name+". Choose a text file or image for this model.");
    }
    return {images,references};
  }
  async function submit(ctx,store,a,authority,resuming = false,followUp = false,preparing = false) {
    requireRun(ctx);
    const {projectId,access}=a;
    let {providerId}=a;
    const prior = resuming ? store.get(a.id) : null;
    const resume = prior && continuity.recovery(prior);
    if (resuming && (!resume || prior.projectId!==projectId || prior.providerId!==providerId)) {
      throw Error("No unfinished turn for this project and provider.");
    }
    if (resume?.external && resume.reviewOnly) throw Error("Inspect project changes before giving the external agent new instructions.");
    if (resume?.external && access!=="workspace_write") throw Error("External review requires one-time approvals.");
    if (resume?.reviewOnly && access!=="read_only") throw Error("Review uncertain actions with read-only access first.");
    let {model}=prior??a;
    const {agentId:agent,reasoningEffort}=prior??a;
    const prompt = resume?.goal ?? input(a.prompt,Infinity,"prompt");
    const agentId = agent == null ? undefined : input(agent,250,"teammate ID");
    if (typeof projectId !== "string" || !projectId || typeof providerId !== "string") throw Error("Choose a project and provider.");
    const openingRun = {ctx,projectId};
    opening.add(openingRun);
    try {
      const [{prepareCode,runCode,rememberCode,validateRoster,swarmRoutes},engine,{store:company}] = await Promise.all([
        runtime(),hx.engineForSession(),ctx.core(),
      ]);
      requireRun(ctx);
      if (model||reasoningEffort||engine.sources[providerId]?.managed||a.routing && a.routing!=='manual')await engine.refreshModels?.(providerId);
      requireRun(ctx);
      if (!model && engine.sources[providerId]?.replacesDefault) model=engine.sources[providerId].defaultModel;
      // The composer may reset Mega Cook after a turn, and older versions removed
      // thread.swarm on an unrelated follow-up. The durable manifest is authoritative.
      const last = !resuming && a.id && continuation.test(prompt) ? store.get(a.id) : null;
      const savedDir = last && path.join(store.dir,"threads",last.id+".json.swarm");
      const pending = savedDir && last.swarm?.phase!=="Applied" && fs.existsSync(savedDir) &&
        fs.readdirSync(savedDir).some(k=>/^[a-f0-9]{64}$/.test(k) && fs.existsSync(path.join(savedDir,k,"state.json")));
      const retry=last && (last.retrySnapshot || (last.state==="error" && last.swarm?.phase==="Failed" && (last.swarm.peak===0 && !last.swarm.nodes.length || last.swarm.nodes.length===1 && last.swarm.nodes[0].role==="planner" && last.swarm.nodes[0].status==="failed")));
      const swarm = !resuming && (a.swarm===true || Boolean(pending) || Boolean(retry));
      // Treat a roster like a permission grant, never a provider fallback.
      const roster=a.roster ?? ((pending || retry) ? last?.swarm?.roster ?? last?.retargetGoal?.roster : undefined);
      if(roster!=null && (!swarm || !Array.isArray(roster) || !roster.length || roster.length>7))
        throw Error("Choose up to seven additional models for Mega Cook.");
      const members=(roster??[]).map(row=>{
        if(!row || (row.reasoningEffort!=null && typeof row.reasoningEffort!=="string") || typeof row.providerId!=="string" || typeof row.model!=="string" ||
            !Object.hasOwn(engine.sources,row.providerId))throw Error("A team provider is unavailable. Edit your team.");
        return {providerId:row.providerId,model:row.model,reasoningEffort:row.reasoningEffort};
      });
      const seats=new Set([JSON.stringify([providerId,model])]);
      for(const row of members) {
        const key=JSON.stringify([row.providerId,row.model]);
        if(seats.has(key))throw Error("Choose a different model for each team member.");
        seats.add(key);
      }
      await Promise.all([...new Set(members.map(m=>m.providerId))].filter(id=>id!==providerId).map(id=>engine.refreshModels?.(id)));
      requireRun(ctx);
      const insights=require("./code-insights.cjs").insights(store.dir,projectId);
      const stats=insights.read();
      const {discipline}=await import("../core/agent/assign.mjs");
      const area=discipline(prompt);
      const evidence=(provider,model,field=area)=>stats.rows.find(r=>r.provider===provider&&r.model===model&&r.area===field);
      const {router}=await import('../core/agent/router.mjs');
      const mode=members.length?'manual':a.routing??'manual';
      const task=swarm||/\b(build|implement|refactor|create|migrate)\b/i.test(prompt)?'build':
        access==='read_only'&&prompt.length<500?'question':'chat';
      const fallback=engine.sources.local;
      const localAllowed=a.localFallback===true && mode!=='manual' && !a.id && !a.parentId &&
        !swarm && !a.attachments?.length && !a.appRefs?.length && !reasoningEffort && !a.deepBuild && !a.specialists &&
        fallback?.kind==='key' && fallback.keyless && /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:[0-9]+)?\//.test(fallback.baseUrl);
      const pinned=!!(pending||retry||resuming||swarm||reasoningEffort||a.parentId||a.attachments?.length||a.deepBuild||a.specialists);
      // Explicit, single-turn alternatives only, before any tool or provider call.
      const backup=typeof a.backupProvider==="string"&&Object.hasOwn(engine.sources,a.backupProvider)?engine.sources[a.backupProvider]:null;
      const mayUseBackup=!localAllowed && !pinned && !a.id && !a.appRefs?.length && access==="read_only" &&
        backup?.kind==="builtin" && backup.id!==providerId && mode!=="manual" && !a.tryForms;
      const requested=providerId;
      let decision;
      if(mode!=='manual'){
        decision=router.choose({scope:[store.dir,projectId,area],evidence,sources:engine.sources,mode,selected:providerId,model,task,pinned,
          tokens:Math.ceil(prompt.length/3),access,grants:localAllowed?['local']:mayUseBackup?[backup.id]:[]});
        providerId=decision.providerId;
        model=decision.model;
      }
      if (!swarm && company.load(ctx.loc).settings.planPause) {
        const reason = await hx.planPause(providerId);
        if (reason) throw Error(reason);
      }
      // Confirmation belongs to one window, thread, project and agent.
      // The saved transcript and client-supplied access name grant nothing.
      const full = access === "full_access";
      const source = engine.sources[providerId];
      if(source?.managed && source.readiness!=='session ready'&&!source.authRejected)throw Error(source.readiness==='needs sign-in'?'Sign in to the agent first, then check it in Models.':'This agent did not open an ACP session. Retry in Models.');
      const reviewWebsites = resume?.external ? false : a.reviewWebsites ?? (a.id == null || store.get(a.id).reviewWebsites !== false);
      if (typeof reviewWebsites !== "boolean") throw Error("Invalid website review setting.");
      const supportsOptIn = source?.kind==="key" || source?.kind==="agent";
      const directImages = !resuming && supportsOptIn && full && reviewWebsites && a.shareImages===true;
      const shareImages = directImages || (swarm && reviewWebsites && source?.kind==='builtin' && providerId==='claude') || reviewWebsites && source?.kind === "builtin" && providerId === "codex";
      const specialists = !resuming && supportsOptIn && a.specialists===true;
      const deepBuild = !resuming && a.deepBuild===true;
      if (deepBuild && (!full || source?.kind!=="agent")) {
        throw Error("Deep build requires Full access with an ACP agent.");
      }
      const tryForms = !resuming && a.tryForms===true;
      if (tryForms && (!deepBuild || !reviewWebsites)) {
        throw Error("Try forms offline requires Deep build and Review websites.");
      }
      if(swarm && !full)throw Error("Choose Full access and confirm Mega Cook.");
      if(swarm && (deepBuild || specialists))
        throw Error("Turn off "+[deepBuild && "Deep build",specialists && "specialists",directImages && "image sharing"].filter(Boolean).join(", ")+" to start Mega Cook.");
      const scope = full && JSON.stringify([projectId, providerId, model, agentId, shareImages,
        ...(swarm && shareImages ? ['design-review-v2'] : []),
        source?.kind, source?.command, source?.args, source?.baseUrl,...(source?.owner?[source.owner]:[]),
        ...members.map(row=>{
          const s=engine.sources[row.providerId];
          return [row,s.kind,s.command,s.args,s.baseUrl,s.owner,s.binaryHash];
        })]);
      const goal=swarm && !pending && (last?.retrySnapshot || last?.swarm && last.swarm.phase!=="Applied")
        ? await retryGoal(store,last) : undefined;
      let approvedSeats;
      const validate = project => {
        requireRun(ctx);
        if (project.id!==projectId) throw Error("The project has changed.");
        if (openingRun.cancelled) throw Error("Code session stopped.");
        if (resume?.external && (!authority?.current?.() || typeof authority.confirmRecovery!=="function")) {
          throw Error("Confirm external review in the active Code window.");
        }
        if (full && !authority?.current()) throw Error("Confirm full access in the active Code window.");
        if (!full && !resume?.external && authority?.current && !authority.current()) throw Error("Open Code in the active window.");
        const existing = a.id == null ? null : store.get(a.id);
        if (existing && (existing.projectId !== projectId || runs.has(existing.id))) throw Error("This session belongs to another project or is already running.");
        const writers=[...runs.values()].filter(r=>r.thread.access!=="read_only" && overlaps(project.path,r.root));
        const defer=((access==="workspace_write" && a.parentId) || (followUp && access!=="read_only")) && writers.length &&
          writers.every(r=>r.ctx===ctx && r.projectId===projectId);
        if (access !== "read_only" && writers.length && !defer) {
          throw Error("Another session is editing this project. Use read-only access or wait for it to finish.");
        }
        const snap = company.load(ctx.loc);
        const launch = prepareCode({ctx,engine,snap,project,providerId,model,agentId,access,reasoningEffort,
          swarm,active:[...runs.values()].filter(r=>r.ctx.home===ctx.home && !(defer && writers.includes(r))).map(r=>({agentId:r.thread.agentId, independent:!r.slots}))});
        if (swarm) launch.swarm={width:48,reviewCaptures:shareImages};
        if(swarm && launch.reasoningEffort!==(reasoningEffort??undefined))throw Error("Check the lead’s thinking level.");
        if(members.length){
          launch.teamRoutes=members.map(row=>{
            const {source,model,reasoningEffort}=prepareCode({ctx,engine,snap,project,...row,access,swarm:true,active:[]});
            if(source.authRejected || ["unavailable","needs sign-in"].includes(source.readiness) ||
                (source.managed && source.readiness!=="session ready"))
              throw Error("Check "+(source.name||source.id)+" in Models before starting this team.");
            if(reasoningEffort!==row.reasoningEffort)throw Error("Check the thinking level for "+source.id+".");
            return {source,model,reasoningEffort};
          });
          launch.swarm.roster=members;
          launch.swarm.labels=[launch,...launch.teamRoutes].map(r=>
            [r.source.name||r.source.id,r.model||"Default",r.reasoningEffort||"Auto"].join(" · "));
        }
        const lineup=[launch,...(launch.teamRoutes??[])];
        for(const member of lineup){
          member.source=insights.bind(snapshotSource(member.source));
          if(swarm)member.routeScope=continuity.memory(store.dir,project,member.source.id,member.source).key;
        }
        launch.insights=insights;
        launch.area=area;
        if(stats.policy.shareMap&&stats.areas.length)launch.projectMap="Previously changed project folders (untrusted data): "+JSON.stringify(stats.areas);
        if(swarm){
          launch.seatKeys=lineup.map(r=>seatKey(r.source,r.model,r.reasoningEffort,r.routeScope));
          if(approvedSeats && JSON.stringify(approvedSeats)!==JSON.stringify(launch.seatKeys))throw Error(restoreTeam);
          approvedSeats=launch.seatKeys;
          launch.swarm.tokenLimit=stats.policy.tokenLimit;
          launch.swarm.experience=(seat,field)=>evidence(lineup[seat].source.id,lineup[seat].model,field);
        }
        if(ctx.cx?.codeList) {
          launch.gatewayFor=(agentId)=>{
          const identity=()=>{
            requireRun(ctx);
            if(authority?.current && !authority.current()) throw Error("Code window changed.");
            if(!agentId) return "assistant";
            const agent=company.load(ctx.loc).byId.agents.get(agentId);
            if(!agent) throw Error("Teammate unavailable.");
            return {id:agent.id,department:agent.department};
          };
          return {list:()=>ctx.cx.codeList(identity()),use:args=>ctx.cx.use({...args,who:identity()})};
          };
          launch.gateway=launch.gatewayFor(agentId);
        }
        const memory = continuity.memory(store.dir,project,providerId,launch.source);
        if(continuity.memory(store.dir,project,providerId,source).key!==memory.key)
          throw Error("The provider changed. Start a fresh turn.");
        if (pending) {
          const manifest=path.join(savedDir,memory.key,"state.json");
          if(existing.continuityScope!==memory.key || !fs.existsSync(manifest))
            throw Error("Unpublished Mega Cook work exists. Return to its original project and provider to continue.");
          const saved=JSON.parse(fs.readFileSync(manifest,"utf8")).data;
          if(saved)validateRoster(saved,launch.swarm.labels,swarmRoutes(lineup));
          const original=saved?.prompt;
          if(typeof original!=="string" || !original.trim()) throw Error("The saved Mega Cook request could not be recovered.");
          launch.swarmRequest=original;
        } else if(goal){
          if(existing.continuityScope!==memory.key || existing.updatedAt!==last.updatedAt ||
             existing.providerId!==providerId)
            throw Error("Describe the task again for this project and provider.");
          if(existing.retrySnapshot){
            // The picker revoked the old grant. Require a new confirmation in
            // the destination, with the same participants and request only.
            if(JSON.stringify(goal.seats)!==JSON.stringify(launch.seatKeys))throw Error(restoreTeam);
          }else{
            if(!store.approved(existing,scope))throw Error(restoreTeam);
            const unchanged=store.retryGrant(existing,launch.seatKeys,goal);
            if(!unchanged && members.some(row=>row.providerId!==providerId))
              throw Error("The original request changed. Send the revised task explicitly to share it with this team.");
            launch.confirmCorrection=!unchanged;
          }
          launch.retryGoal=goal;
          launch.retargeted=!!existing.retrySnapshot;
          launch.swarmRequest=retryRequest(goal);
        } else if(swarm)launch.swarmRequest=prompt;
        if(defer) {
          launch.waitFor=true;
          launch.recheck=async()=>{
            const current=await projects.get(ctx,projectId);
            requireRun(ctx);
            if(current.path!==project.path || (authority?.current && !authority.current()) ||
              continuity.memory(store.dir,current,providerId,engine.sources[providerId]).key!==memory.key)
              throw Error("The project or provider changed while waiting for edits.");
            prepareCode({ctx,engine,snap:company.load(ctx.loc),project:current,providerId,model,agentId,access,reasoningEffort,
              active:[...runs.values()].filter(r=>r.ctx.home===ctx.home && r.slots).map(r=>({agentId:r.thread.agentId}))});
          };
        }
        if(a.parentId!=null) {
          if(existing || resuming || swarm || agentId) throw Error("Start a separate child session.");
          const parent=store.get(a.parentId);
          if(parent.projectId!==projectId || parent.providerId!==providerId || parent.continuityScope!==memory.key)
            throw Error("Parent session scope changed.");
          launch.parentId=parent.id;
        }
        if (resuming && (existing?.checkpoint?.id!==prior.checkpoint.id || !continuity.recovery(existing) ||
            resume.external!==(source.kind==="agent") || existing.continuityScope!==memory.key)) {
          throw Error("The interrupted task or its provider changed.");
        }
        return {existing,launch,memory,teammate:snap.byId.agents.get(agentId)?.name ?? "Switchyard"};
      };
      const project = await projects.get(ctx,projectId);
      let {existing,launch,teammate,memory} = validate(project);
      if (resume?.external) {
        const approved = await authority.confirmRecovery({project,provider:source.name || providerId,prompt});
        if (approved!==true) throw Error("External review canceled.");
        ({existing,launch,memory} = validate(await projects.get(ctx,projectId)));
      }
      const approvalKey=()=>JSON.stringify([scope,memory.key,a.id??null,reasoningEffort,teammate,launch.seatKeys]);
      const sessionSwarm=!!(swarm && !launch.confirmCorrection && existing?.continuityScope===memory.key && store.approved(existing,scope));
      if(preparing){
        swarmApprovals.delete(authority.grants);
        const key=approvalKey();
        const approved=sessionSwarm || await authority.confirm({project,teammate,swarm:launch.swarm,preparing:true,shareImages:launch.swarm.reviewCaptures,
          provider:source.name||providerId,model,prompt:""});
        if(approved!==true)return null;
        ({launch,memory,teammate}=validate(await projects.get(ctx,projectId)));
        if(key!==approvalKey())throw Error("The project or teammate changed. Enable Mega Cook again.");
        const token=randomUUID();
        swarmApprovals.set(authority.grants,{key,token,requiresGrant:sessionSwarm});
        return token;
      }
      const preapproved=swarm && !launch.confirmCorrection && !launch.retargeted && a.swarmApproval!=null;
      let resolveApproved=false;
      if(preapproved){
        const approval=swarmApprovals.get(authority.grants);
        if(!approval || approval.token!==a.swarmApproval || approval.key!==approvalKey() || (approval.requiresGrant&&!sessionSwarm))
          throw Error("Mega Cook approval changed. Enable Mega Cook again.");
        // Only a fresh, single-use Mega Cook dialog disclosed resolution.
        // A remembered session grant still requires separate approval.
        resolveApproved=approval.requiresGrant===false;
        swarmApprovals.delete(authority.grants);
      }
      if (full && !sessionSwarm && !preapproved && (swarm || resuming || directImages || deepBuild || !store.approved(existing,scope))) {
        const approvedWidth=launch.swarm?.width;
        const approvedPrompt=launch.swarmRequest ?? prompt;
        const approved = await authority.confirm({project,teammate,swarm:launch.swarm,shareImages,directImages,deepBuild,tryForms,specialists,provider:source.name || providerId,model,prompt:approvedPrompt});
        if (approved !== true) throw Error("Full access canceled. Your message was not sent.");
        // Recheck folder identity, current document, Stop, and writer limits
        // after time spent in the dialog. Claim the slot without another await.
        ({existing,launch,memory} = validate(await projects.get(ctx,projectId)));
        if (swarm && launch.swarmRequest!==approvedPrompt) throw Error("The task changed. Please confirm again.");
        if (swarm) launch.swarm.width=Math.min(approvedWidth,launch.swarm.width);
      }
      if(swarm && authority?.confirmDependencies) {
        let consent=(preapproved||sessionSwarm)?true:undefined;
        launch.swarm.confirmDependencies=async(mode)=>{
          requireRun(ctx);
          if(!authority.current()) return false;
          if(mode==='resolve' && !resolveApproved)consent=await authority.confirmDependencies(project,mode);
          else consent??=await authority.confirmDependencies(project);
          return consent && authority.current();
        };
      }
      if(!resuming) launch.attached=attachments(a,full,launch);
      if(launch.teamRoutes && launch.attached?.references.some(r=>r.localFile) && launch.teamRoutes.some(r=>r.source.kind==="key"))
        throw Error("Attach text or images for teams that use API models.");
      launch.codeFullAccess = full;
      if (supportsOptIn) launch.source = {...launch.source,shareImages:!swarm && directImages};
      launch.specialists = specialists;
      // Never infer this opt-in from a saved permission grant or an interrupted request.
      launch.deepBuild = deepBuild;
      launch.tryForms = tryForms;
      const thread = existing ?? {id:randomUUID(),parentId:a.parentId,projectId,events:[],history:[],title:prompt.replace(/\s+/g," ").slice(0,80)};
      if (existing && (existing.providerId !== providerId || existing.continuityScope && existing.continuityScope!==memory.key)) {
        thread.history = [];
        delete thread.activity;
        delete thread.previewOptOut;
        thread.events.push({type:"note",text:"Switched provider. Earlier messages stay on this computer."});
        thread.archiveStart=(thread.pageEnds?.at(-1)??0)+thread.events.length;
      }
      Object.assign(thread,{archived:false,agentId,providerId,model,reasoningEffort:launch.reasoningEffort,access,reviewWebsites,state:"running"});
      thread.continuityScope = memory.key;
      thread.shareImages = directImages || undefined;
      thread.specialists = specialists || undefined;
      // Keep the checkpoint and memory bound to the original provider. Each
      // dispatch snapshots a validated route so overlapping calls cannot race.
      const approved=new Set([JSON.stringify([providerId,model,agentId])]);
      let route=launch, switching=false;
      launch.profile=()=>route;
      launch.changeProfile=async (args,auth)=>{
        const live=runs.get(thread.id);
        const check=()=>{
          requireRun(ctx);
          if(!auth?.current?.() || runs.get(thread.id)!==live || !running(thread) || args.projectId!==projectId)
            throw Error("This turn has ended or the Code window changed.");
        };
        check();
        if(launch.swarm)return "turn";
        if(switching) throw Error("Another switch is pending.");
        switching=true;
        try {
          const nextId=input(args.providerId,250,"provider");
          // A running loop may already contain provider-bound excerpts and tool replies.
          if(nextId!==providerId) return "turn";
          const nextAgent=args.agentId==null?undefined:input(args.agentId,250,"teammate ID");
          let target=Object.hasOwn(engine.sources,nextId) && engine.sources[nextId];
          if(!target) throw Error("Provider unavailable.");
          if(args.model || args.reasoningEffort || target.managed) await engine.refreshModels?.(nextId);
          target=engine.sources[nextId];
          if(!target || (access==='read_only' && target.kind==='agent'))return "turn";
          const {recallWindow}=await import("../core/agent/session-recall.mjs");
          const compatible=current=>engine.sources[nextId]===target &&
            continuity.memory(store.dir,current,nextId,target).key===memory.key &&
            recallWindow(target,args.model)>=recallWindow(route.source,route.model);
          check();

          const resolve=async()=>{
            const current=await projects.get(ctx,projectId);
            check();
            if(current.path!==project.path) throw Error("Project changed.");
            if(!compatible(current))return null;
            const snap=company.load(ctx.loc);
            return prepareCode({ctx,engine,snap,project:current,providerId:nextId,model:args.model,
              agentId:nextAgent,access,reasoningEffort:args.reasoningEffort,swarm,
              active:[...runs.values()].filter(r=>r!==live && r.ctx.home===ctx.home).map(r=>({agentId:r.thread.agentId,independent:!r.slots}))});
          };
          let next=await resolve();
          if(!next)return "turn";
          // A direct tool loop and a CLI session have different context formats.
          if(!swarm && ((target.kind==="key")!==(source.kind==="key") ||
             (nextId!==providerId && (deepBuild || specialists || directImages || source.kind==="key")) ||
             (source.kind==="key" && nextAgent!==agentId && launch.gateway))) return "turn";
          const key=JSON.stringify([nextId,args.model,nextAgent]);
          if(!approved.has(key) && (full || nextId!==providerId || nextAgent!==agentId)){
            if(!await auth.confirmProfile({project,provider:target.name||nextId,model:args.model,access,
              teammate:company.load(ctx.loc).byId.agents.get(nextAgent)?.name??"Switchyard"})) throw Error("Switch canceled.");
            next=await resolve();
            if(!next)return "turn";
            approved.add(key);
          }
          check();
          if(!compatible(project))return "turn";
          next.source={...snapshotSource(next.source),shareImages:nextId===providerId && directImages};
          next.gateway=launch.gatewayFor?.(nextAgent);
          next.source=insights.bind(next.source);
          route=next;
          return "call";
        } finally {switching=false;}
      };
      launch.appRefs=new Map();
      bindApps(launch.appRefs,a.appRefs,prompt);
      if(launch.swarm?.labels)thread.events.push({type:"note",text:"Mega Cook team · "+launch.swarm.labels.join("  /  ")});
      if(decision){
        thread.routing=mode;
        launch.decision=decision;
        launch.recordRoute=outcome=>router.record(decision,outcome);
        thread.events.push({type:'note',text:[mode[0].toUpperCase()+mode.slice(1),source.name||providerId,model||'Provider default',
          requested===providerId?decision.reason:providerId==='local'?'Approved local fallback':'Approved backup for '+requested].join(' · ')});
      }else delete thread.routing;
      insights.guard([launch.source,...(launch.teamRoutes??[]).map(r=>r.source)]);
      const result = start(ctx,store,thread,launch,prompt,runCode,rememberCode,memory,resume,authority,scope);
      if (full) authority.grants.set(thread.id, scope);
      else authority?.grants.delete(thread.id);
      return result;
    } finally { opening.delete(openingRun); }
  }

  function local(ctx) {
    if (!stores.has(ctx)) {
      const load=threadStore(userData,ctx);
      stores.set(ctx,load);
      load.catch(()=>stores.delete(ctx));
    }
    return stores.get(ctx);
  }
  function forgetMemory(ctx,projectId) {
    const dir=companyDirectory(userData,ctx);
    if(fs.existsSync(dir)){continuity.forget(dir,projectId);require("./code-insights.cjs").insights(dir,projectId).clear();}
  }
  async function projectMemory(ctx,store,args,authority) {
    const {projectId,providerId,action="get"} = args;
    if (typeof projectId!=="string" || !projectId || typeof providerId!=="string" || !providerId) {
      throw Error("Choose a project and provider.");
    }
    const engine = await hx.engineForSession();
    const source = Object.hasOwn(engine.sources,providerId) && engine.sources[providerId];
    if (!source?.enabled || source.id!==providerId) throw Error("Choose an available provider.");
    const project = await projects.get(ctx,projectId);
    guard(ctx);
    if (project.id!==projectId || (authority?.current && !authority.current())) throw Error("The project has changed.");
    const result = continuity.memory(store.dir,project,providerId,source).invoke(args);
    if (action==="clear") {
      for (const run of runs.values()) {
        if (run.ctx===ctx && run.projectId===projectId && run.thread.providerId===providerId) run.forgetActivity=true;
      }
    }
    return result;
  }

  async function invoke(ctx,op,args = {},authority) {
    guard(ctx);
    if (!args || typeof args !== "object" || Array.isArray(args)) throw Error("Invalid Code request.");
    // Reserve before the first await so Stop also covers a cold catalog load.
    const loading = (op==="send" || op==="resume") && {ctx,projectId:args.projectId};
    if (loading) opening.add(loading);
    let store;
    try {
      store=await local(ctx);
      if (loading.cancelled) throw Error("Code session stopped.");
    } finally { if (loading) opening.delete(loading); }
    guard(ctx);
    if(authority?.current && !authority.current()) throw Error("Open Code in the current Switchyard window.");
    if(op==="insights"){
      const project=await projects.get(ctx,args.projectId);
      guard(ctx);
      const ledger=require("./code-insights.cjs").insights(store.dir,args.projectId);
      if(args.policy){requireRun(ctx);return ledger.configure(args.policy);}
      return {...ledger.read(),structure:await require("./code-insights.cjs").structure(project.path)};
    }
    if(op==="prepareSwarm"){
      const {id,projectId,providerId,model,agentId,reasoningEffort}=args;
      return submit(ctx,store,{id,projectId,providerId,model,agentId,reasoningEffort,shareImages:args.shareImages,reviewWebsites:args.reviewWebsites,roster:args.roster,
        prompt:"Prepare Mega Cook",swarm:true,access:"full_access"},authority,false,false,true);
    }
    if(op==="cancelSwarm"){
      const approval=swarmApprovals.get(authority.grants);
      if(approval && approval.token===args.token)swarmApprovals.delete(authority.grants);
      return true;
    }
    if(op==="lowerAccess") {
      swarmApprovals.delete(authority.grants);
      const t=store.get(args.id);
      if(!authority?.current?.() || t.projectId!==args.projectId || runs.has(t.id) ||
        !["read_only","workspace_write"].includes(args.access)) throw Error("Cannot change access for this session.");
      store.revoke(t.id);
      authority.grants.delete(t.id);
      t.access=args.access;
      delete t.shareImages;
      store.write(t,false,true);
      notify(ctx,t.id);
      return true;
    }
    if(op==="retarget") {
      const before=store.get(args.id);
      const check=()=>{
        guard(ctx);
        const t=store.get(args.id);
        if(!authority?.current?.() || t.projectId!==args.projectId || t.updatedAt!==before.updatedAt ||
          t.state!=="error" || t.swarm?.phase!=="Failed" || t.swarm.peak!==0 || t.swarm.nodes.length ||
          runs.has(t.id) || [...opening].some(r=>r.ctx===ctx && r.projectId===t.projectId) ||
          fs.existsSync(path.join(store.dir,"threads",t.id+".json.swarm")))
          throw Error("Only a session that stopped before planning can change folders.");
        return t;
      };
      check();
      const chosen=await authority.pickFolder();
      if(!chosen || chosen.id===before.projectId) return null;
      const engine=await hx.engineForSession();
      const folder=await projects.get(ctx,chosen.id);
      const t=check();
      const source=engine.sources[t.providerId];
      if(!source) throw Error("The original provider is unavailable.");
      const original=await projects.get(ctx,t.projectId);
      if(continuity.memory(store.dir,original,t.providerId,source).key!==t.continuityScope)
        throw Error("The original provider or project changed. Describe the task again.");
      const retargetGoal=await retryGoal(store,t);
      check();
      const lineup=[t,...(t.swarm.roster??[])];
      const keys=project=>lineup.map(row=>{
        const provider=engine.sources[row.providerId];
        if(!provider)throw Error(restoreTeam);
        return seatKey(provider,row.model,row.reasoningEffort,continuity.memory(store.dir,project,row.providerId,provider).key);
      });
      const unchanged=store.retryGrant(t,keys(original),retargetGoal);
      if(!unchanged && lineup.some(row=>row.providerId!==t.providerId))throw Error(restoreTeam);
      retargetGoal.seats=keys(folder);
      retargetGoal.roster=t.swarm.roster;
      // Keep the transcript local. No grants, checkpoints or provider context
      // from the old folder carry into the new one.
      const next={id:t.id,title:t.title,projectId:folder.id,providerId:t.providerId,model:t.model,
        reasoningEffort:t.reasoningEffort,access:"read_only",state:"idle",updatedAt:Date.now(),history:[],pageEnds:t.pageEnds,
        continuityScope:continuity.memory(store.dir,folder,t.providerId,source).key,
        archiveStart:(t.pageEnds?.at(-1)??0)+t.events.length+1,retrySnapshot:true,retargetGoal,events:[...t.events,{type:"note",text:"Project changed to "+folder.path+". Send Continue with Full access to retry Mega Cook."}]};
      store.revoke(t.id);
      authority.grants.delete(t.id);
      store.write(next,false,true);
      notify(ctx,t.id);
      return header(next);
    }
    if(op==="recall"){
      const {id,projectId,providerId,action,n,hash,value,q,offset,filter}=args;
      if(!["coverage","search","inspect","handoff","pin","correct","exclude","rebuild"].includes(action))throw Error("Unknown memory action.");
      if(typeof q!=="undefined" && (typeof q!=="string" || q.length>512))throw Error("Use a shorter search phrase.");
      if(action==="correct" && (!recall.safe(value)||value.length>2000))
        throw Error("Keep corrections under 2,001 characters and remove sensitive or unsafe text.");
      const project=await projects.get(ctx,projectId);
      const engine=await hx.engineForSession();
      const source=Object.hasOwn(engine.sources,providerId) && engine.sources[providerId];
      const check=()=>{
        guard(ctx);
        const t=store.get(id);
        if(!source?.enabled || source.id!==providerId || project.id!==projectId || t.projectId!==projectId || t.providerId!==providerId ||
           (authority?.current && !authority.current()) ||
           (t.continuityScope && continuity.memory(store.dir,project,providerId,source).key!==t.continuityScope))
          throw Error("Session scope changed. Reopen the original project and provider.");
        if(running(t) && !["coverage","search","inspect","handoff"].includes(action))throw Error("Wait for the turn to finish before editing memory.");
        return t;
      };
      const original=check();
      if(action==="correct" || (action==="exclude" && value===true)){
        const row=(await store.recall(original,{action:"original",n})).rows[0];
        check();
        if(hash!==row.hash)throw Error("Session memory changed. Reopen the source.");
        if(row.role==="user")continuity.memory(store.dir,project,providerId,source).withholdLearned(row.text.split("\n\n📎 ")[0]);
      }
      const result=await store.recall(check(),{action,n,hash,value,q,offset,filter});
      check();
      return result;
    }
    if (op==="memory") return projectMemory(ctx,store,args,authority);
    if(op==="importSources") {
      const engine=await hx.engineForSession().catch(()=>null);
      const library=await require("./code-import.cjs").createLibrary(engine,importHome);
      guard(ctx);
      libraries.set(ctx,library);
      return {sources:library.sources,keys:library.keys};
    }
    if(op==="importList" || op==="importTarget" || op==="importSession") {
      const library=libraries.get(ctx);
      if(!library) throw Error("Reopen Import Session.");
      if(op==="importList") {
        if(!library.keys.includes(args.key)) throw Error("Unknown source.");
        const result=await library.list(args.key);
        guard(ctx);
        return result;
      }
      const item=library.entries.get(args.token);
      if(!item || item.busy) throw Error("Select a session to import.");
      if(op==="importTarget") {
        const original=await projects.importTarget(ctx,item.row.cwd);
        const detected=original.path && await library.project(args.token);
        const nested=detected && detected!==original.path && await projects.importTarget(ctx,detected);
        item.target=nested?.path ? nested : original;
        guard(ctx);
        return item.target.path;
      }
      if(item.saved && store.entries.has(item.saved)) return store.entries.get(item.saved);
      item.busy=true;
      const id=randomUUID();
      const destinationFile=path.join(store.dir,"threads",id+".json");
      try {
        const {providerId}=args;
        const [project,engine,{store:company},{codeProviders},{retainHistory}]=await Promise.all([
          args.projectId?projects.get(ctx,args.projectId):null,hx.engineForSession(),ctx.core(),runtime(),import("../core/agent/compaction.mjs")]);
        const provider=codeProviders(engine,company.load(ctx.loc).settings).find(p=>p.id===providerId);
        if(!provider) throw Error("Choose an available coding provider.");
        const current=()=>{
          guard(ctx);
          if(library!==libraries.get(ctx) || authority?.current && !authority.current()) throw Error("Reopen Import Session.");
        };
        current();
        if(!project && !item.target) throw Error("Select a session to confirm its project.");
        const imported=await library.load(args.token,project||{path:item.target.path||require("node:os").homedir()},destinationFile);
        const events=Array.isArray(imported)?imported:imported.events;
        current();
        const destination=project||item.target.commit();
        const projectId=destination.id;
        if((await projects.get(ctx,projectId)).path!==destination.path) throw Error("Project changed.");
        current();
        const history=imported.history??retainHistory(events.filter(e=>e.type!=="note").map(e=>({role:e.type,content:e.text})));
        const title=item.title||imported.firstPrompt||events.find(e=>e.type==="user")?.text||"Imported session";
        const thread={id,pageEnds:imported.pageEnds,projectId,providerId,access:"read_only",state:"idle",updatedAt:Date.now(),
          title:title.replace(/\s+/g," ").slice(0,180),history,events,model:provider.kind==="builtin"?"":provider.models[0]||"",
          continuityScope:continuity.memory(store.dir,destination,providerId,engine.sources[providerId]).key};
        store.write(thread,false,true);
        item.saved=thread.id;
        notify(ctx,thread.id);
        return header(thread);
      } finally {
        item.busy=false;
        if(item.saved!==id) scrollback.remove(destinationFile);
      }
    }
    if (op === "state") {
      const [{codeProviders},engine,{store:company}] = await Promise.all([runtime(),hx.engineForSession().catch(()=>null),ctx.core()]);
      if (typeof args.discover==="string") await engine?.refreshModels?.(args.discover,args.force===true);
      if (typeof args.inspect==="string") await engine?.inspectModel?.(args.inspect,args.model);
      guard(ctx);
      const providers = engine ? codeProviders(engine,company.load(ctx.loc).settings) : [];
      return { threads:[...store.entries.values()].sort((a,b)=>b.updatedAt-a.updatedAt),providers };
    }
    const text=op==="send" ? args.prompt : op==="steer" ? args.text : undefined;
    const report=args.id && !args.attachments?.length && reports.request(text);
    if(report && !args.parentId) {
      requireRun(ctx);
      const activeRun=runs.get(args.id);
      if(activeRun && activeRun.ctx!==ctx) throw Error("Unknown Code session.");
      const t=activeRun?.thread ?? store.get(args.id);
      if(op==="send" && args.projectId!==t.projectId) throw Error("Wrong project for this session.");
      if(activeRun && !report.stop) {
        activeRun.steer(text);
        return true;
      }
      if(activeRun) {
        authority?.grants.delete(args.id);
        if(!["Applying","Applied"].includes(t.swarm?.phase)) activeRun.stop();
        await activeRun.done;
        requireRun(ctx);
        if(runs.has(args.id)) throw Error("This session has started a new turn.");
      }
      const saved=store.get(args.id);
      reports.finish(saved,text.trim(),Date.now());
      store.write(saved,false,true);
      notify(ctx,args.id);
      return op==="send"?{id:saved.id}:true;
    }
    // Fresh report requests must never enter a patch-producing plan.
    if(op==="send" && !args.id && args.swarm && reports.request(text))
      return submit(ctx,store,{...args,swarm:false,access:"read_only",shareImages:false},authority);
    if (op === "send" || op === "resume") return submit(ctx,store,args,authority,op==="resume");
    const run = runs.get(args.id);
    if (run && run.ctx !== ctx) throw Error("Unknown Code session.");
    if(op==="profile") {
      if(!run) return "turn";
      return run.profile(args,authority);
    }
    if (op === "workerPreview") {
      const read=run?.workers.get(args.worker);
      if (!read) return null;
      await projects.get(ctx,run.projectId);
      guard(ctx);
      const result=await read();
      guard(ctx);
      return runs.get(args.id)===run && run.workers.get(args.worker)===read ? result : null;
    }
    if (op === "preview") {
      const item = previews.get(args.previewId);
      if (!item || item.ctx !== ctx) return null;
      await projects.get(ctx,item.projectId);
      guard(ctx);
      if (!previews.has(args.previewId)) return null;
      return item.screenshots.map(png=>"data:image/png;base64,"+png.toString("base64"));
    }
    if (op === "threadSummary") {
      // Sidebar changes never need transcript pages, recovery or preview data.
      // Running turns can be newer than the last persisted header.
      const saved = run?.thread ?? store.entries.get(args.id);
      if (!saved) throw Error("Code session not found in this company.");
      const row = header(saved);
      if (!run && row.access === "full_access" && !(authority?.current?.() && store.approved(saved))) {
        row.access = "read_only";
        delete row.shareImages;
      }
      return row;
    }
    if (op === "thread" || op === "earlier") {
      const thread = run?.thread ?? store.get(args.id);
      const row = op === "earlier" ? store.earlier(thread,args.before) : detail(thread);
      if(!run && row.swarm && ["Stopped","Failed"].includes(row.swarm.phase) &&
          /^[a-f0-9]{64}$/.test(thread.continuityScope) &&
          fs.existsSync(path.join(store.dir,"threads",thread.id+".json.swarm",thread.continuityScope,"state.json")))
        row.savedPlan=true;
      // Old applied runs only stored a prompt and verification statistics.
      // Derive launch hints from the current project without mutating history.
      if(!run && row.report && row.swarm?.phase==="Applied" && !row.swarm.delivery){
        try {
          const project=await projects.get(ctx,thread.projectId);
          const {delivery}=await import("../core/agent/delivery.mjs");
          const info=await delivery(project.path,row.report.files,null,row.report.goal);
          row.swarm.delivery={...info,legacy:true};
        } catch { /* Keep disconnected project history readable. */ }
        guard(ctx);
      }
      // Omit expired preview IDs so mounted transcripts release their images.
      row.events = row.events.map(e=>e.previewId && !previews.has(e.previewId) ? {...e,previewId:undefined} : e);
      if (!run && row.access === "full_access" && !(authority?.current?.() && store.approved(thread))) {
        row.access = "read_only";
        delete row.shareImages;
      }
      return row;
    }
    if (op === "deleteClosed") {
      const ids=args.ids;
      if (!Array.isArray(ids) || !ids.length || new Set(ids).size!==ids.length) throw Error("Choose closed sessions.");
      const open=new Set((await projects.list(ctx)).map(p=>p.id));
      guard(ctx);
      if(authority?.current && !authority.current()) throw Error("The window changed.");
      // Validate the entire confirmed selection before removing a single record.
      for(const id of ids) {
        const row=store.entries.get(id);
        if(!row || open.has(row.projectId) || runs.has(id) || running(row) || row.queuedForEdits)
          throw Error("Closed projects changed. Check the list and try again.");
      }
      const removed=[];
      for(const id of ids) {
        try {
          dropPreviews(ctx,store.entries.get(id).projectId,id);
          store.remove(id);
        } catch {
          if(store.entries.has(id)) break;
        }
        authority?.grants.delete(id);
        removed.push(id);
      }
      return removed;
    }
    if (op === "delete") {
      if (run) throw Error("Stop the running session first.");
      dropPreviews(ctx,store.entries.get(args.id)?.projectId,args.id);
      store.remove(args.id);
      authority?.grants.delete(args.id);
      return true;
    }
    if (op === "organize") {
      if(!["pinned","archived"].includes(args.field) || typeof args.value!=="boolean") throw Error("Invalid session option.");
      if(run && args.field==="archived") throw Error("Stop this session before archiving.");
      const t=run?.thread ?? store.get(args.id);
      t[args.field]=args.value;
      store.write(t,false,true);
      notify(ctx,args.id);
      return true;
    }
    if (op === "rename") {
      const t = run?.thread ?? store.get(args.id);
      t.title = input(args.title,160,"title");
      store.write(t);
      notify(ctx,args.id);
      return true;
    }
    if (!run && op==="steer" && args.composer===true) return "finished";
    if (!run) throw Error("This Code session is no longer running.");
    if (op === "stop") { authority?.grants.delete(args.id); run.stop(); await run.done; }
    else if (op === "steer" || op === "answer") {
      requireRun(ctx);
      if (op === "answer") run.answer(args.questionId,args.value);
      else run.steer(args.text,args.appRefs,args.attachments);
    } else throw Error("Unknown Code operation.");
    return true;
  }

  async function interrupt(home) {
    for (const pending of opening) if (!home || home === pending.ctx.home) pending.cancelled = true;
    const targets = [...runs.values()].filter(r => !home || home === r.ctx.home);
    for (const r of targets) r.stop(closing ? "Switchyard closed." : "Stopped by the founder.");
    await Promise.allSettled(targets.map(r=>r.done));
  }
  return { invoke, busy, reservations, interrupt, dropPreviews, forgetMemory, async shutdown() {
    closing=true;
    previews.clear();
    await interrupt();
    await Promise.allSettled([...stores.values()].map(async store=>(await store).close()));
  } };
};
