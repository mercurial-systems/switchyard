const fs=require("node:fs");
const path=require("node:path");
const {Worker,isMainThread,parentPort,workerData}=require("node:worker_threads");
const {randomUUID}=require("node:crypto");
const {homedir}=require("node:os");

function clean(text) {
  return String(text??"").replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/g,"[private key removed]")
    .replace(/\b(?:sk-[\w-]{16,}|gh[pousr]_[\w-]{16,}|github_pat_[\w-]+|Bearer\s+[^\s"']+)/gi,"[redacted]")
    .replace(/((?:api[_-]?key|password|secret|token)["']?\s*[:=]\s*["']?)[^\s"',}]+/gi,"$1[redacted]");
}
function text(value) {
  if(Array.isArray(value)) return value.map(text).filter(Boolean).join("\n");
  if(typeof value==="string") return value;
  if(value && (!value.type || ["text","input_text","output_text"].includes(value.type))) return value.text||"";
  return "";
}
function transcript() {
  const events=[];
  function add(type,value,title,chunk=false,timestamp) {
    if(typeof value!=="string" || !value) return;
    if(chunk && events.at(-1)?.type===type) events.at(-1).text+=value;
    else {
      const event=type==="note"?{type,name:"import-log",title:clean(title||"Tool activity"),text:value}:{type,text:value};
      const at=typeof timestamp==="string" && /^\d{4}-\d\d-\d\dT/.test(timestamp)?Date.parse(timestamp):timestamp;
      if(Number.isSafeInteger(at) && at>0 && at<=8640000000000000)
        event.at=typeof timestamp==="number" && at<1e11?at*1000:at;
      events.push(event);
    }
  }
  function tool(name,data) {
    add("note",typeof data==="string"?data:JSON.stringify(data??{}),name);
  }
  function update(u) {
    const kind=u?.sessionUpdate;
    if(kind==="user_message_chunk"||kind==="agent_message_chunk")
      add(kind==="user_message_chunk"?"user":"assistant",text(u.content),null,true,u.timestamp);
    if(kind==="tool_call"||kind==="tool_call_update") {
      const content=(u.content||[]).map(c=>c.type==="diff"?c.path+"\n"+c.newText:text(c.content)).join("\n");
      tool(u.title||u.kind||"Tool update",content||u.rawOutput||u.rawInput||u.status);
    }
  }
  function record(r) {
    if(!r || r.isMeta || r.isSidechain) return;
    const m=r.type==="response_item"?r.payload:typeof r.message==="object"?r.message:r;
    if(!m) return;
    if(["local_shell_call","function_call","function_call_output","custom_tool_call","custom_tool_call_output"].includes(m.type))
      return tool(m.name||"Tool result",m.arguments??m.input??m.output??m.action);
    const role=m.role??r.role??r.type;
    if(!["user","assistant","gemini","model"].includes(role)) return;
    const content=m.content??m.parts??m.message;
    for(const b of Array.isArray(content)?content:[content]) {
      if(b?.type==="tool_use"||b?.type==="tool_result") tool(b.name||"Tool result",b.input??(text(b.content)||b.content));
      else {
        const value=text(b);
        if(role==="user" && /^\s*(?:# AGENTS\.md instructions for |<(?:environment_context|system-reminder|permissions instructions|local-command-caveat)>)/.test(value)) continue;
        add(role==="user"?"user":"assistant",value,null,false,r.timestamp??m.timestamp);
      }
    }
    for(const t of r.toolCalls||[]) tool(t.name,t.result??t.args);
  }
  function finish(requireMessage=true) {
    if(requireMessage && !events.some(e=>e.type!=="note" && e.text.trim())) throw Error("No messages available for replay.");
    return events.flatMap(e=>{
      const value=clean(e.text), out=[];
      for(let i=0;i<value.length;){
        let end=Math.min(i+400000,value.length);
        // A split surrogate would be replaced when writing each event to SQLite.
        if(end<value.length && /[\uD800-\uDBFF]/.test(value[end-1]) && /[\uDC00-\uDFFF]/.test(value[end]))end--;
        out.push({...e,text:value.slice(i,end)});
        i=end;
      }
      return out;
    });
  }
  return {record,update,finish,events};
}

// The worker sees only fixed history roots and main-issued descriptors. Never
// accept a path from a renderer or follow a transcript link outside a root.
function openHistory(file,root) {
  const base=fs.realpathSync(root), rel=path.relative(root,file);
  if(rel.startsWith("..")||path.isAbsolute(rel)||fs.realpathSync(file)!==path.join(base,rel)) throw Error();
  const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0)|(fs.constants.O_NONBLOCK||0));
  try {
    const stat=fs.fstatSync(fd);
    if(!stat.isFile()||stat.nlink!==1) throw Error();
    return {fd,stat};
  } catch(e) {fs.closeSync(fd);throw e;}
}
function read(file,root,limit) {
  const {fd,stat}=openHistory(file,root);
  try {
    const buf=Buffer.alloc(Math.min(stat.size,limit));
    const n=fs.readSync(fd,buf,0,buf.length,0);
    if(n!==buf.length) throw Error();
    return buf.toString();
  } finally {fs.closeSync(fd);}
}
function lines(body) {
  const rows=[];
  for(const line of body.split("\n")) {
    if(line.trim()) try {rows.push(JSON.parse(line));} catch {}
  }
  return rows;
}
function preview(row) {
  const body=read(row.file,row.root,65536);
  const records=row.file.endsWith(".json") ? (()=>{try{return [JSON.parse(body)];}catch{return [];}})():lines(body);
  const t=transcript();
  let cwd=row.cwd, title=row.title;
  for(const r of records) {
    if(!r) continue;
    cwd ||= r.cwd || (r.type==="session_meta" && r.payload?.cwd);
    title=r.customTitle || r.thread_name || title || r.summary;
    if(Array.isArray(r.messages)) r.messages.forEach(t.record);
    else if(r.type==="message" && r.payload?.type) t.record(r.payload);
    else t.record(r);
  }
  // Large metadata frames and multi-line Gemini JSON can exceed the prefix.
  const prompt=t.events.find(e=>e.type==="user")?.text;
  if(!prompt && !title && row.size>65536) {
    const prefix=read(row.file,row.root,512*1024);
    const match=prefix.match(/"(?:role|type)"\s*:\s*"user"[\s\S]{0,1024}?"(?:text|content)"\s*:\s*("(?:[^"\\]|\\.)*")/);
    if(match) try {title=JSON.parse(match[1]);}catch{}
  }
  return {...row,cwd:typeof cwd==="string"?cwd:"",title:clean(title||prompt||"").replace(/\s+/g," ").trim().slice(0,180)};
}
// Snapshot the length on a validated descriptor so an active session can't
// keep an import running forever. Decode across buffer boundaries.
function* chunks(row) {
  const {fd,stat}=openHistory(row.file,row.root);
  try {
    const decoder=new (require("node:string_decoder").StringDecoder)("utf8");
    const buf=Buffer.allocUnsafe(256*1024);
    for(let offset=0;offset<stat.size;) {
      const n=fs.readSync(fd,buf,0,Math.min(buf.length,stat.size-offset),offset);
      if(!n) throw Error("Incomplete history");
      offset+=n;
      yield decoder.write(buf.subarray(0,n));
    }
    yield decoder.end();
  } finally {fs.closeSync(fd);}
}

function* historyLines(row) {
  let pending="";
  for(const chunk of chunks(row)) {
    let start=0;
    for(let end;(end=chunk.indexOf("\n",start))!==-1;start=end+1) {
      yield pending+chunk.slice(start,end);
      pending="";
    }
    pending+=chunk.slice(start);
  }
  if(pending) yield pending;
}

// Gemini stores one JSON document. Extract individual top-level messages,
// keeping nested arrays, tool arguments and escaped quotes within each object.
function* geminiMessages(row) {
  let depth=0, quoted=false, escaped=false, key="", messages=false, pending="";
  for(const chunk of chunks(row)) {
    let start=messages && depth>2?0:-1;
    for(let i=0;i<chunk.length;i++) {
      const c=chunk[i];
      if(quoted) {
        if(escaped) escaped=false;
        else if(c==="\\") escaped=true;
        else if(c==='"') quoted=false;
        else if(depth===1 && key.length<9) key+=c;
      } else if(c==='"') {quoted=true;key="";}
      else if(c==="{" || c==="[") {
        if(depth===1 && c==="[" && key==="messages") messages=true;
        if(messages && depth===2) start=i;
        depth++;
      } else if(c==="}" || c==="]") {
        depth--;
        if(messages && depth===2 && start>=0) {
          yield pending+chunk.slice(start,i+1);
          pending="";
          start=-1;
        }
        if(messages && depth===1) return;
      } else if(depth===1 && c===",") key="";
    }
    if(start>=0) pending+=chunk.slice(start);
  }
  if(messages) yield "incomplete";
}

async function streamHistory(row,destination,agent) {
  const scrollback=require("./code-scrollback.cjs");
  const {retainHistory,controlRecord}=await import("../core/agent/compaction.mjs");
  let snapshot={events:[]}, history=[], firstPrompt="", seen=false, malformed=0;
  const t=transcript();
  let size=0;
  function flush() {
    if(!t.events.length) return;
    const batch=t.finish(false);
    t.events.length=0;
    size=0;
    for(const e of batch) {
      if(e.type==="note") continue;
      if(e.text.trim()) seen=true;
      if(controlRecord(e.text))continue;
      if(!firstPrompt && e.type==="user") firstPrompt=e.text.slice(0,180);
      if(destination) history.push({role:e.type,content:e.text});
    }
    snapshot.events.push(...batch);
    if(destination) {
      history=retainHistory(history);
      snapshot=scrollback.stage(destination,snapshot);
    }
  }
  if(agent) {
    const {agentHistory}=await import("../core/agent/external.mjs");
    // Keep the unfinished message across batches so split credentials are
    // redacted together and adjacent chunks still form one answer.
    await agentHistory(agent,row.id,u=>{
      const start=Math.max(0,t.events.length-1);
      const before=t.events[start]?.text.length||0;
      t.update(u);
      size-=before;
      for(let i=start;i<t.events.length;i++) size+=t.events[i].text.length;
      if(t.events.length>1 && (size>=512*1024 || t.events.length>=512)) {
        const last=t.events.pop();
        flush();
        t.events.push(last);
        size=last.text.length;
      }
    });
  } else {
    const records=row.file.endsWith(".json")?geminiMessages(row):historyLines(row);
    for(const line of records) {
      if(!line.trim()) continue;
      let r;
      try {r=JSON.parse(line);} catch {malformed++;continue;}
      const start=t.events.length;
      if(Array.isArray(r?.messages)) r.messages.forEach(t.record);
      else if(r?.type==="message" && r.payload?.type) t.record({...r.payload,timestamp:r.payload.timestamp??r.timestamp});
      else t.record(r);
      for(let i=start;i<t.events.length;i++) size+=t.events[i].text.length;
      if(size>=512*1024 || t.events.length>=512) flush();
    }
  }
  if(malformed) t.events.push({type:"note",name:"import-log",title:"Incomplete history",text:malformed+" unreadable history records skipped."});
  flush();
  if(!seen) throw Error("No messages available for replay.");
  return destination?{...snapshot,history,firstPrompt}:snapshot.events;
}
// A transcript may begin in a directory containing many apps. Treat tool
// arguments as inert evidence, never shell input or a new filesystem grant.
async function inferProject(row) {
  const {blocked}=await import("../core/agent/tools.mjs");
  const root=row.cwd;
  const candidates=new Map(), cache=new Map();
  const manifests=["Cargo.toml","package.json","pyproject.toml","go.mod","Package.swift","CMakeLists.txt","pom.xml","build.gradle","build.gradle.kts","pubspec.yaml","index.html"];
  function regular(dir,name) {
    try {return fs.lstatSync(path.join(dir,name)).isFile();} catch {return false;}
  }
  if(!root || !path.isAbsolute(root) || fs.realpathSync(root)!==root ||
     manifests.slice(0,-1).some(name=>regular(root,name))) return root;
  function locate(dir) {
    if(dir===root) return null;
    if(cache.has(dir)) return cache.get(dir);
    let found=null;
    try {
      if(fs.realpathSync(dir)===dir && fs.lstatSync(dir).isDirectory())
        found=manifests.some(name=>regular(dir,name))?dir:locate(path.dirname(dir));
    }catch{}
    cache.set(dir,found);
    return found;
  }
  function vote(value,base=root,file=false) {
    if(typeof value!=="string" || !value || value.includes("\0")) return;
    const dest=path.resolve(base,value);
    const dir=file?path.dirname(dest):dest;
    const rel=path.relative(root,dir);
    if(!rel || path.isAbsolute(rel) || rel.split(path.sep).some(x=>x.startsWith(".") || blocked(x) || ["target","dist","build"].includes(x))) return;
    const project=locate(dir);
    if(project) candidates.set(project,(candidates.get(project)||0)+(file?3:1));
  }
  function activity(m) {
    if(!m || !["function_call","custom_tool_call","local_shell_call","tool_use"].includes(m.type)) return;
    let args=m.arguments??m.input??m.action;
    // Codex also records nested tool calls as JavaScript source. Only read
    // literal path hints. Never evaluate the wrapper or shell commands.
    if(m.name==="exec" && typeof args==="string") {
      for(const match of args.matchAll(/\b(?:workdir|cwd)\s*:\s*(['"`])([^'"`\n$\\]{1,1024})\1/g)) vote(match[2]);
      for(const match of args.matchAll(/(?:^|[\s;|&'"`])cd[ \t]+(?:["']([^"'\n$`\\]{1,1024})["']|([^\s;|&'"`$\\)]+))/gm)) vote(match[1]||match[2]);
      for(const match of args.matchAll(/^\*\*\* (?:Update|Add|Delete) File: (.+)$/gm)) vote(match[1],root,true);
      return;
    }
    if(typeof args==="string" && args.startsWith("{")) {
      try {args=JSON.parse(args);} catch {return;}
    }
    const wd=args?.workdir??args?.working_directory??args?.cwd;
    vote(wd);
    const base=typeof wd==="string"?path.resolve(root,wd):root;
    vote(args?.file_path??args?.path,base,true);
    const cmd=args?.cmd??args?.command;
    if(typeof cmd==="string") {
      const cd=cmd.match(/^\s*cd\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/);
      if(cd) vote(cd[1]||cd[2]||cd[3],base);
    }
    if(m.name==="apply_patch") {
      const patch=typeof args==="string"?args:args?.patch;
      if(typeof patch==="string") for(const match of patch.matchAll(/^\*\*\* (?:Update|Add|Delete) File: (.+)$/gm)) vote(match[1],base,true);
    }
  }
  for(const line of historyLines(row)) {
    if(!/function_call"|custom_tool_call"|local_shell_call"|tool_use"/.test(line)) continue;
    let r;
    try {r=JSON.parse(line);}catch{continue;}
    if(r?.isMeta || r?.isSidechain) continue;
    if(r?.type==="response_item") activity(r.payload);
    if(r?.message?.role==="assistant" && Array.isArray(r.message.content)) r.message.content.forEach(activity);
  }
  const ranked=[...candidates].sort((a,b)=>b[1]-a[1]);
  const title=row.title?.trim().toLowerCase();
  const named=ranked.filter(([dir])=>{
    if(!title) return false;
    if(path.basename(dir).toLowerCase()===title) return true;
    try {return read(path.join(dir,"README.md"),dir,512).split("\n")[0].replace(/^#+\s*/,"").trim().toLowerCase()===title;}catch{return false;}
  });
  if(named.length===1) return named[0][0];
  const total=ranked.reduce((n,x)=>n+x[1],0);
  return ranked.length && ranked[0][1]>=3 && ranked[0][1]>=total*.8 ? ranked[0][0] : root;
}
async function disk({home,env,row,destination,agent,infer}) {
  if(infer) return inferProject(infer);
  if(row) return streamHistory(row,destination,agent);
  const {sessionRoots,findSessions}=await import("../core/outside.mjs");
  const roots=sessionRoots(env,home), titles=new Map();
  for(const dir of roots.codex) {
    const base=path.dirname(dir);
    try {
      for(const line of historyLines({file:path.join(base,"session_index.jsonl"),root:base})) {
        try {const r=JSON.parse(line); if(r.id) titles.set(r.id,r.thread_name);}catch{}
      }
    }catch{}
  }
  const rows=[];
  for(const item of findSessions({roots})) {
    const root=roots[item.source].find(dir=>item.file.startsWith(dir+path.sep));
    const id=path.basename(item.file).replace(/\.jsonl?$/,"").replace(/^rollout-.*?([a-f0-9-]{36})$/i,"$1");
    try {rows.push(preview({...item,root,id,title:item.source==="codex"?titles.get(id):undefined,at:item.mtimeMs}));}catch{}
  }
  return rows;
}
if(!isMainThread && workerData?.switchyardHistory) {
  disk(workerData).then(data=>parentPort.postMessage(data),e=>parentPort.postMessage({failure:e.message==="No messages available for replay."?"empty":e.code==="ENOSPC"?"space":"read"}));
}
function inWorker(data) {
  return new Promise((resolve,reject)=>{
    const w=new Worker(__filename,{workerData:{...data,switchyardHistory:true}});
    const fail=()=>reject(Error("Could not read this history. Refresh and try again."));
    w.once("message",value=>{
      if(!value?.failure) return resolve(value);
      const reasons={
        empty:"This session has no readable user or assistant messages.",
        space:"There is not enough free disk space to import this session."};
      if(reasons[value.failure]) reject(Error(reasons[value.failure]));
      else fail();
    });
    w.once("error",fail);
    w.once("exit",fail);
  });
}
exports.createLibrary=async function(engine,home) {
  const {agentHistory}=await import("../core/agent/external.mjs");
  const {SOURCES}=await import("../core/models.mjs");
  const {which}=require("./userpath.cjs");
  const agents=new Map(), entries=new Map(), pending=new Map();
  const env={...process.env,PATH:engine?.PATH||process.env.PATH};
  const fixture=home|| (process.env.SWITCHYARD_SMOKE?process.env.SWITCHYARD_HOME:null);
  for(const s of Object.values(engine?.sources||{}))
    if(s.enabled && s.kind==="agent" && path.isAbsolute(s.command||"")) agents.set(s.id,s);
  if(!fixture) for(const s of SOURCES) {
    if(s.kind!=="agent"||agents.has(s.id)) continue;
    const command=await which(s.command);
    if(command && path.isAbsolute(command)) agents.set(s.id,{...s,command});
  }
  const names={claude:"Claude Code",codex:"Codex",cursor:"Cursor",gemini:"Gemini"};
  const sources=[...agents.values()].map(s=>({id:s.id,name:s.name||s.id}));
  for(const id of ["claude","codex"]) if(engine?.sources?.[id]?.enabled) sources.push({id,name:names[id]});
  const opts=(a,cwd)=>({binaryHash:a.binaryHash,command:a.command,args:a.args,cwd,env});
  async function list(key) {
    const agent=agents.get(key);
    const rows=key===":local"?await inWorker({home:fixture||homedir(),env:fixture?{}:{
      CLAUDE_CONFIG_DIR:env.CLAUDE_CONFIG_DIR,CODEX_HOME:env.CODEX_HOME,APPDATA:env.APPDATA
    }}):agent?await agentHistory(opts(agent,homedir())):[];
    return rows.map(r=>{
      const token=randomUUID(), source=agent?.id||r.source;
      entries.set(token,{row:r,agent,title:clean(r.title||"").slice(0,180)});
      return {token,source,name:agent?.name||names[source]||source,title:clean(r.title||"").slice(0,180)||"Untitled session",
        cwd:r.cwd,at:r.at,ref:source+":"+r.id};
    });
  }
  return {sources,keys:[":local",...agents.keys()],list(key){
    if(!pending.has(key)) pending.set(key,list(key));
    return pending.get(key);
  },async project(token){
    const item=entries.get(token);
    if(!item || item.agent || !item.row.file.endsWith(".jsonl")) return item?.row.cwd;
    item.inferred??=inWorker({infer:item.row}).catch(()=>item.row.cwd);
    return item.inferred;
  },async load(token,project,destination){
    const item=entries.get(token);
    if(!item) throw Error("Refresh the session list.");
    const {agent,row}=item;
    if(!agent) return inWorker({row,destination});
    return inWorker({row,destination,agent:opts(agent,project.path)});
  },entries};
};
