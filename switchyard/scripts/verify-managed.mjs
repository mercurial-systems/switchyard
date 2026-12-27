// No prompts, provider credentials, or access to a real project.
import {catalogue,install} from '../core/agent/managed.mjs';
import {inspectAgent} from '../core/agent/external.mjs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
for(const {id,version} of catalogue()){
  const home=await mkdtemp(join(tmpdir(),'sy-agent-check-'));
  try{
    const src=await install(home,id,{cache:process.argv[2]&&join(process.argv[2],id.replace('_','-')+'.tar')});
    console.log(id,version,'verified');
    const info=await inspectAgent({...src,cwd:home,env:{HOME:home,PATH:'/usr/bin:/bin',XDG_CONFIG_HOME:home,XDG_CACHE_HOME:home},
      signal:AbortSignal.timeout(25000)});
    console.log(id,'session',info.models.length,info.images,info.authMethods);
  }catch(e){console.log(id,e.message.slice(0,120));}
  finally{await rm(home,{recursive:true,force:true,maxRetries:3});}
}
