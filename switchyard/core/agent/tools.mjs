// File operations are relative to explicitly granted folders. Never evaluate a model-supplied command.
import { randomUUID, createHash } from 'node:crypto';
import { promises as fs, constants } from 'node:fs';
import { dirname, join, isAbsolute, parse } from 'node:path';
import { spawn } from 'node:child_process';

export const maxBytes = 512 * 1024;
const forbidden = /^(?:\.git|\.env.*|\.ssh|\.aws|\.docker|\.kube|\.azure|\.git-credentials|\.pypirc|\.authinfo|\.yarnrc(?:\.yml)?|(?:credentials|secrets?)\.(?:json|ya?ml|toml|ini|txt)|\.claude.*|\.codex|\.npmrc|\.netrc|\.gnupg|.*\.(?:pem|p12|key|pfx)|.*keypair.*\.json|id_rsa|id_dsa|id_ecdsa|id_ed25519|node_modules|\.venv|\.DS_Store)$/i;
// Reject device names even with an extension, and reject Windows short-name
// aliases that can refer to a different (including protected) long filename.
const device = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:\.|$)/i;
export const blocked = name => !name || forbidden.test(name) || device.test(name) || /[. ]$|[\\:\x00-\x1f]/.test(name) ||
  /^\.switchyard-.*\.tmp$/i.test(name) || (process.platform==='win32' && /[<>"|?*]|~\d+(?:\.|$)/.test(name));
const version = (st,text) => [st.dev,st.ino,st.mode,st.mtimeNs,createHash('sha256').update(text).digest('hex')].join(':');
// Independent agents in this process can both have read the same version.
const editing = new Set();
const pathKey = p => process.platform==='win32' || process.platform==='darwin' ? p.normalize().toLowerCase() : p;
const str = description => ({type:'string', description});
export const tool = (name,description,properties,required = Object.keys(properties)) => ({
  type:'function', function:{name,description,parameters:{type:'object', properties, required, additionalProperties:false}},
});
const path = str('Relative path with / separators. Use roots to find a workspace.');
const root = str('Name from roots. Defaults to role.');
const readTools = [
  tool('roots','List the available workspace names.',{}),
  tool('list_files','List files and folders in one directory.',{path,root},[]),
  tool('read_file','Read a UTF-8 file. Optionally specify first line (1-based) and number of lines.',{path,root,start:{type:'integer'},count:{type:'integer'}},['path']),
  tool('check_syntax','Check one JSON or JavaScript file without executing it.',{path,root},['path']),
  tool('search','Search UTF-8 files for a literal substring in one workspace. Returns file and line.',{root,query:str('Case-sensitive literal')},['query']),
];
const writeTools = [
  tool('create_directory','Create one subdirectory in an existing directory.',{path,root},['path']),
  tool('edit_file','Replace one unique exact string after reading that file. Use an empty before only to create a new file.',{path,root,before:str('Exact existing text'),after:str('Replacement text')},['path','before','after']),
  tool('undo_edit','Undo the most recent edit by this run to this file. Refuses if another writer has changed it.',{path,root},['path']),
];

function syntax(filename, text, signal) {
  if (/\.json$/i.test(filename)) JSON.parse(text);
  if (!/\.[cm]?js$/i.test(filename)) return;
  // No project code is executed or loaded. Parse the proposed source through stdin.
  return new Promise((resolve,reject)=>{
    const proc = spawn(process.execPath, ['--check', '--input-type=' + (/\.cjs$/i.test(filename) ? 'commonjs' : 'module')], {
      env:{ ELECTRON_RUN_AS_NODE:'1', ...(process.platform==='win32'?{SystemRoot:process.env.SystemRoot}:{}) },
      stdio:['pipe','ignore','pipe'], signal, timeout:6000, windowsHide:true,
    });
    let err = '';
    proc.stderr.on('data', b=>{ if(err.length<1500) err+=b; });
    proc.stdin.on('error',()=>{});
    proc.once('error', reject);
    proc.once('close', n=> n===0 ? resolve() : reject(new Error('Syntax check failed. '+err.slice(0,1200))));
    proc.stdin.end(text);
  });
}

export function workspaceTools({roots,access='read_only',signal,workerFiles}) {
  const writable = access==='workspace_write';
  const outputs=new Set(writable?workerFiles:[]);
  const assigned=(key,path)=>key==='role' && outputs.has(path);
  const seen = new Map(), undo = new Map();
  const base = async (key='role') => {
    if (typeof key!=='string' || !Object.hasOwn(roots,key)) throw new Error('Unknown workspace');
    const folder = roots[key];
    if (!isAbsolute(folder) || !(await fs.lstat(folder)).isDirectory()) throw new Error('Invalid workspace');
    const root = await fs.realpath(folder);
    if(root===parse(root).root) throw new Error('Invalid workspace');
    return root;
  };
  async function resolve(key, rel, create=false, parents=false) {
    const folder = await base(key);
    if (rel==='.' || rel==='') return folder;
    if (typeof rel!=='string' || rel.length>2048 || isAbsolute(rel)) throw new Error('Invalid path');
    const parts = (process.platform==='win32' ? rel.replaceAll('\\','/') : rel).split('/');
    if (parts.some(blocked)) throw new Error('Protected path');
    let p = folder;
    for (const [i,part] of parts.entries()) {
      p = join(p,part);
      try {
        const st = await fs.lstat(p);
        if (st.isSymbolicLink() || (!st.isFile() && !st.isDirectory()) || (st.isFile() && st.nlink!==1)) throw new Error('Special files and links are not supported');
      } catch(e) {
        if(e.code!=='ENOENT' || !create)throw e;
        if(i!==parts.length-1){
          if(!parents)throw e;
          signal?.throwIfAborted();
          await fs.mkdir(p,{mode:0o700});
        }
      }
    }
    return p;
  }
  async function read(p) {
    const f=await fs.open(p, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const st=await f.stat({bigint:true});
      if(!st.isFile() || st.nlink!==1n || st.size>maxBytes) throw new Error('Expected a regular text file up to 512 KiB');
      const text = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await f.readFile());
      if(text.includes('\0')) throw new Error('Binary file');
      return {text, mode:Number(st.mode & 0o777n), version:version(st,text)};
    } finally { await f.close(); }
  }
  async function entries(key, rel) {
    const list = await fs.readdir(await resolve(key,rel), {withFileTypes:true});
    return list.filter(e=>!blocked(e.name) && (e.isDirectory() || e.isFile())).slice(0,500);
  }
  async function search(key, query) {
    if(typeof query!=='string' || !query || query.length>300) throw new Error('Supply a short query');
    const pending=[''], hits=[];
    let scanned=0,bytes=0, entries=0;
    while(pending.length) {
      const dir=pending.shift();
      for(const ent of await fs.readdir(await resolve(key,dir),{withFileTypes:true})) {
        signal?.throwIfAborted();
        if(++entries>5000 || scanned>=600 || hits.length>=80 || bytes>8e6) return { hits, limited: true };
        if(blocked(ent.name)) continue;
        const rel=dir ? dir+'/'+ent.name : ent.name;
        if(ent.isDirectory()) pending.push(rel);
        if(!ent.isFile()) continue;
        scanned++;
        let data;
        try { data=await read(await resolve(key,rel)); } catch { continue; }
        bytes+=data.text.length;
        for (const [i,line] of data.text.split('\n').entries()) {
          if (line.includes(query)) hits.push({path:rel,line:i+1,text:line.slice(0,300)});
          if (hits.length>=80) break;
        }
      }
    }
    return { hits, limited: false };
  }
  const tools=writable?[...readTools,...writeTools]:readTools;
  async function invoke(name,args) {
    signal?.throwIfAborted();
    if(!tools.some(t=>t.function.name===name)) throw new Error('This tool is not allowed');
    if(!args || typeof args!=='object' || Array.isArray(args)) throw new Error('Expected tool arguments');
    const {root='role', path:rel=''}=args;
    if(name==='roots') return JSON.stringify(Object.keys(roots));
    if(name==='search') {
      const {hits,limited}=await search(root,args.query);
      const lines=hits.map(hit=>hit.path+':'+hit.line+' '+hit.text);
      if(limited)lines.push('[Search limit reached]');
      return lines.join('\n') || 'No matches';
    }
    if(name==='list_files') return (await entries(root,rel)).map(e=>e.name+(e.isDirectory()?'/':'')).join('\n');
    if(outputs.size && name==='edit_file' && !assigned(root,rel))
      throw Error('Edit outside assignment. Only edit your assigned paths. Report any additional files needed in your handoff.');
    const creating=name==='edit_file' && args.before==='';
    const p=await resolve(root,rel,name==='create_directory' || creating,creating && assigned(root,rel));
    if(name==='create_directory'){
      signal?.throwIfAborted();
      await fs.mkdir(p,{mode:0o700});
      return 'Created '+rel;
    }
    if(name==='check_syntax'){
      if(!/\.(?:json|[cm]?js)$/i.test(p)) throw new Error('Syntax checking supports JS and JSON');
      const {text}=await read(p);
      signal?.throwIfAborted();
      await syntax(p,text,signal);
      return 'Syntax check passed for '+rel;
    }
    if(name==='read_file'){
      const {text,version}=await read(p);
      seen.set(p,version);
      const start=Number.isSafeInteger(args.start)?Math.max(0,args.start-1):0;
      const lines=text.split('\n'), slice=lines.slice(start,start+Math.min(500,Math.max(1,args.count||250)));
      return slice.join('\n')+(start+slice.length<lines.length?'\n[More at line '+(start+slice.length+1)+']':'');
    }
    if(!writable || !['edit_file','undo_edit'].includes(name)) throw new Error('This tool is not allowed');
    const key=pathKey(p);
    if(editing.has(key)) throw new Error('Another edit is in progress. Read the latest version before editing.');
    editing.add(key);
    try { return await change(p,name,args,root,rel); }
    finally { editing.delete(key); }
  }
  async function change(p,name,args,root,rel) {
    let current=null;
    try { current=await read(p); } catch(e) { if(e.code!=='ENOENT') throw e; }
    if(current && current.version!==seen.get(p)) throw new Error('Read the latest version before editing. No change made.');
    // If someone else wrote the file, reading it again permits editing that
    // version but must never allow the previous writer's changes to be undone.
    const prior=undo.get(p);
    const history=current && prior?.version===current.version ? prior.changes : [];
    let next;
    if(name==='undo_edit') {
      if(!history.length) throw new Error('No unchanged edit to undo');
      next=history.at(-1);
    } else {
      const {before,after}=args;
      if(typeof before!=='string'||typeof after!=='string'||before===after||after.includes('\0')) throw new Error('Supply different text');
      if(!current && before!=='') throw new Error('No file to replace');
      if(current && (before==='' ? current.text!=='' : !current.text.includes(before)||current.text.indexOf(before)!==current.text.lastIndexOf(before))) throw new Error('Match exactly one occurrence');
      next=current?current.text.replace(before,()=>after):after;
      if(Buffer.byteLength(next)>maxBytes) throw new Error('File too large');
      if(!next.isWellFormed()) throw new Error('Invalid Unicode text');
      await syntax(p,next,signal);
    }
    const tmp=join(dirname(p),'.switchyard-'+randomUUID()+'.tmp');
    let staged=false, newVersion;
    try {
      if(next!==null) {
        const file=await fs.open(tmp,'wx',0o600);
        staged=true;
        try {
          await file.writeFile(next);
          if(current && process.platform!=='win32') await file.chmod(current.mode);
        } finally { await file.close(); }
        // On Windows the write timestamp can change when the last handle closes.
        newVersion=version(await fs.lstat(tmp,{bigint:true}),next);
      }
      if(await resolve(root,rel,!current)!==p || (current && (await read(p)).version!==current.version)) throw new Error('File changed while editing');
      signal?.throwIfAborted();
      if(next===null) await fs.unlink(p);
      else if(!current) await fs.link(tmp,p); // create without replacing another writer
      else await fs.rename(tmp,p);
    } finally { if(staged) await fs.unlink(tmp).catch(()=>{}); }
    if(name==='undo_edit') history.pop();
    else history.push(current?.text??null);
    if(history.length) undo.set(p,{version:newVersion,changes:history.slice(-20)});
    else undo.delete(p);
    if(next===null) seen.delete(p); else seen.set(p,newVersion);
    return name==='undo_edit'?'Undid edit to '+rel:'Saved '+rel+(/\.(?:json|[cm]?js)$/i.test(rel)?' (syntax checked)':'');
  }
  // OS error messages often contain the user's absolute home directory.
  async function call(name,args={}) {
    try { return await invoke(name,args); }
    catch(e) {
      if(e.code==='ENOENT' && outputs.size && ['read_file','list_files','search','check_syntax'].includes(name)){
        if(name!=='read_file')return 'Path absent. Inspection did not run. Do not retry. Use the shared contracts and only write assigned outputs.';
        if(assigned(args.root??'role',args.path))
          return 'Assigned file does not exist yet. Create it with edit_file and empty before. Missing parent directories will be created.';
        return 'File absent in this isolated checkout. Parallel outputs are unavailable until merge. Use the shared contracts now. Do not retry this read or create unassigned files.';
      }
      if(outputs.size && e.code==='ENOENT' && ['create_directory','edit_file','undo_edit'].includes(name))
        throw Error('Path absent. No edit was confirmed. Check the assigned path. For new assigned files use edit_file with empty before, which creates parent directories.');
      if(e.syscall && e.code) throw new Error('Workspace operation failed ('+e.code+')');
      throw e;
    }
  }
  // The desktop inspector uses the same policy without parsing model-facing text.
  // Reading a preview never counts as a model read for an edit.
  const preview = {
    async list(rel) {
      const dir = await resolve('role', rel);
      const visible = await Promise.all((await entries('role',rel)).map(async item => {
        if (item.isDirectory()) return item;
        const st = await fs.lstat(join(dir, item.name)).catch(() => null);
        return st?.isFile() && st.nlink===1 ? item : null;
      }));
      return visible.filter(Boolean);
    },
    text: async rel => (await read(await resolve('role', rel))).text,
    search: async query => (await search('role', query)).hits,
    resolve: rel => resolve('role', rel),
  };
  return {tools,call,preview};
}
