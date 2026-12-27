// One serial queue per company. The main process alone selects the snapshot,
// creates the private directory and owns deletion. Workers never open projects.
const fs=require("node:fs");
const {Worker,isMainThread,parentPort}=require("node:worker_threads");
const {createHash}=require("node:crypto");
const scrollback=require("./code-scrollback.cjs");
const reports=require("./code-report.cjs");
const {unsafe,opaque,fileName}=require("./code-continuity.cjs");
const digest=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const hostChecks=new Set(["check_syntax","browser_check","cargo check","node --test","vitest run","jest","tsc -b","tsc --noEmit","vite build"]);
const safe=text=>typeof text==="string" && !unsafe(text) && !opaque.test(text);
const tokens=/[\p{L}\p{N}_-]+/gu;
const terms=(text,numeric=false)=>[...new Set(text.toLowerCase().match(numeric?tokens:/[\p{L}\p{N}_-]{3,}/gu)??[])]
  .filter(t=>t.length<=64 && (!numeric || /^.../u.test(t) || /^\d+$/.test(t)));
const category=text=>evidencePatterns.corrections.test(text)?"Correction":
  evidencePatterns.decisions.test(text)?"Decision":"Message";

// Never salvage material with explicit credential or injection indicators.
// A long path, separator or opaque blob alone used to hide an entire brief.
// Remove the whole whitespace-delimited field, including any attached suffix.
function indexText(role,text){
  if(typeof text!=="string")return;
  // "task-specific" contains a key prefix. Mask the entire ambiguous word
  // before screening the rest, never relax the explicit credential rules.
  if(role==="user")text=text.replace(/(?<!\S)(?:task|risk|disk)-[\w-]{8,}(?=[.,!?]?(?:\s|$))/gi,"[omitted]");
  if(unsafe(text))return;
  if(!opaque.test(text))return text.replaceAll("[omitted]","").trim()?text:undefined;
  if(role!=="user")return;
  const masked=text.replace(/\S+/gu,word=>opaque.test(word)?"[omitted]":word);
  if(masked.replaceAll("[omitted]","").trim() && safe(masked))return masked;
}

