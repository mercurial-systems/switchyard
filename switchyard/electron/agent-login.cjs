// Login is initiated by a user click. No terminal input, output or provider
// credentials cross the renderer bridge.
const {homedir,tmpdir}=require('node:os');
const {mkdtemp,rm}=require('node:fs/promises');
const {isAbsolute,dirname,join}=require('node:path');
const {spawn}=require('node:child_process');
const {which,userPath}=require('./userpath.cjs');
const sessions=new Map();
const loginArgs={
  devin:['auth','login'],grok:['login','--oauth'],gemini:['--acp']
};
exports.ids=Object.keys(loginArgs);
exports.reopen=async(sender,id)=>{
  const active=sessions.get(sender);
  if(id!=='grok'||active?.id!==id||!active.url||active.controller.signal.aborted)
    throw Error('No pending approval. Retry to request a new one.');
  try{await require('electron').shell.openExternal(active.url);}
  catch{throw Error('Could not open your default browser.');}
};
exports.cancel=(sender,id)=>{
  const current=sessions.get(sender);
  if(current?.id===id)current?.controller.abort();
};
exports.withLogin=async(sender,id,work)=>{
  if(sender.isDestroyed()||sessions.has(sender))throw Error('A sign-in is already in progress.');
  const controller=new AbortController();
  const cancel=()=>controller.abort();
  let expired=false;
  const timer=setTimeout(()=>{expired=true;cancel();},300000);
  sessions.set(sender,{controller,id});
  sender.once('destroyed',cancel);
  sender.once('did-start-loading',cancel);
  try{return await work(controller.signal,url=>{const active=sessions.get(sender);
    if(active?.controller!==controller||controller.signal.aborted)return;
    if(id==='grok')active.url=require('./grok-browser.cjs').approval(url);});}
  catch(error){
    if(expired)throw Error('Approval expired after five minutes. Retry to start a new sign-in.');
    if(controller.signal.aborted)throw Error('Sign-in stopped. You can retry anytime.');
    if(['PLAN','MUSE_BROWSER','DEVIN_BROWSER','QWEN_BROWSER'].includes(error.code))throw error;
    const messages={
      GOOGLE_PROJECT:'Google requires a Cloud project for this account. Try an eligible personal Google account.',
      GOOGLE_ACCESS:'Google says this account cannot use Gemini CLI. Check access with your administrator or try another account.',
      GOOGLE_BROWSER:'Gemini couldn’t open its browser callback. Close other Gemini sign-ins and retry.',
      GOOGLE_DENIED:'Google approval was declined or cancelled. Retry when ready.',
      GOOGLE_FAILED:'Google did not confirm Gemini CLI access. Check account eligibility and retry.'
    };
    if(id==='gemini'&&Object.hasOwn(messages,error.code))throw Error(messages[error.code]);
    const provider=({devin:'Devin',grok:'Grok',gemini:'Gemini'})[id]||'The provider';
    if(error.message==='Google sign-in unavailable')throw Error('This Gemini installation does not offer Google sign-in.');
    if(error.message?.includes('timed out during initialize'))throw Error(provider+' took too long to start. Retry to reconnect.');
    throw Error(provider+' didn’t confirm sign-in. Retry to check the account and restart browser approval if needed.');
  }finally{
    clearTimeout(timer);sessions.delete(sender);
    sender.removeListener('destroyed',cancel);
    sender.removeListener('did-start-loading',cancel);
  }
};
exports.launch=async(source,signal,remember)=>{
  const {id}=source;
  if(!Object.hasOwn(loginArgs,id)||!isAbsolute(source.command))throw Error('Browser sign-in unavailable.');
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(HOME|USER|LOGNAME|LANG|TMPDIR|DISPLAY|WAYLAND_DISPLAY|XDG_(CONFIG_HOME|DATA_HOME|RUNTIME_DIR)|DBUS_SESSION_BUS_ADDRESS|SYSTEMROOT|USERPROFILE|APPDATA|LOCALAPPDATA)$/i.test(k)));
  Object.assign(env,{PATH:await userPath(),NO_UPDATE_NOTIFIER:'1'});
  if(id==='gemini'){
    const {authenticateGoogle}=await import('../core/agent/external.mjs');
    const cwd=await mkdtemp(join(tmpdir(),'sy-google-'));
    try{await authenticateGoogle({command:source.command,args:source.args,binaryHash:source.binaryHash,env,cwd,signal});}
    finally{await rm(cwd,{recursive:true,force:true}).catch(()=>{});}
    return;
  }
  let command=source.command,args=loginArgs[id],cwd=homedir();
  if(source.managed){
    const {catalogue,verify}=await import('../core/agent/managed.mjs');
    const pin=catalogue().find(a=>a.id===id)?.artifact.binaryHash;
    if(!pin||pin!==source.binaryHash)throw Error('Update the agent before signing in.');
    await verify(command,pin);
  }else{
    const {sourceEntry}=await import('../core/models.mjs');
    const local=sourceEntry(id)?.command;
    if(!local||await which(local)!==command)throw Error('Agent location changed. Reconnect it.');
  }
  signal.throwIfAborted();
  if(id==='devin')return require('./devin-browser.cjs').start(command,env,cwd,signal);
  await new Promise((resolve,reject)=>{
    const child=spawn(command,args,{cwd,env,windowsHide:true,signal,
      stdio:['ignore','pipe','pipe']});
    child.once('error',reject);
    if(id==='grok')require('./grok-browser.cjs').listen(child,async url=>{
      try{
        signal.throwIfAborted();
        remember(url);
        await require('electron').shell.openExternal(url);
      }catch(error){child.kill();reject(error);}
    });
    child.once('close',code=>{
      if(code!==0||signal.aborted)return reject(Error('Sign-in incomplete.'));
      resolve();
    });
  });
};
