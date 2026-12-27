const {setTimeout: sleep}=require("node:timers/promises");
const clientId=process.env.SWITCHYARD_GITHUB_CLIENT_ID || "";
async function githubDevice({fetch,signal,show,includePrivate=false,delay=sleep}) {
  if(!clientId) throw Error("Configure your own GitHub OAuth app with SWITCHYARD_GITHUB_CLIENT_ID first.");
  async function post(path,params) {
    const response=await fetch("https://github.com/login/"+path,{
      method:"POST",headers:{accept:"application/json"},redirect:"error",
      signal:AbortSignal.any([signal,AbortSignal.timeout(20000)]),
      body:new URLSearchParams({client_id:clientId,...params})
    });
    if(!response.ok) throw Error("GitHub sign-in unavailable. Try again later.");
    return response.json();
  }
  const scope=includePrivate?"repo":"public_repo";
  const d=await post("device/code",{scope});
  if(!d.device_code || !/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(d.user_code)) throw Error("GitHub could not start device sign-in.");
  let interval=Math.max(5,Number(d.interval)||5);
  const end=Date.now()+Math.min(900,Number(d.expires_in)||900)*1000;
  signal.throwIfAborted();
  await show(d.user_code);
  while(Date.now()+interval*1000<end) {
    await delay(interval*1000,undefined,{signal});
    const t=await post("oauth/access_token",{device_code:d.device_code,grant_type:"urn:ietf:params:oauth:grant-type:device_code"});
    signal.throwIfAborted();
    if(t.error==="authorization_pending") continue;
    if(t.error==="slow_down"){interval=Math.max(interval+5,Number(t.interval)||0);continue;}
    if(t.error==="access_denied") throw Error("GitHub approval declined.");
    if(t.error==="expired_token") break;
    if(!t.access_token) throw Error("GitHub sign-in failed. Try again.");
    return {kind:"oauth",oauth:{access:t.access_token,scope:t.scope||scope,client:{clientId},
      expiresAt:t.expires_in?Date.now()+Number(t.expires_in)*1000:null}};
  }
  throw Error("The GitHub code expired. Connect again for a new code.");
}
module.exports={githubDevice,clientId};