const followUp=/^(?:please\s+)?(?:continue|resume|keep going|retry|try again|go on|carry on|move on|pick up where (?:we|you) left off|resume interrupted work|review interruption|review interrupted work in read-only mode)(?:(?:\s*[,;.!…–—-]\s*|\s+)(?:and\s+)?(?:move on|keep going|go on|carry on|please|with (?:the )?(?:task|swarm|project)))?[.!…\s]*$/i;
const remaining=/\b(?:remaining|pending|blocked|still need|todo|next steps?|unresolved|outstanding)\b/i;
const reported=/\b(?:verified|passed|failed|tests? ran|checked|validation|verification)\b/i;
const evidencePatterns={
  decisions:/\b(?:decided|decisions?|agreed|chose|chosen|always|never|must|prefer|keep)\b/i,
  corrections:/\b(?:corrections?|corrected|actually|instead|incorrect|wrong|replace|no longer)\b/i,
  outstanding:remaining,
  attempts:/\b(?:tried|attempt(?:ed|s)?|retry|retried|fail(?:ed|ure|ures)?|errors?|timed out|unsuccessful|couldn't|could not|didn't work|did not work)\b/i,
  verification:/\b(?:verified|verification|validation|tested|checked|passed|tests?|build (?:succeeded|failed|completed)|typecheck|lint)\b/i,
  files:/(?:^|[\s"'(\x60])(?:[\w.-]+\/)*(?:Dockerfile|Makefile|[\w.-]+\.(?:[cm]?[jt]sx?|json|html?|css|scss|mdx?|py|rb|go|rs|java|swift|c|cpp|h|sql|toml|ya?ml|sh|svg|png|lock|txt|csv|xml|vue|svelte|kt|cs|php))\b/i
};
const scopeOf=t=>digest([t.projectId,t.providerId,t.continuityScope,t.archiveStart]);
const version=6; // Include short numbers in postings for existing archives.
function coverage(db,t){
  const base=t.pageEnds?.at(-1)??0,total=base+t.events.length;
  let through=0;
  if(db.prepare("SELECT 1 FROM sqlite_master WHERE name='cursor'").get()){
    const state=db.prepare("SELECT * FROM cursor").get();
    if(state?.version===version && state.scope===scopeOf(t) &&
       (!state.through || t.pageEnds?.includes(state.through))){
      through=state.through;
      if(through===base && db.prepare("SELECT hash FROM tail").get()?.hash===digest(t.events))through=total;
    }
  }
  return {through,total};
}

// One posting per category per effective message. Position is a Unicode
// offset, so even a match in the last paragraph can be paged by session_range.
function evidenceWriter(db){
  const clear=db.prepare("DELETE FROM evidence WHERE n=?");
  const post=db.prepare("INSERT INTO evidence VALUES(?,?,?)");
  return (n,text,corrected=false)=>{
    clear.run(n);
    if(!text)return;
    for(const [filter,pattern] of Object.entries(evidencePatterns)){
      const pos=filter==="corrections" && corrected?0:text.search(pattern);
      if(pos>=0)post.run(filter,n,Array.from(text.slice(0,pos)).length);
    }
  };
}

function queue(){
  let worker,active,timer,closed=false;
  const jobs=[],background=new Set();
  function next(){
    if(active||closed)return;
    clearTimeout(timer);
    if(!jobs.length && !background.size){
      timer=setTimeout(()=>{worker?.terminate();worker=null;},2000);
      timer.unref();
      worker?.unref();
      return;
    }
    active=jobs.shift();
    if(!active){
      const file=background.values().next().value;
      background.delete(file);
      active={file,background:true,args:{action:"index"},resolve:()=>{},reject:()=>{}};
    }
    function finish(value){
      clearTimeout(timer);
      const job=active;
      active=null;
      if(job.deleted){
        job.reject(Error("Session deleted."));
        next();
        return;
      }
      if(value==="more"){
        // Yield between durable batches even for a foreground search. Never
        // answer from a partial index (later pages may revoke earlier scope).
        if(job.background)background.add(job.file);
        else if(!job.cancelled){
          if(job.args.action==="rebuild")job.args={...job.args,action:"search"};
          // Allow other sessions to proceed without letting a read overtake
          // an earlier correction or exclusion for this session.
          const later=jobs.filter(other=>other.file===job.file && other.args.action!=="coverage");
          const unrelated=jobs.filter(other=>other.file!==job.file || other.args.action==="coverage");
          jobs.splice(0,jobs.length,...unrelated,job,...later);
        }
        next();
        return;
      }
      if(value==null)job.reject(Error("Session memory unavailable. Try rebuilding the index."));
      else job.resolve(value);
      next();
    }
    try {
      const dir=active.file+".recall";
      if(!fs.existsSync(dir))fs.mkdirSync(dir,{mode:0o700});
      if(!worker){
        const w=worker=new Worker(__filename,{workerData:{codeRecall:true}});
        w.on("message",value=>{if(worker===w)finish(value);});
        w.on("error",()=>{if(worker===w){worker=null;finish(null);}});
        w.on("exit",()=>{if(worker===w){worker=null;if(active)finish(null);}});
      }
      worker.ref();
      worker.postMessage({file:active.file,args:active.args});
      timer=setTimeout(()=>{worker.terminate();worker=null;finish(null);},60000);
    } catch {setImmediate(()=>{if(!closed)finish(null);});}
  }
  function schedule(file,args,signal){
    if(closed)throw Error("Session memory closed.");
    if(!args){background.add(file);next();return;}

    if(jobs.length>=64)throw Error("Session memory is busy. Try again.");
    signal?.throwIfAborted();
    return new Promise((resolve,reject)=>{
      const cleanup=()=>signal?.removeEventListener("abort",cancel);
      const job={file,args,resolve:v=>{cleanup();resolve(v);},reject:e=>{cleanup();reject(e);}};
      const cancel=()=>{
        job.cancelled=true;
        const i=jobs.indexOf(job);
        if(i>=0)jobs.splice(i,1);
        job.reject(signal.reason);
      };
      signal?.addEventListener("abort",cancel,{once:true});
      // Progress reads expose only counts and can pass a multi-batch job.
      if(args.action==="coverage")jobs.unshift(job);
      else jobs.push(job);
      next();
    });
  }
  return {schedule,async close(){
    closed=true;
    clearTimeout(timer);
    background.clear();
    for(const job of jobs.splice(0))job.reject(Error("Session memory closed."));
    active?.reject(Error("Session memory closed."));
    const w=worker;
    worker=null;
    await w?.terminate();
  },remove(file){
    background.delete(file);
    if(active?.file===file)active.deleted=true;
    for(let i=jobs.length-1;i>=0;i--)if(jobs[i].file===file)
      jobs.splice(i,1)[0].reject(Error("Session deleted."));
    fs.rmSync(file+".recall",{recursive:true,force:true});
  }};
}

function termWriter(db){
  let insert;
  return (n,text)=>{
    insert??=db.prepare("INSERT OR IGNORE INTO terms VALUES(?,?)");
    // Short numbers must not displace existing automatic recall terms.
    let normal=0;
    for(const word of terms(text,true)){
      if(/^\d{1,2}$/.test(word) || normal++<4096)insert.run(word,n);
    }
  };
}

// The canonical reference is (thread UUID, zero-based absolute event number).
// Immutable pages commit their cursor and postings together. Reconcile the
// mutable tail by fingerprint, including after a crash or a page rotation.
function index(db,file,t,rebuild,restricted,controlRecord){
  const postTerms=termWriter(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS cursor(version INTEGER, through INTEGER, boundary INTEGER, scope TEXT);
    CREATE TABLE IF NOT EXISTS tail(hash TEXT);
    CREATE TABLE IF NOT EXISTS sources(n INTEGER PRIMARY KEY,at INTEGER,summary TEXT);
    CREATE TABLE IF NOT EXISTS evidence(filter TEXT,n INTEGER REFERENCES sources ON DELETE CASCADE,pos INTEGER,PRIMARY KEY(filter,n)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS evidence_event ON evidence(n);
    CREATE TABLE IF NOT EXISTS messages(n INTEGER PRIMARY KEY, role TEXT, body TEXT, kind TEXT, hash TEXT);
    CREATE TABLE IF NOT EXISTS terms(word TEXT,n INTEGER REFERENCES messages ON DELETE CASCADE,PRIMARY KEY(word,n)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS per_message ON terms(n);
    CREATE TABLE IF NOT EXISTS facts(n INTEGER PRIMARY KEY,goal INTEGER,restricted INTEGER,outcome TEXT);
    CREATE INDEX IF NOT EXISTS goals ON facts(n) WHERE goal=1;
    CREATE INDEX IF NOT EXISTS restrictions ON facts(n) WHERE restricted=1;
    CREATE INDEX IF NOT EXISTS outcomes ON facts(n) WHERE outcome IS NOT NULL;
    CREATE INDEX IF NOT EXISTS by_role ON messages(role,n);
    CREATE TABLE IF NOT EXISTS overrides(n INTEGER PRIMARY KEY,hash TEXT,pin INTEGER,hidden INTEGER,correction TEXT);
  `);
  const scope=scopeOf(t);
  const postEvidence=evidenceWriter(db);
  const source=db.prepare("INSERT OR REPLACE INTO sources VALUES(?,?,?)");
  const drop=db.prepare("DELETE FROM sources WHERE n=?");
  const state=db.prepare("SELECT * FROM cursor").get();
  let through=0,boundary=t.archiveStart??0;
  const ends=t.pageEnds??[];
  if(!scrollback.validPages(ends)||!Number.isSafeInteger(boundary)||boundary<0)throw Error();
  if(state && state.version>version)throw Error();
  if(!rebuild && state?.version===version && state.scope===scope && (!state.through || ends.includes(state.through))){
    through=state.through;
    boundary=state.boundary;
    // The tail fingerprint commits with the mutable rows. A stable snapshot
    // needs no tool replay or posting updates on each page of a search.
    if(through===(ends.at(-1)??0) && db.prepare("SELECT hash FROM tail").get()?.hash===digest(t.events))
      return through+t.events.length;
  } else {
    // v1 also indexed raw activity. Purge derived rows, retaining only
    // user controls keyed by absolute event number and original digest.
    db.exec("BEGIN IMMEDIATE; DELETE FROM messages; DELETE FROM facts; DELETE FROM sources; DELETE FROM tail; DELETE FROM cursor; COMMIT");
  }
  const existing=db.prepare("SELECT hash FROM messages WHERE n=?");
  const insert=db.prepare("INSERT INTO messages VALUES(?,?,?,?,?)");
  const remove=db.prepare("DELETE FROM messages WHERE n=?");
  const override=db.prepare("SELECT correction,hidden FROM overrides WHERE n=? AND hash=?");
  const save=db.prepare("INSERT INTO cursor VALUES(?,?,?,?)");
  const fact=db.prepare("INSERT OR REPLACE INTO facts VALUES(?,?,?,?)");
  const forget=db.prepare("DELETE FROM facts WHERE n=?");
  const postHost=db.prepare("INSERT INTO evidence VALUES(?,?,0)");
  function batch(events,start,end){
    db.exec("BEGIN IMMEDIATE");
    for(const [i,e] of events.entries()){
      const n=start+i;
      if(n>=boundary && e.type==="note" && !e.name && /^(?:Switched provider\.|Project changed to )/.test(e.text)){
        boundary=Math.max(boundary,n+1);
        db.exec("DELETE FROM messages; DELETE FROM facts; DELETE FROM sources");
      }
      if(n<boundary)continue;
      const at=Number.isSafeInteger(e.at) && e.at>0 && e.at<=8640000000000000?e.at:null;
      // Legacy option answers have no marker. Keep short permission labels local.
      const choice=e.localChoice || e.approval || (["user","assistant"].includes(e.type) && controlRecord(e.text)) || (e.inTurn && /^(?:allow|approve|reject|deny|cancel)(?: once| always| this time)?[.!]?$/i.test(e.text));
      if(choice || !["user","assistant"].includes(e.type)){
        remove.run(n);
        forget.run(n);
        drop.run(n);
        // Never index a tool's output, title, command, or imported log.
        if(!choice && e.type==="tool" && ["completed","failed"].includes(e.status)){
          const check=hostChecks.has(e.hostCheck);
          const path=["edit_file","read_file","undo_edit","create_directory"].includes(e.hostFile) && fileName(e.path);
          if(check || (path && safe(path))){
            const summary=(check?e.hostCheck:e.hostFile+" "+path)+" "+e.status;
            if(check)fact.run(n,0,0,summary);
            source.run(n,at,summary);
            postHost.run(check?"verification":"files",n);
            if(e.status==="failed")postHost.run("attempts",n);
          }
        }
        continue;
      }
      const role=e.type;
      const hash=digest([role,e.text]);
      if(existing.get(n)?.hash===hash)continue;
      remove.run(n);
      drop.run(n);
      const text=indexText(role,e.text);
      const goal=role==="user" && !e.inTurn && !reports.request(e.text) &&
        !followUp.test(String(e.text).trim());
      // An omitted goal is still a boundary. Never silently resume its predecessor.
      fact.run(n,+goal,+(role==="user" && restricted(String(e.text))),null);
      if(!text)continue;
      insert.run(n,role,text,category(text),hash);
      source.run(n,at,null);
      const settings=override.get(n,hash);
      if(controlRecord(settings?.correction)){
        db.prepare("UPDATE overrides SET hidden=1,correction=NULL WHERE n=?").run(n);
        continue;
      }
      if(!settings?.hidden){
        postTerms(n,settings?.correction??text);
        postEvidence(n,settings?.correction??text,!!settings?.correction);
      }
    }
    if(end!=null)db.exec("DELETE FROM tail");
    if(end!=null || state?.version!==version || state.boundary!==boundary || state.through!==through || rebuild || state.scope!==scope){
      db.exec("DELETE FROM cursor");
      save.run(version,end??through,boundary,scope);
    }
    if(end==null){
      db.prepare("DELETE FROM sources WHERE n>=?").run(start+events.length);
      const hash=digest(events);
      if(db.prepare("SELECT hash FROM tail").get()?.hash!==hash){
        db.exec("DELETE FROM tail");
        db.prepare("INSERT INTO tail VALUES(?)").run(hash);
      }
      db.prepare("DELETE FROM messages WHERE n>=?").run(start+events.length);
      db.prepare("DELETE FROM facts WHERE n>=?").run(start+events.length);
    }
    db.exec("COMMIT");
  }
  let processed=0;
  for(const end of ends){
    if(end<=through)continue;
    if(end<=boundary){through=end;continue;}
    if(processed++===4)return "more";
    const page=scrollback.earlier(file,{pageEnds:through?[through,end]:[end]},end);
    through=end;
    batch(page.events,page.earlier,end);
  }
  const base=ends.at(-1)??0;
  batch(t.events,base);
  return base+t.events.length;
}

function run(file,a,restricted,controlRecord){
  const {DatabaseSync}=require("node:sqlite");
  if(!fs.lstatSync(file).isFile() || !fs.lstatSync(file+".recall").isDirectory())throw Error();
  const t=JSON.parse(fs.readFileSync(file,"utf8"));
  if(!file.endsWith(t.id+".json") || (a.id && (t.id!==a.id || t.projectId!==a.projectId ||
     t.providerId!==a.providerId || t.continuityScope!==a.scope))) throw Error();
  const dest=file+".recall/archive.sqlite";
  if(fs.existsSync(dest) && (!fs.lstatSync(dest).isFile() || fs.lstatSync(dest).nlink!==1))throw Error();
  const db=new DatabaseSync(dest);
  try {
    db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=2000; PRAGMA secure_delete=ON");
    if(a.action==="coverage")return {rows:[],coverage:coverage(db,t)};
    const total=index(db,file,t,a.action==="rebuild",restricted,controlRecord);
    if(total==="more")return total;
    if(a.action==="index")return true;
    const max=a.before??total;
    if(!Number.isSafeInteger(max)||max<0||max>total)throw Error();
    db.exec("BEGIN IMMEDIATE");
    const result=query(db,a,max,t.archiveStart??0,restricted,controlRecord);
    if(["search","rebuild","handoff"].includes(a.action))result.coverage=coverage(db,t);
    db.exec("COMMIT");
    return result;
  } finally {db.close();}
}

const numbers="zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(" ");
const filler=new Set("the and for from that this with what when where which who how why was were did does have had about you our can would could".split(" "));

function variants(word){
  const number=numbers.indexOf(word);
  if(number>=0)return [word,String(number)];
  if(/^\d+$/.test(word) && numbers[word])return [word,numbers[word]];
  if(/^[a-z]{4,}$/.test(word))return [word,word.endsWith("s")?word.slice(0,-1):word+"s"];
  return [word];
}

// Only explicit searches pay for posting lists and phrase scoring. Cap each
// spelling independently so common terms cannot crowd out a rare one.
function rankedSearch(q,offset,lookup,read){
  const words=terms(q,true);
  const topics=words.filter(word=>!filler.has(word));
  const weights=new Map(),scores=new Map();
  for(const word of (topics.length?topics:words).slice(0,16)){
    if(weights.has(word))continue;
    const hits=new Set(),forms=[];
    const add=form=>{
      for(const {n} of lookup(form))hits.add(n);
      forms.push(form);
    };
    for(const form of variants(word))add(form);
    // A missing word may contain an adjacent typo. Probe exact index keys
    // only, never enumerate the archive vocabulary or scan message bodies.
    if(!hits.size && /^[a-z]{5,12}$/.test(word)){
      for(let i=0;i<word.length-1 && !hits.size;i++)
        add(word.slice(0,i)+word[i+1]+word[i]+word.slice(i+2));
    }
    if(!hits.size)continue;
    const weight=1+Math.log2(2049/(1+Math.min(2048,hits.size)));
    for(const form of forms)weights.set(form,{position:words.indexOf(word),weight});
    for(const n of hits)scores.set(n,(scores.get(n)??0)+weight);
  }
  const order=(a,b)=>b.score-a.score || a.n-b.n;
  const candidates=Array.from(scores,([n,score])=>({n,score})).sort(order).slice(0,96);
  if(offset>=candidates.length)return [];
  for(const candidate of candidates){
    const text=read(candidate.n).text;
    let best=0,previous,run=0,longest=0;
    for(const token of text.matchAll(tokens)){
      const hit=weights.get(token[0].toLowerCase());
      run=hit && previous && hit.position===previous.position+1?run+1:0;
      previous=hit;
      if(!hit)continue;
      longest=Math.max(longest,run);
      const value=hit.weight+12*run;
      if(value>best){
        best=value;
        candidate.index=token.index;
        candidate.length=token[0].length;
      }
    }
    candidate.score+=4*Math.min(3,longest);
  }
  return candidates.filter(c=>c.index!==undefined).sort(order).slice(offset,offset+16).map(c=>{
    const row=read(c.n);
    const chars=Array.from(row.text);
    const end=Array.from(row.text.slice(0,c.index+c.length)).length;
    const start=Math.max(0,end-128);
    return {...row,start,matchEnd:end-start,size:chars.length,text:chars.slice(start,start+360).join("")};
  });
}

function query(db,a,max,archiveStart,restricted,controlRecord){
  const {action,n,offset=0,q=""}=a;
  if(!Number.isSafeInteger(offset)||offset<0||typeof q!=="string"||q.length>512)throw Error();
  const join=" FROM messages m LEFT JOIN overrides o ON m.n=o.n AND m.hash=o.hash ";
  const cols="m.n,m.role,m.kind,o.pin,o.hidden,o.correction,(SELECT at FROM sources WHERE n=m.n) at";
  const allowed="m.role!='log' AND coalesce(o.hidden,0)=0";
  const visible="m.n<? AND "+allowed;
  const body="coalesce(o.correction,m.body)";
  // Event numbers are sparse. Tool, note, hidden and private events can
  // separate consecutive requests by thousands of positions.
  const adjacent=(direction,user=false)=>db.prepare(`SELECT m.n ${join} WHERE ${visible}
    AND m.n${direction} ? ${user?"AND m.role='user'":""}
    ORDER BY m.n ${direction==="<"?"DESC":"ASC"} LIMIT 1`);
  const prev=adjacent("<"),next=adjacent(">");
  const prevUser=adjacent("<",true),nextUser=adjacent(">",true);
  const neighbors=row=>({...row,previous:prev.get(max,row.n)?.n,next:next.get(max,row.n)?.n,
    previousUser:prevUser.get(max,row.n)?.n,nextUser:nextUser.get(max,row.n)?.n});
  if(a.filter!==undefined && (!Object.hasOwn(evidencePatterns,a.filter) || typeof a.filter!=="string"))throw Error();
  if(a.role!==undefined && !["user","assistant"].includes(a.role))throw Error();
  const speaker=a.role?" AND m.role=?":"";
  const roles=a.role?[a.role]:[];
  if(action==="ranked"){
    // Drive the join from the (word,n) primary key even with a role filter.
    const postings=db.prepare(`SELECT t.n FROM terms t CROSS JOIN messages m ON m.n=t.n
      LEFT JOIN overrides o ON m.n=o.n AND m.hash=o.hash
      WHERE t.word=? AND t.n<? AND ${allowed} ${speaker}
      ${a.filter?"AND EXISTS(SELECT 1 FROM evidence WHERE filter=? AND n=t.n)":""}
      ORDER BY t.n DESC LIMIT 2048`);
    const message=db.prepare(`SELECT ${cols},${body} text ${join} WHERE ${visible} AND m.n=?`);
    return rankedSearch(q,offset,word=>postings.all(word,max,...roles,...(a.filter?[a.filter]:[])),
      id=>message.get(max,id)).map(neighbors);
  }
  if(a.filter && ["search","rebuild","exact","range"].includes(action)){
    const ui=action==="search" || action==="rebuild",range=action==="range";
    const start=a.start??0;
    if(range && (!Number.isSafeInteger(n)||n<0||!Number.isSafeInteger(a.end)||a.end<n||a.end-n>=32||
       !Number.isSafeInteger(start)||start<0))throw Error();
    // Filter and page in SQLite, before excerpt clipping. An empty literal
    // is allowed only for browsing a named evidence category.
    const literal=ui?"instr(lower(content),lower(?))":"instr(content,?)";
    const position=range?"?":q?(ui?"max(0,hit-61)":"hit-1"):"max(0,pos-60)";
    const rows=db.prepare(`WITH eligible AS (
      SELECT e.n,s.at,e.pos,coalesce(m.role,'host') role,o.pin,o.correction,
        coalesce(o.correction,m.body,s.summary) content,
        CASE WHEN s.summary IS NOT NULL THEN 'Host record'
          WHEN o.correction IS NOT NULL THEN 'Correction' ELSE m.kind END kind
      FROM evidence e JOIN sources s ON s.n=e.n LEFT JOIN messages m ON m.n=e.n
      LEFT JOIN overrides o ON o.n=m.n AND o.hash=m.hash
      WHERE e.filter=? AND e.n<? AND coalesce(o.hidden,0)=0 ${speaker}
      ${range?"AND e.n BETWEEN ? AND ?":""}
    ), hits AS (SELECT *,${literal} hit FROM eligible),
    windows AS (SELECT *,${position} start FROM hits WHERE hit>0)
    SELECT n,at,role,kind,pin,correction,start,length(content) size,
      substr(content,start+1,?) text FROM windows WHERE length(content)>start
    ORDER BY n ${ui?"DESC":"ASC"} LIMIT ? OFFSET ?`).all(a.filter,max,...roles,...(range?[n,a.end]:[]),q,
      ...(range?[start]:[]),ui?Math.max(220,q.length+60):4000,ui?31:16,offset);
    return ui?{rows:rows.slice(0,30),more:rows.length>30}:rows.map(neighbors);
  }
  if(action==="retry"){
    const goal=db.prepare("SELECT n FROM facts WHERE goal=1 AND n<? ORDER BY n DESC LIMIT 1").get(max)?.n;
    if(goal==null || (a.event!=null && a.event!==goal))return {};
    const row=db.prepare("SELECT m.n,"+body+" text "+join+" WHERE "+visible+" AND m.n=?").get(max,goal);
    return row && !row.text.includes("[omitted]") && !followUp.test(row.text.trim()) ? row : {};
  }
  if(action==="rank" || action==="handoff"){
    const words=terms(q).slice(0,24);
    const hits=words.length ? "SELECT n,min(word) matched,count(*) hits FROM terms WHERE word IN ("+words.map(()=>"?").join(",")+") GROUP BY n" : "SELECT NULL n,NULL matched,0 hits";
    const ranked=action==="handoff"?[]:db.prepare(`WITH matches AS (${hits})
      SELECT ${cols}, substr(${body},max(1,instr(lower(${body}),coalesce(matched,''))-260),1400) text,coalesce(hits,0) hits
      ${join} LEFT JOIN matches h ON h.n=m.n WHERE ${visible}
      AND (o.pin OR o.correction IS NOT NULL OR hits>0 OR m.kind!='Message')
      ORDER BY coalesce(o.pin,0) DESC,(o.correction IS NOT NULL) DESC,
      coalesce(hits,0)*3+(m.kind='Correction')*2+(m.kind='Decision')+(m.role='user') DESC,m.n DESC LIMIT 12`).all(...words,max);
    // Never fall back to a compacted history containing superseded text,
    // even if a hidden source no longer passes the current safety filter.
    const lastEdit=db.prepare("SELECT max(n) n FROM overrides WHERE n>=? AND n<? AND (hidden OR correction IS NOT NULL)").get(archiveStart,max).n??-1;
    const controlled=lastEdit>=0 || db.prepare("SELECT boundary FROM cursor").get()?.boundary>archiveStart;
    // Reconstitute the handoff from durable event facts and effective bodies
    // on every read. No cached prose can survive an exclusion or correction.
    const goal=db.prepare("SELECT n FROM facts WHERE goal=1 AND n<? ORDER BY n DESC LIMIT 1").get(max)?.n;
    const select=`SELECT ${cols},substr(${body},1,6000) text,length(${body}) size ${join} WHERE ${visible}`;
    const history=action==="handoff"?[]:db.prepare(select+" ORDER BY m.n DESC LIMIT 32").all(max).reverse();
    const recent=controlled?history.slice(-12).map(({role,text})=>({role,content:text})):[];
    const handoff=[];
    const push=(row,kind,pattern)=>{
      if(!row)return;
      const pos=pattern?row.text.search(pattern):0;
      if(pos<0)return;
      const start=Math.max(0,Array.from(row.text.slice(0,pos)).length-90);
      const text=Array.from(row.text).slice(start,start+420).join("");
      handoff.push({...neighbors(row),kind,text,partial:start>0 || Array.from(text).length<row.size});
    };
    const task=goal==null?null:db.prepare(select+" AND m.n=?").get(max,goal);
    if(task){
      push(task,"Goal");
      // Do not resurrect an earlier progress report if the latest response
      // was removed. The end of a long report often contains the remaining work.
      // A screened-out message has a fact but no searchable body. Treat it
      // as a boundary too, so an older report cannot stand in for it.
      const latest=db.prepare(`SELECT f.n FROM facts f LEFT JOIN messages m ON m.n=f.n
        WHERE f.n>? AND f.n<? AND f.outcome IS NULL AND (m.role='assistant' OR m.n IS NULL)
        ORDER BY f.n DESC LIMIT 1`).get(goal,max);
      const last=latest && db.prepare(`SELECT ${cols},substr(${body},-6000) text,length(${body}) size
        ${join} WHERE ${visible} AND m.n=?`).get(max,latest.n);
      push(last,"Remaining (reported)",remaining);
      const checks=db.prepare("SELECT n,at,outcome text FROM facts JOIN sources USING(n) WHERE outcome IS NOT NULL AND n>? AND n<? ORDER BY n DESC LIMIT 3").all(goal,max);
      for(const check of checks)push({...check,role:"host"},"Check outcome");
      push(last,"Verification (reported)",reported);
      if(!last)push(task,"Remaining (requested)",remaining);
    }
    // Use the posting's code-point position, even when the decision is
    // outside the first 6,000 characters used for ordinary history replay.
    const directives=db.prepare(`SELECT ${cols},substr(${body},max(1,e.pos-89),420) text,length(${body}) size
      ${join} JOIN evidence e ON e.n=m.n WHERE ${visible} AND m.role='user' AND e.filter=?
      AND (e.filter='corrections' OR (m.kind='Decision' AND o.correction IS NULL))
      ORDER BY m.n DESC LIMIT 2`);
    for(const [kind,filter] of [["Correction","corrections"],["Decision","decisions"]]){
      const rows=directives.all(max,filter);
      for(const row of rows)push(row,kind);
    }
    if(action==="handoff")return {rows:handoff.map(({correction,...row})=>({...row,corrected:!!correction}))};
    const optOut=!!db.prepare("SELECT 1 FROM facts WHERE restricted=1 AND n<? LIMIT 1").get(max)
      || db.prepare("SELECT o.correction "+join+" WHERE "+visible+" AND m.role='user' AND o.correction IS NOT NULL").all(max)
        .some(r=>restricted(r.correction));
    return {ranked:ranked.map(neighbors),controlled,recent,history:history.map(neighbors),handoff,optOut,lastEdit};
  }
  if(action==="range" || action==="exact"){
    if(action==="range" && (!Number.isSafeInteger(n)||n<0||!Number.isSafeInteger(a.end)||a.end<n||a.end-n>=32))throw Error();
    if(action==="exact" && !q.trim())throw Error();
    const filter=action==="range"?"m.n BETWEEN ? AND ? AND length("+body+")>?":"instr("+body+",?)>0";
    const start=a.start??0;
    const args=action==="range"?[n,a.end,start]:[q];
    if(!Number.isSafeInteger(start)||start<0)throw Error();
    const pos=action==="exact"?"instr("+body+",?)":"?";
    const position=action==="exact"?q:start+1;
    const rows=db.prepare(`SELECT ${cols},${pos}-1 start,substr(${body},${pos},4000) text,length(${body}) size
      ${join} WHERE ${visible} AND ${filter} ${speaker} ORDER BY m.n LIMIT 16 OFFSET ?`).all(position,position,max,...args,...roles,offset);
    return rows.map(neighbors);
  }
  if(["pin","exclude","correct","inspect","original"].includes(action)){
    if(!Number.isSafeInteger(n)||n<0||n>=max)throw Error();
    const row=db.prepare(`SELECT ${cols},m.hash,m.body text ${join} WHERE m.n=?`).get(n);
    if(!row && action==="inspect"){
      const record=db.prepare("SELECT n,at,summary text FROM sources WHERE n=? AND summary IS NOT NULL").get(n);
      if(record){
        const pos=q?record.text.toLowerCase().indexOf(q.toLowerCase()):-1;
        return {rows:[{...record,role:"host",kind:"Host record",query:q,match:pos<0?undefined:pos}]};
      }
    }
    if(!row)throw Error();
    if(action==="inspect" || action==="original"){
      if(action==="original")return {rows:[row]};
      const nearby=db.prepare("SELECT m.n,m.role,substr("+body+",1,360) text "+join+" WHERE "+visible+" AND m.n BETWEEN ? AND ? ORDER BY m.n")
        .all(max,n-2,Math.min(max-1,n+2));
      // Same ASCII case folding as SQLite lower(). Keep UTF-16 offsets
      // aligned for highlighting, even after an astral character.
      const lower=s=>s.replace(/[A-Z]/g,c=>c.toLowerCase());
      const pos=q?lower(row.text).indexOf(lower(q)):-1;
      const corrected=!!(q && row.correction && lower(row.correction).includes(lower(q)));
      let start=Math.max(0,pos-140),end=Math.min(row.text.length,start+1800);
      if(start && /[\uDC00-\uDFFF]/.test(row.text[start]))start--;
      if(end<row.text.length && /[\uDC00-\uDFFF]/.test(row.text[end]))end--;
      return {rows:[{...row,text:row.text.slice(start,end),before:start>0,after:end<row.text.length,
        match:pos<0?undefined:pos-start,query:q,corrected,neighbors:nearby.filter(r=>r.n!==n)}]};
    }
    if(row.role==="log" || row.hash!==a.hash)throw Error();
    if(action==="correct"){
      if(!safe(a.value)||controlRecord(a.value)||a.value.length>2000)throw Error();
      row.correction=a.value.trim()||null;
    } else {
      if(typeof a.value!=="boolean")throw Error();
      row[action==="pin"?"pin":"hidden"]=Number(a.value);
    }
    db.prepare("INSERT OR REPLACE INTO overrides VALUES(?,?,?,?,?)").run(n,row.hash,row.pin??0,row.hidden??0,row.correction);
    db.prepare("DELETE FROM terms WHERE n=?").run(n);
    if(!row.hidden)termWriter(db)(n,row.correction??row.text);
    evidenceWriter(db)(n,row.hidden?null:row.correction??row.text,!!row.correction);
    return query(db,{action:"inspect",n,q},max,archiveStart,restricted,controlRecord);
  }
  if(!["search","rebuild"].includes(action))throw Error();
  const rows=db.prepare(`SELECT ${cols},substr(m.body,max(1,instr(lower(m.body),lower(?))-60),max(220,length(?)+60)) text
    ${join} WHERE m.n<? AND (instr(lower(m.body),lower(?)) OR instr(lower(o.correction),lower(?)))
    ORDER BY m.n DESC LIMIT 31 OFFSET ?`).all(q,q,max,q,q,offset);
  return {rows:rows.slice(0,30),more:rows.length>30};
}
if(!isMainThread && require("node:worker_threads").workerData?.codeRecall){
  parentPort.on("message",async ({file,args})=>{
    try {
      const {skipVerification}=await import("../core/agent/code-verify.mjs");
      const {controlRecord}=await import("../core/agent/compaction.mjs");
      parentPort.postMessage(run(file,args,skipVerification,controlRecord));
    }
    catch {parentPort.postMessage(null);}
  });
}
module.exports={queue,safe,hostChecks};
