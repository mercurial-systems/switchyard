import {pins,sourceDir,treeDigest} from '../core/agent/bundled.mjs';
import {mkdir,mkdtemp,rm,rename,readFile,writeFile,copyFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {join,dirname,resolve} from 'node:path';
const out=resolve(sourceDir);
await mkdir(dirname(out),{recursive:true});
const temp=await mkdtemp(join(dirname(out),'stage-agents-'));
try{
  const staged=join(temp,'bundles');
  for(const [id,p] of Object.entries(pins)){
    const filename=p.pkg.split('/')[1]+'-'+p.version+'.tgz';
    const url='https://registry.npmjs.org/'+p.pkg+'/-/'+filename;
    const response=process.argv[2]?null:await fetch(url,{redirect:'error',signal:AbortSignal.timeout(120000)});
    if(response&&!response.ok)throw Error('Cannot obtain '+p.pkg);
    const bytes=response?Buffer.from(await response.arrayBuffer()):await readFile(join(process.argv[2],p.pkg.slice(1).replace('/','-')+'-'+p.version+'.tgz'));
    if(createHash('sha256').update(bytes).digest('hex')!==p.archive)throw Error('Invalid archive for '+p.pkg);
    const file=join(temp,filename),dir=join(staged,id);
    await writeFile(file,bytes);
    await mkdir(dir,{recursive:true});
    await promisify(execFile)(process.platform==='win32'?'tar.exe':'/usr/bin/tar',
      ['-xzf',file,'--strip-components=1','--exclude=package/opentui-assets','-C',dir]);
    if(await treeDigest(dir)!==p.tree)throw Error('Invalid file tree for '+p.pkg);
    for(const [name,src] of [['LICENSE', 'LICENSE'],['NOTICES',p.notices]])
      await copyFile(join(dir,src),join(staged,id+'-'+name+'.txt'));
    console.log('Verified',p.pkg,p.version);
  }
  const previous=join(temp,'previous');
  await rename(out,previous).catch(e=>{if(e.code!=='ENOENT')throw e;});
  try{await rename(staged,out);}catch(e){await rename(previous,out);throw e;}
}finally{await rm(temp,{recursive:true,force:true});}
