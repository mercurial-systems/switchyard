// All company operations go through the same role-bound CLI and event validation as a human invocation.
// The caller cannot choose an identity, change the company path, or invoke the founder MCP server.
import { createServer } from 'node:http';
import { randomBytes,randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { run,runConnections } from '../../cli/switchyard.mjs';
import { isSessionRecall } from './session-recall.mjs';
import { tool } from './tools.mjs';
import { load } from '../store.mjs';
import { isReservedRunId } from '../runtime.mjs';

// Advice has a narrower scope than an ordinary run. Match command words
// before CLI option parsing so flags cannot turn a read into a write.
const adviceCommands = new Set(['help', 'whoami', 'team', 'brief', 'plan', 'prior', 'jobs', 'kb']);
const adviceAllowed = ([cmd, sub]) => adviceCommands.has(cmd) ||
  (['task', 'goal'].includes(cmd) && ['show', 'list'].includes(sub)) ||
  (cmd === 'handoff' && sub === 'read');

export function companyTool(loc,agentId,signal,{adviceOnly = false} = {}) {
  if(!agentId || isReservedRunId(load(loc),agentId)) throw new Error('An agent identity is required');
  const env={SWITCHYARD_AGENT_ID:agentId,SWITCHYARD_HOME:loc.home,SWITCHYARD_STATE_DIR:loc.stateDir};
  const schema=tool('switchyard',adviceOnly
    ? 'Read-only company advice. Pass command words as args. Available commands: whoami, team, brief, plan, prior, jobs, kb, task list/show, goal list/show, handoff read.'
    : 'Run a company CLI command as the assigned agent. Pass words after switchyard as args. Use help to see available commands.',
    {args:{type:'array',items:{type:'string'}}});
  return {tool:schema,async call({args}) {
    signal?.throwIfAborted();
    if(!Array.isArray(args)||args.length>100||!args.every(a=>typeof a==='string' && a.length<=48000)
      || args.some(a=>/^--as(?:=|$)/.test(a)) || ['mcp','export'].includes(args[0])) throw new Error('Invalid agent arguments');
    if (adviceOnly && !adviceAllowed(args)) throw new Error('Team advice is read-only. Use a listed company command.');
    const snap=load(loc);
    if(snap.settings.autonomyPaused || !snap.byId.agents.has(agentId) || isReservedRunId(snap,agentId)) throw new Error('This session is no longer authorized');
    const result=['connections','use','browser'].includes(args[0]) ? await runConnections(args,env) : run(args,env);
    return String(result.text ?? JSON.stringify(result.json)).slice(0,48000);
  }};
}

// Stateless Streamable HTTP MCP, with a private per-run endpoint. No remote listener or shared token.
export async function serveCompany(company,{signal,ask,onTool}) {
  const token=randomBytes(32).toString('hex'), route='/'+randomUUID()+'/mcp';
  const tools=company.workspace ? [...company.workspace.tools.map(t=>t.function),...(company.tool?[company.tool.function]:[])] :
    !company.tool ? [] : [company.tool.function,{name:'ask_founder',description:'Ask the founder a question and wait for a reply.',
    parameters:{type:'object',properties:{question:{type:'string'}},required:['question'],additionalProperties:false}}];
  // Snapshot the same dispatcher for discovery and calls throughout this turn.
  const {memory}=company;
  const memoryNames=new Set(memory?.tools.map(t=>t.function.name));
  const reads=isSessionRecall(memory) ? ['search_session','session_range'].filter(name=>
    memoryNames.has(name) && !tools.some(t=>t.name===name)) : [];
  if(memory)tools.push(...memory.tools.map(t=>t.function));
  const listed=tools.map(({name,parameters,description})=>({
    name,description,inputSchema:parameters,
    ...(reads.includes(name)?{annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}}:{})
  }));
  const seen=new Set();
  const server=createServer(async(req,res)=>{
    const end=(code,data)=>{res.writeHead(code,{'content-type':'application/json','cache-control':'no-store'});res.end(data?JSON.stringify(data):undefined);};
    if(req.url!==route||req.headers.origin||req.headers.authorization!=='Bearer '+token) return end(403);
    if(req.method!=='POST') return end(405);
    let id=null;
    try {
      let raw='';req.setEncoding('utf8');
      for await(const b of req) {raw+=b;if(raw.length>256000) return end(413);}
      const msg=JSON.parse(raw);
      id=msg.id;
      if(msg.jsonrpc!=='2.0') return end(400);
      if(id==null) return end(202);
      const reply=result=>end(200,{jsonrpc:'2.0',id,result});
      if(msg.method==='initialize') return reply({protocolVersion:msg.params?.protocolVersion??'2025-03-26',capabilities:{tools:{}},serverInfo:{name:'switchyard',version:'1.0.0'}});
      if(msg.method==='ping') return reply({});
      if(msg.method==='tools/list') return reply({tools:listed});
      if(msg.method!=='tools/call') return end(200,{jsonrpc:'2.0',id,error:{code:-32601,message:'Unknown method'}});
      const {name,arguments:args}=msg.params;
      if(!listed.some(t=>t.name===name)) throw new Error('Unknown tool');
      if(seen.has(id) || seen.size>=1000) throw new Error('Repeated request or session limit reached');
      seen.add(id);
      const data={name,id:String(id)};
      if(name==='switchyard' && company.activity && args) data.title=company.activity(args);
      onTool?.({...data,status:'running'});
      try {
        signal.throwIfAborted();
        const text=memoryNames.has(name)?await memory.call(name,args):
          name==='switchyard'?await company.call(args):company.workspace?await company.workspace.call(name,args):await ask({title:args.question});
        onTool?.({...data,status:'completed'});
        return reply({content:[{type:'text',text}]});
      } catch(e) {
        onTool?.({...data,status:'failed'});
        return reply({isError:true,content:[{type:'text',text:String(e.message).slice(0,1200)}]});
      }
    } catch { end(400,{jsonrpc:'2.0',id,error:{code:-32600,message:'Invalid tool request'}}); }
  });
  signal.throwIfAborted();
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port+route;
  const close=()=>{signal.removeEventListener('abort',close);server.close();server.closeAllConnections();};
  signal.addEventListener('abort',close,{once:true});
  if(signal.aborted){close();signal.throwIfAborted();}
  return {url,token,close,reads:Object.freeze(reads)};
}
