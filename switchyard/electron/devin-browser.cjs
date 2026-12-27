// Devin 3000.18.2 cancels on piped input. Let the vendor own its browser,
// localhost callback and storage. Never relay its console to the renderer.
const {stripVTControlCharacters}=require('node:util');
exports.chooseBrowser=text=>/How would you like to log in\?\s*┃\s*1 Log in with browser\s+┃\s*Recommended for most users/.test(stripVTControlCharacters(text));
exports.start=(command,env,cwd,signal)=>new Promise((resolve,reject)=>{
  signal.throwIfAborted();
  const child=require('@lydell/node-pty').spawn(command,['auth','login','--process-model','in-process'],
    {cwd,env,cols:110,rows:32,name:'xterm-256color'});
  let buffer='',chosen=false;
  const stop=()=>{try{child.kill();}catch{}};
  const timer=setTimeout(stop,15000);
  signal.addEventListener('abort',stop,{once:true});
  child.onData(chunk=>{
    if(chosen||signal.aborted)return;
    buffer=(buffer+chunk).slice(-4096);
    if(!exports.chooseBrowser(buffer))return;
    chosen=true;
    clearTimeout(timer);
    buffer='';
    try{child.write('\r');}catch{stop();}
  });
  child.onExit(({exitCode,signal:terminated})=>{
    clearTimeout(timer);
    signal.removeEventListener('abort',stop);
    if(!signal.aborted&&!terminated&&exitCode===0)return resolve();
    reject(Object.assign(Error(chosen?'Devin didn’t confirm approval. Retry to open a new browser session.':'Devin could not start browser sign-in. Retry to check your installation.'),{code:'DEVIN_BROWSER'}));
  });
});
