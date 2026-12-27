// Compare cold catalog reads with synthetic sessions only. Run after building
// rust/session-index in release mode on the test host.
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const assert=require("node:assert/strict");
const index=require("../electron/session-index.cjs");
const {randomUUID}=require("node:crypto");
const {performance}=require("node:perf_hooks");
async function measure(load){
  let tick=performance.now(),gap=0;
  const timer=setInterval(()=>{const now=performance.now();gap=Math.max(gap,now-tick);tick=now},5);
  const start=tick;
  const rows=await load();
  const elapsed=performance.now()-start;
  gap=Math.max(gap,performance.now()-tick);
  clearInterval(timer);
  return {rows,ms:Math.round(elapsed),maxGap:Math.round(gap)};
}
async function benchmark(){
  assert(fs.existsSync(index.binary));
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"switchyard-perf-"));
  try{
    const files=Array.from({length:128},()=>randomUUID()+".json");
    const events=Array.from({length:250},()=>({type:"assistant",text:"Work completed. ".repeat(120)}));
    for(const name of files)fs.writeFileSync(path.join(dir,name),JSON.stringify({id:name.slice(0,-5),title:"Preview",state:"idle",history:[],events}));
    const js=await measure(()=>new Map(files.map(name=>{
      const {events,history,...header}=JSON.parse(fs.readFileSync(path.join(dir,name),"utf8"));
      return [header.id,header];
    })));
    const rust=await measure(()=>index.scan(dir,files));
    assert.deepEqual(rust.rows,js.rows);
    console.log(JSON.stringify({sessions:files.length,jsMs:js.ms,rustMs:rust.ms,jsMainGapMs:js.maxGap,rustMainGapMs:rust.maxGap}));
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
}
benchmark().catch(e=>{console.error(e.message);process.exitCode=1});
