// Only publish known categories. Provider messages may contain private data.
const issues=new Set(['AGENT_PLAN','AGENT_LIMIT','AGENT_CREDITS','AGENT_ACCESS',
  'MUSE_NO_ALLOWANCE','MUSE_USAGE_UNKNOWN','QWEN_PLAN','GOOGLE_ACCESS','GOOGLE_PROJECT']);
exports.failure=(source,error)=>{
  if(source.kind!=='agent')return;
  const code=error?.code;
  const issue=issues.has(code)?code:null;
  const signedOut=!issue&&(code==='AGENT_SIGN_IN'||/^Sign in (to|using) /i.test(error?.message||''));
  if(signedOut)source.loginConfirmed=false;
  if(issue==='MUSE_NO_ALLOWANCE'||issue==='QWEN_PLAN')source.loginConfirmed=true;
  source.connectionIssue=issue;
  source.readiness=signedOut?'needs sign-in':'unavailable';
  source.catalogueError=true;
};
exports.signedIn=source=>{
  delete source.authRejected;
  source.loginConfirmed=true;
  source.connectionIssue=null;
};
exports.ready=source=>{
  source.readiness=source.authRejected?'needs sign-in':'session ready';
  source.connectionIssue=null;
};
exports.publicStatus=source=>source.kind==='agent'?{
  connectionIssue:source.connectionIssue??null,loginConfirmed:source.loginConfirmed===true
}:{};

// Revalidate saved connections without initiating login or sending a prompt.
// Earlier releases never persisted successful checks. Devin and Muse have
// dedicated non-interactive account probes that can restore those sessions.
exports.restore=async(engine,signal,publish)=>{
  const queue=Object.values(engine.sources).filter(s=>s.kind==='agent'&&s.enabled&&
    (!s.managed||s.restoreConnection||['devin','muse_code'].includes(s.id)));
  for(const s of queue)s.checkingConnection=true;
  async function worker(){
    while(queue.length&&!signal.aborted){
      const s=queue.shift();
      try{await engine.refreshModels(s.id);}
      catch(error){if(!signal.aborted)exports.failure(s,error);}
      finally{s.checkingConnection=false;}
      if(!signal.aborted)publish?.();
    }
  }
  try{await Promise.all([worker(),worker()]);}
  finally{for(const s of queue)s.checkingConnection=false;}
};
