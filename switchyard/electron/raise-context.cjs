// Every reader is bound to a single Switchyard context. No global "current"
// startup, model-chosen file paths, or copies of the company's records.
const fs = require("node:fs/promises");
const path = require("node:path");
const {execFile} = require("node:child_process");
const {promisify} = require("node:util");
const git = promisify(execFile);
const privateName = /(?:^|[/_.-])(?:private|secrets?|credentials?|auth|tokens?|passwords?|keys?|wallets?|investors?|contacts?|outreach|prospects?|customers?|leads?|accounts?|personnel|payroll|vault|node_modules|vendor|fixtures?|generated|dist|build|target|\.env)(?:$|[/_.-])/i;
const sensitive = /(?:-----BEGIN|password|passphrase|private.key|seed phrase|mnemonic|api.key|access.token|bearer |client.secret|ssh-|security incident|vulnerabilit|treasury address|\b(?:sk|ghp|github_pat)[_-]|\b[\w.+-]+@[\w.-]+\.\w+|\b\d+\.\d+\.\d+\.\d+\b|\b[A-Za-z0-9_+-]{32,}\b|\/Users\/|\/home\/|investor (?:list|contact)|\b(?:apiKey|secret|token)\s*[:=])/i;
function clean(value,max=380) {
  const text=String(value??"").replace(/\s+/g," ").trim();
  if (sensitive.test(text)) return "";
  return text.replace(/[<>`*]/g,"").slice(0,max);
}
async function read(root,rel,max=300000){
  const file=path.join(root,rel);
  try {
    if(await fs.realpath(file)!==file)return "";
    const stat=await fs.stat(file);
    if(!stat.isFile()||stat.size>max)return "";
    return await fs.readFile(file,"utf8");
  } catch{return ""}
}
function guide(text){
  const lines=text.split(/\r?\n/);
  let section="", overview="", products=[], fees=[], intro=false;
  for(let i=0;i<lines.length;i++){
    const line=lines[i].trim();
    if(line.startsWith("#")){
      section=line;
      intro=/^##?\s+(?:\d+\.?\s*)?(?:what |about|overview|company overview|description|mission|who we are)/i.test(line);
      continue;
    }
    if(!line||/^[-|: ]+$/.test(line))continue;
    if(intro&&!overview&&!line.startsWith("|")){
      let para=line;
      while(lines[i+1]?.trim()&&!/^[-#|]/.test(lines[i+1].trim())&&para.length<280)para+=" "+lines[++i].trim();
      overview=clean(para,280);
      intro=false;
    }
    if(/products?|services?|offerings|portfolio/i.test(section)){
      if(line.startsWith("|")){
        const [name,description]=line.slice(1).split("|");
        if(description&&!/^\s*(product|product \/ service|service|name)\s*$/i.test(name)&&clean(name)&&!/(?:retired|discontinued|sunset)\b/i.test(line))products.push(clean(name,65)+" — "+clean(description,120));
      }else if(/^[-*] /.test(line)&&clean(line))products.push(clean(line.slice(2),180));
    }
    if((/\b(fees?|pricing|commission|revenue model|monetization|business model)\b/i.test(line+" "+section))&&!line.startsWith("|")&&!/sync|digest|source shorthand/i.test(line)){
      const fact=clean(line,350);
      if(fact)fees.push(fact.replace(/\s+In$/,"")+" (COMPANY.md:"+ (i+1)+")");
    }
  }
  const lead=text.match(/^# [^\n]+\r?\n\s*\n([^#|_\n][^\n]*(?:\n[^#|\n][^\n]*)*)/);
  const thesis=text.match(/^## (?:\d+\.\s*)?(?:the )?(?:thesis|positioning|business model|value proposition)\s*\n([\s\S]*?)(?=^#|$(?![\s\S]))/im)?.[1];
  const positioning=thesis?.split(/\n\s*\n/).slice(0,2).map(p=>clean(p,420)).filter(Boolean).join(" ");
  return {overview:overview||clean(lead?.[1],280),positioning,products:products.slice(0,60),fees:fees.slice(0,6)};
}
const words=q=>Array.from(new Set(q.toLowerCase().match(/[\p{L}\p{N}_-]{3,}/gu)||[])).filter(w=>!['the','and','are','what','does','about','for','you','now','how','our','can','this','have','who','with','that','your','company','from','make','build','give','why','know'].includes(w)).slice(0,14);

function rank(rows,query,limit){
  const keys=words(query);
  if(!keys.length)return [];
  return rows.map(row=>{
    const text=row.text.toLowerCase();
    return {row,score:keys.reduce((n,k)=>n+Number(text.includes(k)),0)};
  }).filter(x=>x.score).sort((a,b)=>b.score-a.score).slice(0,limit).map(x=>x.row);
}
function contextFor(ctx,store,roots){
  async function snapshot(){
    const root=await fs.realpath(ctx.home);
    const roster=store.loadRoster(root);
    const profile=roster.profile||{};
    const book=await read(root,"company/COMPANY.md");
    const info=guide(book);
    let snap;
    try {snap=store.load(ctx.loc)} catch {snap=null}
    const rows=[];
    function add(source,value){const text=clean(value,480);if(text)rows.push({source,text})}
    for(const l of snap?.lessons??[])if(l.scope==="company"&&l.status==="active"&&!l.needsRewrite)add(l.id,l.text);
    for(const g of snap?.goals??[])if(g.status==="active")add(g.id,g.title);
    for(const d of snap?.decisions??[])if(d.status==="decided")add(d.id,[d.title,d.choice,d.decidedAt].join(" · "));
    const repos=new Set();
    for(const t of snap?.tasks??[]){
      if(t.status==="cancelled")continue;
      add(t.id,[t.title,t.status,t.updatedAt].join(" · "));
      for(const repo of t.repos??[])if(/^[\w][\w.-]{0,90}$/.test(repo)&&!privateName.test(repo))repos.add(repo);
    }
    for(const d of roster.departments??[])add("org/roster.json",d.name+" — "+(d.mission??""));
    try {
      const atlas=JSON.parse(await read(root,"atlas/topology.json",1500000));
      for(const c of atlas.chips??[])add("atlas/topology.json",[c.title,c.sub].filter(Boolean).join(" — "));
    } catch { /* An atlas is optional. */ }
    const records=rows.length;
    function index(file,content){
      content.split(/\r?\n/).forEach((line,i)=>{if(line.trim().length>10)add(file+":"+(i+1),line)});
    }
    index("company/COMPANY.md",book);
    const summary={
      name:clean(roster.company,120),overview:clean(profile.what,280)||info.overview,
      sector:clean(profile.industry,120),stage:clean(profile.stage,60),
      customers:clean(profile.customers),goal:clean(profile.goal),
      positioning:info.positioning,products:info.products,fees:info.fees,
      departments:(roster.departments??[]).map(d=>clean(d.name,64)).filter(Boolean),
      repositories:[...repos],records,recordAvailable:!!snap,guideAvailable:!!book
    };
    return {root,summary,rows,index};
  }
  return {
    async brief(question=""){
      const {summary,rows}=await snapshot();
      const topic=question.toLowerCase().replaceAll(summary.name.toLowerCase()," ");
      return {...summary,evidence:rank(rows,topic,6)};
    },
    async search(query){
      const {root,rows,index}=await snapshot();
      const files=["company/GLOSSARY.md"];
      for(const dir of ["company/knowledge","inventory"]){
        const names=await fs.readdir(path.join(root,dir)).catch(()=>[]);
        for(const name of names.sort().slice(0,90))if(/^[\w.-]+\.md$/i.test(name)&&!privateName.test(name))files.push(dir+"/"+name);
      }
      for(const file of files)index(file,await read(root,file));
      return rank(rows,query,15);
    },
    async source(repo,query){
      const {summary}=await snapshot();
      if(!summary.repositories.includes(repo))throw Error("Choose a repository linked to a task in this startup.");
      if(!query.trim()||/[\r\n\0]/.test(query))throw Error("Enter a single source search term.");
      for(const base of [roots.WORK_ROOT,roots.CODE_ROOT]){
        const dir=path.join(base,repo);
        if(await fs.realpath(dir).catch(()=>null)!==dir)continue;
        const options={cwd:dir,timeout:4000,maxBuffer:1500000,env:{PATH:process.env.PATH,GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:"/dev/null",GIT_TERMINAL_PROMPT:"0"}};
        if(!(await fs.lstat(path.join(dir,".git")).catch(()=>null))?.isDirectory())continue;
        const {stdout}=await git("git",["ls-files","-z","--cached"],options);
        const files=stdout.split("\0").filter(f=>/^[\w./-]+\.(?:ts|tsx|js|jsx|rs|go|py|sol|md|swift|java|kt|c|cpp)$/i.test(f)&&!privateName.test(f)&&!f.split("/").includes(".."));
        const key=query.trim().toLowerCase();
        files.sort((a,b)=>Number(b.toLowerCase().includes(key))-Number(a.toLowerCase().includes(key)));
        const hits=[];
        let checked=0;
        for(;checked<Math.min(files.length,1500)&&hits.length<12;){
          const batch=files.slice(checked,checked+16);
          const results=await Promise.all(batch.map(f=>read(dir,f,220000)));
          checked+=batch.length;
          results.forEach((text,n)=>{
            if(!text.toLowerCase().includes(key))return;
            const lines=text.split(/\r?\n/);
            let count=0;
            for(let i=0;i<lines.length&&count<3&&hits.length<12;i++){
              if(lines[i].toLowerCase().includes(key)&&clean(lines[i])){
                hits.push({source:repo+"/"+batch[n]+":"+(i+1),text:clean(lines[i])});
                count++;
              }
            }
          });
        }
        return {repo,checked,total:files.length,hits,scope:"Local tracked source. Implementation is not proof of deployment."};
      }
      throw Error("No local checkout available for that repository.");
    }
  };
}
module.exports={contextFor};
