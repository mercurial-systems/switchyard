// Approval and memory stay tied to a concrete provider/model. Never replay a
// failed tool turn to try another account. Only rank before dispatch.
const pools={claude_acp:'claude',codex_acp_adapter:'codex',kimi_code:'kimi'};
export const poolFor=s=>s.quotaPool || (Object.hasOwn(pools,s.id)?pools[s.id]:s.id);
const modes=['auto','balanced','fast','maximum','manual'];
export function routingPolicy(){
  const history=new Map(),circuits=new Map();
  function choose({evidence,scope,sources,selected,model,mode='manual',access,images=false,tokens=0,region,localOnly=false,budget=Infinity,
    grants=[],task='chat',now=Date.now(),pinned=false}){
    if(!modes.includes(mode))throw Error('Unknown routing mode.');
    const candidates=[],skipped=[];
    const manual=mode==='manual'||pinned;
    for(const s of Object.values(sources)){
      const same=s.id===selected;
      if(!same && (manual || !grants.includes(s.id)))continue;
      const pool=poolFor(s);
      const circuit=circuits.get(pool);
      if(!s.enabled||s.authRejected||s.readiness==="unavailable"||s.readiness==="needs sign-in"||s.revoked||s.entitled===false||s.remaining===0||s.available===false||
        (!manual && (s.catalogueError || circuit?.until>now)) ||
        (access==='read_only'&&s.kind==='agent') || (images && !same && !s.supportsImages) ||
        (region && !s.regions?.includes(region)) || (localOnly && !s.local) ||
        (s.contextWindow!=null && s.contextWindow<tokens) || s.tools===false ||
        (Number.isFinite(budget) && !(s.maxCost<=budget))){
        skipped.push(s.id);continue;
      }
      // A paid key is authorized for precisely the model selected. Native
      // subscription routing requires explicit mode selection in the composer.
      const offered=s.kind==='builtin' ? s.codeCatalogue?.map(m=>m.value).filter(v=>v && !(s.id==='claude'&&v==='default')) : s.models;
      const choices=manual||s.kind!=='builtin'||!offered?.length ? [same?model:offered?.[0]??''] : offered;
      for(const id of choices){
        const key=JSON.stringify([s.id,id,task,scope]);
        const h=history.get(key);
        const tier=/mini|flash|haiku|lite|nano/i.test(id)?0:/opus|pro\b|ultra|max\b/i.test(id)?2:1;
        const weight=mode==='fast'?0:mode==='maximum'?2:mode==='balanced'?1:task==='build'?2:task==='question'?0:1;
        const sample=evidence?.(s.id,id);
        const learned=sample?.runs>=3;
        const speed=mode==="fast"&&sample?.starts?sample.firstMs/sample.starts:sample?.ms/sample?.runs;
        const penalty=learned?8*(.7-(sample.wins+1)/(sample.runs+2))+
          Math.min(3,speed/(mode==='fast'?10000:60000))+
          (mode!=='maximum'&&sample.priced?Math.min(3,sample.cost/sample.priced):0):0;
        const score=penalty+(learned?1:4)*Math.abs(tier-weight)+(h?.latency??2500)/(mode==='fast'?1000:5000)+
          (1-(h?.success??0.9))*10+(h?.cost??0)*(mode==='maximum'?0:2)+(s.pressure??0)*5-
          (same?1:0)-(same&&id===model?.trim()?0.4:0);
        candidates.push({providerId:s.id,model:id,score,key,pool,learned});
      }
    }
    const eligible=candidates.some(r=>r.providerId===selected)?candidates.filter(r=>r.providerId===selected):candidates;
    const best=eligible.sort((a,b)=>a.score-b.score)[0];
    if(!best)throw Error('No authorized route is available. Check provider access and allowance in Models.');
    const reason=best.learned&&!manual?'Project results, duration and availability':manual?'Selected model':mode==='fast'?'Prioritizing response time':mode==='maximum'?'Prioritizing capability':
      mode==='balanced'?'Balancing latency and capability':task==='build'?'Multi-step implementation':task==='question'?'Quick question':'General coding';
    return {...best,reason,skipped,mode};
  }
  function record(route,{ok,latency,cost,limited=false,retryAfter=60000,now=Date.now()}){
    const old=history.get(route.key);
    const blend=(a,b)=>a==null?b:b==null?a:a*.75+b*.25;
    history.set(route.key,{success:blend(old?.success,Number(ok)),latency:blend(old?.latency,latency),cost:blend(old?.cost,cost)});
    if(history.size>512)history.delete(history.keys().next().value);
    if(limited)circuits.set(route.pool,{until:now+Math.max(1000,retryAfter)});
    else if(ok && circuits.get(route.pool)?.until<=now)circuits.delete(route.pool);
  }
  return {choose,record};
}
export const router=routingPolicy();

// A provider may be exposed through both an adapter and its first-party CLI.
// One dispatch gate across projects, side chats, workers and company tasks.
import {createPool} from './swarm-pool.mjs';
const limits=new Map();
export async function dispatch(pool,signal,job){
  if(!pool||!signal)return job();
  if(!limits.has(pool))limits.set(pool,createPool(()=>8));
  const release=await limits.get(pool)(signal);
  try {signal.throwIfAborted();return await job();}
  finally{release();}
}
