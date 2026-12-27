// One browser approval per desktop process. Only the main process sees the
// authorization code. A stale or unrelated link cannot consume the request.
// Optional, operator-owned OAuth redirect for connectors. Never used at startup.
const redirect = process.env.SWITCHYARD_CONNECTOR_REDIRECT || "";
const scheme = "dev.verity.switchyard.community";
let current;
function begin(state, timeout = 300000) {
  if (!redirect) throw Error("Set SWITCHYARD_CONNECTOR_REDIRECT to your HTTPS callback to enable browser connections.");
  const url = new URL(redirect);
  if (url.protocol !== "https:" || url.username || url.password || url.hash) throw Error("Use an HTTPS callback without credentials or fragments.");
  current?.cancel();
  let resolve, reject;
  const code = new Promise((ok, fail) => { resolve=ok; reject=fail; });
  code.catch(()=>{});
  const finish=(value,error)=>{
    if (current!==request) return;
    current=null;
    clearTimeout(timer);
    if(error) reject(new Error(error));
    else resolve(value);
  };
  const request={state,finish,cancel:()=>finish(null,"Approval cancelled.")};
  const timer=setTimeout(()=>finish(null,"Approval expired. Try connecting again."),timeout);
  current=request;
  return {code,cancel:request.cancel};
}
function accept(raw) {
  if (!current || typeof raw!=="string" || !raw.startsWith(scheme+"://oauth/callback?")) return false;
  let url;
  try { url=new URL(raw); } catch { return false; }
  const q=url.searchParams;
  if (url.hash || q.getAll("state").length!==1 || q.get("state")!==current.state ||
      q.getAll("code").length+q.getAll("error").length!==1) return false;
  if (q.has("error")) current.finish(null,q.get("error")==="access_denied"?"Approval declined.":"Approval failed. Try again.");
  else if (q.get("code")) current.finish(q.get("code"));
  else return false;
  return true;
}
module.exports={redirect,scheme,begin,accept};
