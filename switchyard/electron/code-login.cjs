// OAuth belongs to the installed CLI. Its browser, loopback callback and
// credential store stay outside the renderer and the project workspace.
const { spawn } = require("node:child_process");
const { isAbsolute } = require("node:path");
const { homedir } = require("node:os");

const commands = {
  claude: { name:"Claude Code", login:["auth","login","--claudeai"], status:["auth","status","--json"] },
  codex: { name:"Codex", login:["login"], status:["login","status"] },
};

function expired(thread) {
  const last=thread.events.at(-1);
  const id=thread.providerId;
  return thread.state==="error" && Object.hasOwn(commands,id) && last?.type==="error"
    && last.text==="Sign in to "+commands[id].name+" and retry";
}

async function authenticate(engine,id,signal,mode="connect") {
  const source=engine.sources[id];
  if (!Object.hasOwn(commands,id) || source?.id!==id || source.kind!=="builtin" ||
      !source.enabled || !isAbsolute(source.command)) throw Error("Provider unavailable");
  const {vendorEnvironment}=await import("../core/agent/vendor.mjs");
  const env=vendorEnvironment(id,{PATH:engine.PATH},[]);
  const run=verify=>new Promise((resolve,reject)=>{
    signal.throwIfAborted();
    const args=verify?commands[id].status:commands[id].login;
    const json=verify && id==="claude";
    // Don't capture URLs, codes or terminal output. Only inspect the boolean
    // login result for Claude. Codex reports login status via its exit code.
    const child=spawn(source.command,args,{cwd:homedir(),env,windowsHide:true,
      stdio:["ignore",json?"pipe":"ignore","ignore"]});
    let status="";
    let stopped=false;
    const stop=()=>{
      if (stopped) return;
      stopped=true;
      child.kill();
      const kill=setTimeout(()=>{if(child.exitCode===null && !child.signalCode) child.kill("SIGKILL");},1000);
      kill.unref();
    };
    const timer=setTimeout(stop,verify?12000:300000);
    signal.addEventListener("abort",stop,{once:true});
    if (json) child.stdout.setEncoding("utf8").on("data",part=>{
      if (status.length+part.length>16384) stop();
      else status+=part;
    });
    child.once("error",()=>reject(Error("Provider unavailable")));
    child.once("close",code=>{
      clearTimeout(timer);
      signal.removeEventListener("abort",stop);
      let ok=code===0 && !signal.aborted && !stopped;
      if (ok && json) {
        try { ok=JSON.parse(status).loggedIn===true; }
        catch { ok=false; }
      }
      if (ok) resolve();
      else reject(Error("Sign-in incomplete"));
    });
  });
  if (mode!=="renew") {
    try { await run(true); return "existing"; }
    catch {
      signal.throwIfAborted();
      if (mode==="check") return "signedOut";
    }
  }
  await run(false);
  await run(true);
  return "connected";
}

// Bind the action to a real failure in this document. A renderer cannot
// supply the URL, executable, provider or a different account directory.
function create({authenticateCLI=authenticate}={}) {
  let pending;
  const results=new Map();
  function status(thread) {
    if (!expired(thread)) return;
    const prior=results.get(thread.id);
    return prior?.updatedAt===thread.updatedAt && prior.provider===thread.providerId ? prior.state : "needed";
  }
  function cancel(id) {
    if (pending && (!id || pending.id===id)) pending.controller.abort();
  }
  async function start(thread,{engineForSession,current,notify,focus},mode="connect") {
    if (!["check","connect","renew"].includes(mode)) throw Error("Invalid login action.");
    if (mode==="check" && status(thread)!=="needed") return;
    if (mode==="check" && pending?.id===thread.id) return;
    if (mode==="renew" && status(thread)!=="existing") throw Error("Check your session first.");
    if (!expired(thread) || status(thread)==="connected" || !current()) throw Error("This task no longer needs sign-in.");
    if (pending) throw Error("Finish the open sign-in first.");
    const {id,providerId:provider,updatedAt}=thread;
    const controller=new AbortController();
    pending={id,controller};
    const update=state=>{
      results.set(id,{provider,updatedAt,state});
      if (current()) notify(id);
    };
    try {
      update(mode==="check"?"checking":"waiting");
      const engine=await engineForSession();
      if (!current()) return;
      const outcome=await authenticateCLI(engine,provider,controller.signal,mode);
      controller.signal.throwIfAborted();
      if (!current()) return;
      update(outcome);
      if (mode==="check") return;
      focus();
      // Discovery may have changed with the subscription. Do not delay
      // returning to the interrupted task while the catalogue refreshes.
      void engine.refreshModels?.(provider,true).catch(()=>{});
    } catch {
      update(controller.signal.aborted || mode==="check"?"signedOut":"failed");
    } finally { pending=undefined; }
  }
  return {status,cancel,start};
}
module.exports={create,authenticate};
