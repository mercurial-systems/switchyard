// Local, bounded aggregates. Never persist prompts, credentials or generated code here.
const fs=require("node:fs"),path=require("node:path");
const {createHash}=require("node:crypto");
const amount=n=>Number.isFinite(n)&&n>=0?n:0;
function insights(dir,id){
  const file=path.join(dir,"insights-"+createHash("sha256").update(id).digest("hex")+".json");
  function read(){
    try {return JSON.parse(fs.readFileSync(file,"utf8"));}
    catch(e){if(e.code==="ENOENT")return {rows:[],policy:{},areas:[]};throw Error("Project usage settings are unreadable. Check the project data before running.");}
  }
  function save(data){
    fs.writeFileSync(file+".new",JSON.stringify(data),{mode:0o600});
    fs.renameSync(file+".new",file);
  }
  function configure({blockKeys,tokenLimit,shareMap,cents=0}){
    if(!Number.isSafeInteger(cents)||cents<0||cents>100000000||typeof blockKeys!=="boolean"||typeof shareMap!=="boolean"||!Number.isSafeInteger(tokenLimit)||tokenLimit<0||tokenLimit>100000000)throw Error("Invalid project limits.");
    const data=read();data.policy={blockKeys,tokenLimit,shareMap,cents};save(data);return data;
  }
  function record(samples,files=[]){
    const data=read();
    for(const {provider,model,area,ok,ms,firstAction,tokens,cost,estimated} of samples){
      const at=data.rows.findIndex(r=>r.provider===provider&&r.model===model&&r.area===area);
      const r=at>=0?data.rows.splice(at,1)[0]:{provider,model,area,runs:0,wins:0,ms:0,tokens:0,cost:0,priced:0,estimated:0};
      r.runs++;if(ok)r.wins++;
      if(Number.isFinite(firstAction)){r.firstMs=(r.firstMs||0)+amount(firstAction);r.starts=(r.starts||0)+1;}
      r.ms+=amount(ms);r.tokens+=amount(tokens);
      if(estimated)r.estimated++;
      if(Number.isFinite(cost)&&cost>=0){r.cost+=cost;r.priced++;}
      data.rows.unshift(r);
    }
    data.rows.length=Math.min(256,data.rows.length);
    const areas=new Set(files.filter(f=>typeof f==="string"&&/^[\w-]+\//.test(f)).map(f=>f.split("/")[0]).filter(s=>s.length<=48));
    data.areas=[...new Set([...areas,...data.areas])].slice(0,16);
    save(data);
  }
  function guard(sources){
    if(read().policy.blockKeys && sources.some(s=>s.kind==="key"&&!(s.id==="local"&&s.keyless)))throw Error("This project blocks API routes. Check Usage in Summary.");
  }
  function bind(source){
    guard([source]);
    return source;
  }
  return {read,record,configure,guard,bind,clear:()=>fs.rmSync(file,{force:true})};
}
// Top-level source landmarks only. Never traverse links, read config values
// or expose a dependency URL. This view stays on the device.
async function structure(root){
  const files=await fs.promises.readdir(root,{withFileTypes:true});
  const names=new Set(files.filter(f=>f.isFile()).map(f=>f.name));
  const folders=files.filter(f=>f.isDirectory()&&/^(src|app|core|lib|packages|apps|server|client|web|api|tests?|docs|components|scripts|public|electron|shared|backend|frontend|services|mobile|ios|android|routes|pages)$/.test(f.name)).map(f=>f.name);
  const stacks=Object.entries({"package.json":"Node","tsconfig.json":"TypeScript","Cargo.toml":"Rust","go.mod":"Go","pyproject.toml":"Python","requirements.txt":"Python","vite.config.ts":"Vite","next.config.js":"Next.js","Package.swift":"Swift","Gemfile":"Ruby","pom.xml":"Java","composer.json":"PHP","index.html":"HTML"}).filter(([k])=>names.has(k)).map(([,v])=>v);
  return {folders:folders.sort(),stacks:[...new Set(stacks)]};
}
module.exports={insights,structure};
