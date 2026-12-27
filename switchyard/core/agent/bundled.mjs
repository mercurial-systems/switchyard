// Release pins are independent of the live registry. All code in these npm
// tarballs runs under the application's own Electron runtime, without npm.
import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {lstat,readdir,realpath,readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

export const pins={
  gemini:{name:'Gemini CLI',pkg:'@google/gemini-cli',version:'0.74.1',entry:'bundle/gemini.js',
    notices:'bundle/bundled/third_party/THIRD_PARTY_NOTICES',
    archive:'12d15ca4ec5e94022ef7a82ea18328beb3c785d3cdb5fc1c42504f84bf2ae412',
    tree:'156936f1625936fc759118e98d36af4f75b230413d4a512e9fc888ea56b0daed'},
};
export const sourceDir=fileURLToPath(new URL('../../.tmp/agent-bundles/',import.meta.url));
const root=process.resourcesPath && !process.defaultApp ? join(process.resourcesPath,'agent-bundles'):sourceDir;
export function bundled(dir=root){
  return Object.entries(pins).filter(([id,p])=>existsSync(join(dir,id,p.entry))).map(([id,p])=>({
    id,name:p.name,version:p.version,license:'Apache-2.0',included:true
  }));
}
export async function treeDigest(dir){
  const hash=createHash('sha256');
  if(await realpath(dir)!==resolve(dir))throw Error('Linked bundle directory');
  const files=[];
  async function walk(base){
    for(const d of await readdir(join(dir,base),{withFileTypes:true})){
      const name=base?base+'/'+d.name:d.name;
      if(d.isDirectory())await walk(name);
      else if(d.isFile())files.push(name);
      else throw Error('Unexpected bundled agent file');
    }
  }
  await walk('');
  files.sort((a,b)=>Buffer.compare(Buffer.from(a),Buffer.from(b)));
  for(let i=0;i<files.length;i+=12){
    const batch=await Promise.all(files.slice(i,i+12).map(async name=>{
      const part=createHash('sha256');
      part.update(await readFile(join(dir,name)));
      return part.digest('hex')+' '+name+'\n';
    }));
    for(const line of batch)hash.update(line);
  }
  return hash.digest('hex');
}
export async function includedSource(id,dir=root){
  const p=Object.hasOwn(pins,id)&&pins[id];
  if(!p)throw Error('Unknown bundled agent.');
  const folder=join(dir,id);
  if(!(await lstat(folder)).isDirectory()||await treeDigest(folder)!==p.tree)
    throw Error('Bundled agent integrity check failed. Restore Switchyard before continuing.');
  return {id,name:p.name,kind:'agent',included:true,managed:true,version:p.version,
    command:join(folder,p.entry),args:['--acp'],binaryHash:'included:'+id};
}
