import {createBrotliDecompress} from 'node:zlib';
import {createHash} from 'node:crypto';
import {createReadStream,createWriteStream,readFileSync} from 'node:fs';
import {mkdir,chmod,mkdtemp,rename,rm,lstat,realpath} from 'node:fs/promises';
import {pipeline} from 'node:stream/promises';
import {join,resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createPool} from './swarm-pool.mjs';

const downloads=JSON.parse(readFileSync(new URL('../agent-downloads.json',import.meta.url),'utf8'));
const platform=process.platform+'-'+({arm64:'aarch64',x64:'x86_64'}[process.arch]??'unknown');
const limit=createPool(()=>2);
export function catalogue(target=platform){
  return downloads.filter(a=>a.artifacts[target]).map(({artifacts,...a})=>({...a,artifact:artifacts[target]}));
}
async function digest(file){
  const hash=createHash('sha256');
  for await(const part of createReadStream(file,{highWaterMark:1024*1024}))hash.update(part);
  return hash.digest('hex');
}
export async function verify(file,expected){
  if(!(await lstat(file)).isFile()||await realpath(file)!==resolve(file)||await digest(file)!==expected)
    throw Error('Agent integrity check failed. Reinstall before use.');
}
const resources={'linux-x86_64':'8c03c49eb085ce7e0ea9f5d30c59fb77de1bac186183dc8e987076cf73c973bf','darwin-aarch64':'fe963d95ebfe4f337cad530da6e36402a2afe1866ee75d1a00f9febb0ac0014b','linux-aarch64':'d609f4bbcb57e4f75a22b290477b7b48e228d9a02fc2b8d980bd57c4be13b013','darwin-x86_64':'ee280027cbfbe246e8b5ced1205991ceee7689f61f56e84b36f07d1ba23e1cc2'};
export async function agentResources(command,hash,env){
  if(hash!==catalogue().find(a=>a.id==='kimchi')?.artifact.binaryHash||!hash)return;
  const dir=command+'.assets';
  const {treeDigest}=await import('./bundled.mjs');
  if(await treeDigest(dir)!==resources[platform])throw Error('Agent resource integrity check failed.');
  env.PI_PACKAGE_DIR=dir;
}
async function download(url,file,sha,signal,transport,maxMiB){
  const response=await transport(url,{signal,credentials:'omit'});
  if(!response.ok||!response.body)throw Error('Download unavailable. Check the network and retry.');
  let size=0;
  const hash=createHash('sha256');
  await pipeline(response.body,async function*(chunks){
    for await(const chunk of chunks){
      if((size+=chunk.length)>maxMiB*1024*1024)throw Error('Agent archive exceeds the size limit.');
      hash.update(chunk);yield chunk;
    }
  },createWriteStream(file,{flags:'wx',mode:0o600}),{signal});
  if(hash.digest('hex')!==sha)throw Error('Archive integrity check failed.');
}
export async function install(dir,id,{signal=AbortSignal.timeout(240000),transport=fetch,cache}={}){
  const entry=catalogue().find(a=>a.id===id);
  if(!entry)throw Error('No reviewed release for this platform.');
  const {artifact:a,version,name}=entry;
  const base=join(dir,id);
  await mkdir(base,{recursive:true,mode:0o700});
  if(await realpath(base)!==resolve(base))throw Error('Agent storage cannot be linked.');
  const command=join(base,version+'-'+a.binaryHash);
  const source={id,name,kind:entry.native?'builtin':'agent',command,args:a.args??[],managed:true,binaryHash:a.binaryHash,version};
  const release=await limit(signal);
  let stage;
  try{
    if(!cache) {
      try {await verify(command,a.binaryHash);await agentResources(command,a.binaryHash,{});return source;}catch(e){if(e.code!=='ENOENT'&&!e.message.includes('integrity'))throw e;}
    }
    stage=await mkdtemp(join(base,'.install-'));
    const archive=join(stage,'archive'),out=join(stage,'agent');
    if(cache)await verify(cache,a.sha256);
    else await download(a.archive,archive,a.sha256,signal,transport,id==='muse_code'?768:400);
    // Extract one known regular file to stdout. No archive path is ever written.
    if(a.member==='raw'){
      await pipeline(createReadStream(cache||archive),createWriteStream(out,{flags:'wx',mode:0o600}),{signal});
    }else{
    const zip=a.archive.endsWith('.zip');
    const child=spawn(zip?'/usr/bin/unzip':'/usr/bin/tar',
      zip?['-p',cache||archive,a.member]:['-xOf',cache||archive,'--',a.member],
      {signal,env:{PATH:'/usr/bin:/bin'},stdio:['ignore','pipe','ignore']});
    const closed=once(child,'close');
    try{
      const [[status]]=await Promise.all([closed,pipeline(child.stdout,...(a.member.endsWith('.br')?[createBrotliDecompress()]:[]),createWriteStream(out,{flags:'wx',mode:0o600}),{signal})]);
      if(status!==0)throw Error('Could not unpack the verified agent.');
    }finally{if(child.exitCode===null)child.kill();}
    }
    await verify(out,a.binaryHash);
    signal.throwIfAborted();
    if(id==='kimchi'){
      // The four pinned archives contain only regular files and directories under share/kimchi.
      const unpack=spawn('/usr/bin/tar',['-xf',cache||archive,'-C',stage,'--','share/kimchi'],{signal,env:{PATH:'/usr/bin:/bin'},stdio:'ignore'});
      if((await once(unpack,'close'))[0])throw Error('Cannot extract agent resources.');
      await rename(join(stage,'share','kimchi'),out+'.assets');
      await agentResources(out,a.binaryHash,{});
      try{await rename(out+'.assets',command+'.assets');}catch(e){
        if(!['EEXIST','ENOTEMPTY'].includes(e.code))throw e;
        await agentResources(command,a.binaryHash,{});
      }
    }
    await chmod(out,0o700);
    await rename(out,command);
    return source;
  } finally {
    release();
    if(stage)await rm(stage,{recursive:true,force:true});
  }
}
