// Run the desktop's real offline inspector without starting Switchyard, loading
// a company, or connecting to an existing Electron/Chrome profile.
import {execFile} from 'node:child_process';
import {mkdtemp,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const worker = '--switchyard-bench-review';

if (process.versions.electron && process.type==='browser' && process.argv.includes(worker)) {
  const {app}=await import('electron');
  const {default:review}=await import('../../electron/code-web-check.cjs');
  app.on('window-all-closed',()=>{});
  app.dock?.hide();
  const controller=new AbortController();
  process.stdin.once('data',()=>controller.abort());
  // Electron waits for the entry module to settle before emitting ready.
  app.whenReady().then(async()=>{
    const {summary,issues,screenshots}=await review.checkWebsite({
      cwd:process.cwd(),entry:'index.html',signal:controller.signal,deepBuild:process.argv.includes('--deep-build'),
      tryForms:process.argv.includes('--deep-build') && process.argv.includes('--try-forms'),
    });
    const data=JSON.stringify({summary,issues,screenshots:screenshots.map(png=>png.toString('base64'))});
    process.stdout.write(data,()=>app.exit(0));
  }).catch(()=>app.exit(1));
}

export async function checkWebsite({cwd,entry,signal,deepBuild=false,tryForms=false}) {
  signal?.throwIfAborted();
  if (entry!=='index.html' || await realpath(cwd)!==cwd) throw Error('Expected the dashboard scratch project.');
  const {default:electron}=await import('electron');
  const profile=await mkdtemp(join(tmpdir(),'sy-bench-review-'));
  try {
    const env={HOME:profile,USERPROFILE:profile,APPDATA:profile,LOCALAPPDATA:profile};
    for (const key of ['SystemRoot','WINDIR','TMPDIR','TEMP','TMP','LANG','DISPLAY','WAYLAND_DISPLAY','XDG_RUNTIME_DIR','XAUTHORITY']) {
      if (process.env[key]) env[key]=process.env[key];
    }
    signal?.throwIfAborted();
    const sample=deepBuild===true && tryForms===true;
    const output=await new Promise((resolve,reject)=>{
      const child=execFile(electron,[import.meta.filename,worker,...(deepBuild===true?['--deep-build']:[]),...(sample?['--try-forms']:[]),'--user-data-dir='+profile],{
        cwd,env,windowsHide:true,timeout:sample?30000:18000,killSignal:'SIGKILL',maxBuffer:15*1024*1024,
      },(err,stdout)=>{
        signal?.removeEventListener('abort',stop);
        clearTimeout(kill);
        if (signal?.aborted) reject(signal.reason);
        else if (err) reject(Error('Offline dashboard inspection failed.'));
        else resolve(stdout);
      });
      let kill;
      function stop(){
        child.stdin.end('cancel');
        kill=setTimeout(()=>child.kill('SIGKILL'),1500);
      }
      child.stdin.on('error',()=>{ /* The inspector has already exited. */ });
      signal?.addEventListener('abort',stop,{once:true});
    });
    const {summary,issues,screenshots}=JSON.parse(output);
    return {summary,issues,screenshots:screenshots.map(data=>Buffer.from(data,'base64'))};
  } finally {
    await rm(profile,{recursive:true,force:true,maxRetries:3});
  }
}
