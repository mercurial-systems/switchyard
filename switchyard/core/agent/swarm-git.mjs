// All branches, indexes, merges and test output belong to a disposable repo.
// The only write to the original checkout is one non-rejecting git apply.
import {maxAsset,validArtwork} from './studio-assets.mjs';
import {constants} from 'node:fs';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {createRequire} from 'node:module';
import * as nodeFs from 'node:fs/promises';
import {join, resolve, basename, posix} from 'node:path';
import {tmpdir} from 'node:os';
import {renderChange} from './swarm-visual.mjs';
import {captureSite} from './site-preview.mjs';
import {codeCommands} from './code-command.mjs';
import {blocked} from './tools.mjs';
import {projectChecks,mergedChecks,combinedChecks} from './code-verify.mjs';


// Electron mounts .asar files as directories. A checkout must copy and remove
// them as ordinary bytes, without changing process.noAsar for the running app.
const disk=process.versions.electron ? createRequire(import.meta.url)('original-fs').promises : nodeFs;
const {mkdtemp,mkdir,rm,lstat,realpath,copyFile,cp,readFile,statfs,writeFile,rename}=disk;

const MiB=1024*1024;
const exec = promisify(execFile);
const paths = s => s.split('\0').filter(Boolean);
export const safeFile = p => typeof p==='string' && p.length<=512 &&
  p.split('/').every(s=>!blocked(s) && s!=='.' && s!=='..') && !p.includes('\ufffd');

export async function withRepository(root, signal, PATH, work) {
  const dir=await mkdtemp(join(tmpdir(),'switchyard-swarm-'));
  const repo=join(dir,'integration');
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^GIT_/i.test(k)));
  env.LC_ALL='C';
  env.PATH=PATH || process.env.PATH;
  env.GIT_CONFIG_NOSYSTEM='1';
  env.GIT_CONFIG_GLOBAL=join(dir,'empty-config');
  let checkoutTimeout=60000;
  const flags=['-c','core.hooksPath='+join(dir,'no-hooks'),
    '-c','user.name=Switchyard','-c','user.email=swarm@localhost'];
  // File lists scale with the workspace. Decode NUL-delimited names as Git
  // emits them, keeping only validated paths instead of buffering stdout.
  const inventoryFiles=async (cwd,...args)=>{
    signal.throwIfAborted();
    const child=spawn('git',[...flags,...args],{cwd,env,signal,stdio:['ignore','pipe','ignore']});
    const files=[];
    let tail='';
    child.stdout.setEncoding('utf8');
    await new Promise((ok,fail)=>{
      child.once('error',fail);
      child.stdout.once('error',fail);
      child.stdout.on('data',chunk=>{
        const names=(tail+chunk).split('\0');
        tail=names.pop();
        for(const name of names) if(safeFile(name)) files.push(name);
      });
      child.once('close',code=>code===0 && !tail ? ok() : fail(Error('Could not list the project files.')));
    });
    signal.throwIfAborted();
    return files;
  };
  const git=async (cwd,...args)=>{
    signal.throwIfAborted();
    // Only replay idempotent operations. A timed out commit, merge, apply or
    // worktree creation may already have taken effect.
    const op=args[0]==='-c' ? args[2] : args[0];
    const stage=op==='add' && cwd!==root;
    const retryable=stage || ['diff','ls-files','status','rev-parse','show','cat-file'].includes(op);
    const timeout=stage || op==='worktree' ? checkoutTimeout : 60000;
    try {
      for(let attempt=0;;attempt++) {
        signal.throwIfAborted();
        try {
          const tuning=stage && attempt ? ['-c','core.looseCompression=1','-c','core.bigFileThreshold=16m'] : [];
          return (await exec('git',[...flags,...tuning,...args],
            {cwd,env,signal,maxBuffer:12*1024*1024,timeout:timeout*4**attempt})).stdout;
        } catch(error) {
          signal.throwIfAborted();
          if(!retryable || attempt>=2 || !error.killed || error.code==='ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw error;
        }
      }
    } catch (error) {
      signal.throwIfAborted();
      if(error.code==='ENOENT') throw Error('Install Git to use Swarm. Your project does not need a repository.');
      if(args[0]==='rev-parse' && args[1]==='--show-prefix' && error.code===128 &&
          error.stderr?.startsWith('fatal: not a git repository')) return null;
      if(args[0]==='rev-parse' && args[1]==='--verify' && error.code===1) return null;
      // --check writes diagnostics to stdout, including the offending source
      // lines. Never expose those lines. Recheck whitespace-only failures with
      // the whitespace rules disabled, retaining Git's conflict marker check.
      if(args[0]==='diff' && args.includes('--check') && error.code===2 && !error.stderr && error.stdout) {
        try {
          await git(cwd,'-c','core.whitespace=-blank-at-eol,-blank-at-eof,-space-before-tab',...args);
          return 'Whitespace warnings on added lines. Original spacing preserved.';
        } catch { signal.throwIfAborted(); }
        const where=String(error.stdout).match(/^([^\n]+?:\d+): leftover conflict marker/m)?.[1];
        throw Error(where ? 'Unresolved conflict marker in '+where.slice(0,240) : 'Git patch check failed. Inspect the changed lines for conflicts.');
      }
      const reason=error.killed?'timed out':error.code==='ERR_CHILD_PROCESS_STDIO_MAXBUFFER'?'output exceeded 12 MiB':'exit '+(error.code??error.signal??'unknown');
      throw Error('Swarm Git '+op+' failed ('+reason+'). '+String(error.stderr || '').slice(0,400));
    }
  };
  const head=cwd=>git(cwd,'rev-parse','HEAD').then(s=>s.trim());
  const clean=async cwd=>{
    if ((await git(cwd,'status','--porcelain','-uall')).length)
      throw Error('Swarm needs a clean Git project. Save your changes first.');
    return head(cwd);
  };
  try {
    root=await realpath(root);
    const identity=await lstat(root);
    async function kind() {
      const prefix=await git(root,'rev-parse','--show-prefix');
      if(prefix===null) {
        const marker=await lstat(join(root,'.git')).catch(e=>{if(e.code!=='ENOENT') throw e;});
        if(marker) throw Error('Cannot read this project’s Git metadata.');
        return 'plain';
      }
      if(prefix!=='\n' && prefix!=='') return 'nested';
      return await git(root,'rev-parse','--verify','--quiet','HEAD') ? 'committed' : 'unborn';
    }
    const mode=await kind();
    const original=mode==='committed' ? await clean(root) : null;
    await mkdir(repo);
    await git(repo,'init','-q');
    // A separate empty index lets Git honor .gitignore without initializing the
    // selected folder, changing its index, or depending on the integration HEAD.
    const inventory=join(dir,'inventory');
    if(!original) await git(dir,'init','-q',inventory);
    const scoped=['--git-dir='+join(inventory,'.git'),'--work-tree='+root];
    async function list() {
      if(mode==='nested') {
        // Keep the imported app as the boundary. Ask the parent index for
        // relative names and ignore rules, but snapshot the actual working files.
        const names=(...options)=>inventoryFiles(root,'ls-files','-z',...options,'--','.');
        const tracked=new Set(await names('--cached'));
        for(const file of await names('--deleted')) tracked.delete(file);
        for(const file of await names('--others','--exclude-standard','--exclude=node_modules/',
          '--exclude=.venv/','--exclude=dist/','--exclude=coverage/')) tracked.add(file);
        return [...tracked];
      }
      const files=original ? await inventoryFiles(root,'ls-files','-z') :
        await inventoryFiles(root,...scoped,
          'ls-files','--others','--exclude-standard','-z','--exclude=node_modules/',
          '--exclude=.venv/','--exclude=.git/','--exclude=dist/','--exclude=coverage/');
      if(original) return files;
      // Cargo marks its generated target directory as a cache. Keep unrelated
      // target folders and all tracked files, including assets, in the snapshot.
      const caches=new Set(files.filter(f=>/(^|\/)target\/CACHEDIR\.TAG$/.test(f))
        .map(f=>f.slice(0,-"CACHEDIR.TAG".length)));
      return caches.size ? files.filter(f=>!f.split("/").some((part,i,parts)=>
        part==="target" && caches.has(parts.slice(0,i+1).join("/")+"/"))) : files;
    }
    const tracked=await list();
    const stamps=new Map();
    const stamp=async file=>{
      const st=await lstat(join(root,file),{bigint:true});
      return [st.dev,st.ino,st.size,st.mtimeNs,st.ctimeNs].join(':');
    };
    // Size the checkout against free space without buffering assets in JS.
    let bytes=0;
    const sizes=[];
    for(let i=0;i<tracked.length;i+=32) {
      signal.throwIfAborted();
      const stats=await Promise.all(tracked.slice(i,i+32).map(async file=>{
        const from=join(root,file), stat=await lstat(from,{bigint:true});
        if(!stat.isFile() || await realpath(from)!==from) throw Error('Swarm requires regular files without links or submodules.');
        if(!original) stamps.set(file,[stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join(':'));
        return Number(stat.size);
      }));
      sizes.push(...stats);
      for(const size of stats) bytes+=size;
    }
    const available=async()=>{
      const space=await statfs(dir);
      return space.bavail*space.bsize;
    };
    const free=await available();
    const gib=n=>(n/1024**3).toFixed(1)+' GiB';
    if(free<bytes*2) throw Error('Insufficient temporary space for the snapshot. The project folder “'+basename(root)+'” contains '+gib(bytes)+' of files. '+gib(free)+' is free. Choose the app folder or free disk space.');
    const lanes=bytes>512*MiB?4:32;
    for(let i=0;i<tracked.length;i+=lanes) {
      signal.throwIfAborted();
      const copies=await Promise.allSettled(tracked.slice(i,i+lanes).map(async (file,k)=>{
        const from=join(root,file), to=join(repo,file);
        await mkdir(resolve(to,'..'),{recursive:true});
        if(await realpath(from)!==from) throw Error('Project changed during Swarm. No patch applied.');
        await copyFile(from,to,constants.COPYFILE_FICLONE);
        if((await lstat(to)).size!==sizes[i+k]) throw Error('Project changed during Swarm. No patch applied.');
      }));
      for(const c of copies) if(c.status==='rejected') throw c.reason;
    }
    if(bytes>512*MiB) {
      // Allow sustained disk I/O on large projects while preserving Stop.
      checkoutTimeout=0; // No wall-clock cutoff for large copies. The abort signal remains active.
      await git(repo,'config','core.bigFileThreshold','16m');
      await git(repo,'config','core.looseCompression','1');
      await git(repo,'config','gc.auto','0');
    }
    await git(repo,'add','-f','--','.');
    await git(repo,'commit','--allow-empty','-qm','Snapshot');
    const base=await head(repo);
    const scripts=tracked.includes('package.json') ? JSON.parse(await readFile(join(repo,'package.json'),'utf8')).scripts : {};
    const trackedSet=new Set(tracked);
    // A worker can create a Cargo cache after inventory. Ignore it only in
    // this checkout, without hiding edits to tracked files or sibling sources.
    const cargoRoots=new Set(['',...tracked.filter(f=>f.endsWith('/Cargo.toml'))
      .map(f=>f.slice(0,-'Cargo.toml'.length))]);
    async function stage(cwd) {
      const patterns=[];
      for(const prefix of cargoRoots) {
        const cache=prefix+'target';
        if(!await lstat(join(cwd,cache,'CACHEDIR.TAG')).then(s=>s.isFile(),e=>{
          if(e.code==='ENOENT' || e.code==='ENOTDIR') return false;
          throw e;
        })) continue;
        patterns.push('/'+cache.replace(/[\\*?\[\]]/g,'\\$&')+'/');
      }
      if(!patterns.length) return git(cwd,'add','-A');
      const excludes=join(dir,basename(cwd)+'.excludes');
      await writeFile(excludes,patterns.join('\n')+'\n');
      return git(cwd,'-c','core.excludesFile='+excludes,'add','-A');
    }
    const initialPaths=new Set(tracked.map(f=>f.normalize().toLowerCase()));
    const plan=projectChecks(scripts,tracked);
    const modules=join(root,'node_modules');
    const hasDeps=(await lstat(modules).catch(()=>null))?.isDirectory();
    const diskSlots=Math.floor(await available()/Math.max(bytes*2,MiB));
    if(diskSlots<1) throw Error('Insufficient temporary space for worker checkouts.');
    let serial=0;
    const changed=async (cwd,start)=>paths(await git(cwd,'diff','--cached','--no-renames','--name-only','-z',start));
    async function validate(cwd,start,allowed,staged) {
      const files=staged??await changed(cwd,start);
      for(const file of files) if(!safeFile(file)||!allowed.includes(file)) throw Error('Edit outside assignment: '+file);
      const raw=await git(cwd,'diff','--cached','--raw','--no-renames',start);
      if(/^:\d+ (?!100644|100755|000000)/m.test(raw)) throw Error('Unsupported file mode.');
      const stats=paths(await git(cwd,'diff','--cached','--no-renames','--numstat','-z',start));
      let total=0;
      for(const stat of stats){
        const file=stat.split('\t').slice(2).join('\t');
        if(!stat.startsWith('-\t-')&&!file.endsWith('.png'))continue;
        const reject=()=>{throw Error('Binary edits require a new, valid PNG artwork file.')};
        if(!file.endsWith('.png')||initialPaths.has(file.normalize().toLowerCase()))reject();
        const row=await git(cwd,'--literal-pathspecs','ls-files','--stage','-z','--',file);
        if(!row)continue; // removal of a generated asset in a later candidate
        const oid=/^100644 ([a-f0-9]+) 0\t/.exec(row)?.[1];
        if(!oid)reject();
        const size=Number(await git(cwd,'cat-file','-s',oid));
        if(!size||size>maxAsset||(total+=size)>4*maxAsset)reject();
        const {stdout}=await exec('git',[...flags,'cat-file','blob',oid],{cwd,env,signal,timeout:10000,maxBuffer:maxAsset,encoding:'buffer'});
        if(!(await validArtwork(stdout)))reject();
      }
      await git(cwd,'diff','--cached','--check',start);
      return files;
    }
    // Git enumerates the shared worktrees directory during add/remove.
    // Serialize registry changes only. Agents keep running concurrently.
    let registry=Promise.resolve();
    function worktree(...args) {
      const op=registry.then(()=>git(repo,'worktree',...args));
      registry=op.catch(()=>{});
      return op;
    }
    // Inspect the staged tree, never follow a worker-controlled filesystem path.
    // A new supporting file needs evidence from an assigned edit, including
    // transitive imports. Existing files and other workers' outputs stay private.
    async function reconcile(cwd,start,files,scope,staged) {
      const extra=staged.filter(f=>!files.includes(f));
      if(!extra.length) return [];
      const reject=file=>{throw Object.assign(Error('Edit outside assignment: '+file),{code:'SWARM_SCOPE'});};
      if(extra.length>16) reject(extra[0]);
      const added=new Set(paths(await git(cwd,'diff','--cached','--diff-filter=A','--no-renames','--name-only','-z',start)));
      const sources=staged.filter(f=>files.includes(f));
      const key=f=>f.normalize().toLowerCase();
      const reserved=new Set(scope.claimed);
      const pending=new Set(extra);
      for(const f of extra) {
        if(!safeFile(f) || !added.has(f) || initialPaths.has(key(f)) || reserved.has(key(f)) ||
           /(?:^|\/)(?:\.|dist\/|build\/|coverage\/|target\/)|[*?]|(?:secret|credential|private[-_]?key)|\.(?:crt|der|db|sqlite|log|bak|keystore)$/i.test(f)) reject(f);
        reserved.add(key(f));
        const entry=await git(cwd,'--literal-pathspecs','ls-files','--stage','-z','--',f);
        if(!entry.startsWith('100644 ') || Number(await git(cwd,'cat-file','-s',':'+f))>512*1024) reject(f);
      }
      await validate(cwd,start,[...files,...extra]);
      // Follow quoted paths and conventional sibling variants such as
      // config.shared.json, widget.test.ts and widget.module.css.
      for(const src of sources) {
        if(!pending.size) break;
        const dir=posix.dirname(src), stem=posix.basename(src).split('.')[0];
        const text=await git(cwd,'show',':'+src).catch(()=>'');
        const refs=new Set();
        for(const m of text.matchAll(/["'\x60]([^"'\x60\r\n]{1,512})["'\x60]/g)) {
          refs.add(posix.join(dir,m[1]));
          refs.add(m[1]);
        }
        for(const f of pending) {
          const suffix=posix.extname(f);
          const sibling=dir===posix.dirname(f) && stem.length>=2 && posix.basename(f).startsWith(stem+'.') &&
            (suffix===posix.extname(src) || /\.(?:css|scss|less)$/.test(suffix));
          if(sibling || refs.has(f) || (suffix && refs.has(f.slice(0,-suffix.length)))) {
            pending.delete(f);
            sources.push(f);
          }
        }
      }
      if(pending.size) {
        // A separate read-only reviewer must explicitly justify every remaining
        // path. Never silently widen ownership based on the author’s report.
        const tree=await git(cwd,'write-tree');
        const decision=await scope.review([...pending],cwd);
        if(await head(cwd)!==start || await git(cwd,'write-tree')!==tree || await git(cwd,'diff','--name-only')) reject(extra[0]);
        if(!decision.approved) {
          if(!decision.reason || !scope.revise) reject([...pending][0]);
          await scope.revise([...pending],decision.reason,cwd);
          if(await head(cwd)!==start) throw Error('Agent changed Git history.');
          await stage(cwd);
          let after=await changed(cwd,start);
          if(after.some(f=>!staged.includes(f))) reject([...pending][0]);
          // A resolver cannot undo a different worker's edits. Only discard
          // explicitly rejected new files in this disposable worktree. Never
          // touch a pre-existing path, another owner's output or the project.
          const rejected=after.filter(f=>pending.has(f));
          if(rejected.length){
            await validate(cwd,start,staged,after);
            await git(cwd,'--literal-pathspecs','restore','--source='+start,'--staged','--worktree','--',...rejected);
            after=await changed(cwd,start);
          }
          if(!after.some(f=>files.includes(f)) || after.some(f=>pending.has(f) || !staged.includes(f))) reject([...pending][0]);
          return reconcile(cwd,start,files,{...scope,revise:null},after);
        }
      }
      // Concurrent checkouts can discover the same path while awaiting review.
      for(const f of extra) if(scope.claimed.has(key(f))) reject(f);
      for(const f of extra) scope.claimed.add(key(f));
      return extra;
    }
    // Drafts never enter the integration tree. Restore only into the same
    // worker's isolated checkout after the parent snapshot passed drift checks.
    async function saveDraft(cwd,start,files,path) {
      const selected=(await changed(cwd,start)).filter(f=>files.includes(f)&&safeFile(f));
      if(!selected.length) return;
      const args=['--literal-pathspecs','diff','--cached','--no-ext-diff','--no-renames'];
      const raw=await git(cwd,...args,'--raw',start,'--',...selected);
      if(/^:\d+ (?!100644|100755|000000)/m.test(raw)) return;
      if(/^-\t-/m.test(await git(cwd,...args,'--numstat',start,'--',...selected))){
        try{await validate(cwd,start,files)}catch{return}
      }
      const patch=await git(cwd,...args,'--binary',start,'--',...selected);
      if(!patch || patch.includes('\ufffd')) return;
      await writeFile(path+'.tmp',patch,{mode:0o600});
      await rename(path+'.tmp',path);
      return true;
    }
    async function isolate(files,run,scope) {
      const cwd=join(dir,'agent-'+(++serial)), start=scope?.from??await head(repo);
      await worktree('add','-q','--detach',cwd,start);
      try {
        // Only in a disposable challenger tree. Keep all supplied assets and
        // existing interfaces. Diff against integration so only the winner applies.
        let generated=[];
        if(scope?.freshDesign && scope.strict && !scope.from && files.includes('index.html') &&
           files.every(f=>safeFile(f) && !trackedSet.has(f))){
          generated=paths(await git(cwd,'--literal-pathspecs','ls-files','-z','--',...files));
          if(generated.length)await git(cwd,'--literal-pathspecs','rm','-q','--',...generated);
        }
        let restored=false;
        if(scope?.draft && (await lstat(scope.draft).catch(()=>null))?.isFile()) {
          const compatible=await git(cwd,'apply','--check','--index',scope.draft).then(()=>true,()=>false);
          if(compatible) {
            await git(cwd,'apply','--index',scope.draft);
            await validate(cwd,start,files);
            restored=true;
          }
        }
        let result;
        try {
          const present=scope && files.length ? new Set((await git(cwd,'--literal-pathspecs','ls-files','-z','--',...files)).split('\0')) : new Set();
          result=await run(cwd,restored,files.filter(path=>!present.has(path)));
          for(const file of generated)if(!scope.optional?.includes(file) && !(await lstat(join(cwd,file)).catch(()=>null))?.isFile())
            return {result,files:[]};
        }
        catch(error) {
          // The disposable checkout is removed below even on a provider failure.
          // Keep only assigned text edits. Never merge an interrupted worker.
          if(scope?.draft && !signal.aborted && error instanceof Error) {
            try {
              if(await head(cwd)===start) {
                await stage(cwd);
                if(await saveDraft(cwd,start,files,scope.draft))
                  error.message+=' Assigned edits saved privately as an unverified draft.';
              }
            } catch { error.message+=' Could not save the worker draft.'; }
          }
          throw error;
        }
        if(await head(cwd)!==start) throw Error('Agent changed Git history.');
        await stage(cwd);
        let extra=[];
        let staged=await changed(cwd,start);
        // Split mixed patches only in the disposable checkout. Restore both
        // index and worktree before any reviewer/reviser can stage files again.
        // A foreign-only patch is never evidence of completing an assignment.
        if(scope && staged.some(f=>files.includes(f))) {
          const foreign=staged.filter(f=>!files.includes(f) && scope.owned.has(f) && safeFile(f));
          if(foreign.length) {
            await git(cwd,'--literal-pathspecs','restore','--source='+start,'--staged','--worktree','--',...foreign);
            staged=await changed(cwd,start);
            result='Excluded edits owned by other assignments. Verify the integrated versions of '+JSON.stringify(foreign)+'.\n'+result;
          }
        }
        const expand=scope && staged.some(f=>!files.includes(f));
        if(expand && scope.strict) throw Error('Design edited files outside its assignment.');
        if(expand) {
          try {extra=await reconcile(cwd,start,files,scope,staged);}
          catch(error) {
            if(scope.draft && !signal.aborted && await head(cwd)===start) {
              try {
                if(await saveDraft(cwd,start,files,scope.draft)) error.message+=' Assigned edits saved privately as an unverified draft.';
              } catch { error.message+=' Could not save the worker draft.'; }
            }
            throw error;
          }
        }
        const edits=await validate(cwd,start,[...files,...extra],expand ? undefined : staged);
        if(!edits.length) return {result,edits};
        await git(cwd,'commit','-qm','Swarm assignment');
        return {result,edits,extra,commit:await head(cwd)};
      } finally {
        if(!signal.aborted) await worktree('remove','--force',cwd);
      }
    }
    async function merge({commit,edits},resolveConflict) {
      if(!commit) return;
      const start=await clean(repo);
      try { await git(repo,'merge','--no-ff','--no-edit',commit); }
      catch(error) {
        const conflicts=paths(await git(repo,'diff','--name-only','--diff-filter=U','-z'));
        if(!conflicts.length || !resolveConflict || conflicts.some(f=>!edits.includes(f))) throw error;
        await resolveConflict(repo,conflicts);
        if(await head(repo)!==start) throw Error('Resolver changed Git history.');
        await stage(repo);
        await validate(repo,start,edits);
        await git(repo,'commit','-qm','Resolve swarm conflict');
      }
      await validate(repo,start,edits);
    }
    // Generate only for a new manifest and a new placeholder. Never unfreeze
    // an existing project. Resolve away from repository configuration and code.
    async function completeLock(confirm) {
      if(!confirm || trackedSet.has('package.json') || trackedSet.has('bun.lock'))return false;
      let pkg,lock;
      try {
        pkg=JSON.parse(await readFile(join(repo,'package.json'),'utf8'));
        lock=JSON.parse(await readFile(join(repo,'bun.lock'),'utf8'));
      } catch {return false;}
      if(!lock?.packages || Object.keys(lock.packages).length || pkg.workspaces || pkg.overrides || pkg.resolutions || pkg.patchedDependencies)return false;
      const entries=['dependencies','devDependencies','optionalDependencies','peerDependencies'].flatMap(k=>Object.entries(pkg[k]??{}));
      if(!entries.length || entries.some(([k,v])=>! /^(?:@[\w.-]+\/)?[\w-][\w.-]*$/.test(k) ||
        typeof v!=='string'||! /^[~^]?\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(v)))return false;
      if(!await confirm('resolve'))throw Object.assign(Error('Dependency resolution canceled.'),{code:'CHECK_UNAVAILABLE'});
      const cwd=await mkdtemp(join(dir,'lock-'));
      try {
        await copyFile(join(repo,'package.json'),join(cwd,'package.json'));
        await codeCommands({cwd,signal,PATH:env.PATH}).call('run_command',{command:'bun install --lockfile-only --ignore-scripts'});
        const file=join(cwd,'bun.lock');
        const st=await lstat(file);
        if(!st.isFile()||!st.size||st.size>2*1024*1024)throw Error();
        await copyFile(file,join(repo,'bun.lock'));
        await git(repo,'add','--','bun.lock');
        await git(repo,'commit','-qm','Resolve new project dependencies','--','bun.lock');
        return true;
      } catch {
        signal.throwIfAborted();
        throw Object.assign(Error('Bun could not generate a lockfile for the new project. Check the package versions and network.'),{code:'CHECK_UNAVAILABLE'});
      }
    }
    let verified;
    async function checks(confirmDependencies,preview,checkWebsite) {
      const before=await clean(repo);
      const tree=(await git(repo,'rev-parse','HEAD^{tree}')).trim();
      if(verified?.tree===tree && verified.preview===preview && verified.checkWebsite===checkWebsite) return verified.result;
      const result=runChecks(before,confirmDependencies,preview,checkWebsite,repo);
      verified={tree,preview,result,checkWebsite};
      try {return await result;}
      catch(error) {if(verified?.result===result) verified=undefined; throw error;}
    }
    async function renderDesign(commit,checkWebsite,confirmDependencies){
      const cwd=join(dir,'candidate-'+(++serial));
      await worktree('add','-q','--detach',cwd,commit);
      try {return (await runChecks(commit,confirmDependencies,false,checkWebsite,cwd,true)).visual;}
      finally {if(!signal.aborted)await worktree('remove','--force',cwd);}
    }
    async function runChecks(before,confirmDependencies,preview,checkWebsite,repo,designOnly=false) {
      const warnings=await git(repo,'diff','--check',base,'HEAD');
      const files=await inventoryFiles(repo,'ls-files','-z');
      // The baseline can be empty. Inspect the merged manifest on every round,
      // including resumed runs, retaining mandatory checks from the baseline.
      const current=files.includes('package.json') ? JSON.parse(await readFile(join(repo,'package.json'),'utf8'))?.scripts : {};
      const labels=mergedChecks(plan,current,files.filter(f=>!trackedSet.has(f)));
      if(files.includes('Cargo.toml') && files.includes('Cargo.lock')) labels.push('cargo check');
      const visual=async (cwd,built=false)=>{
        if (!checkWebsite) return;
        const changed=await inventoryFiles(repo,'diff','--name-only','--diff-filter=ACMR','-z',base,'HEAD');
        return renderChange({checkWebsite,cwd,files,changed,built,signal});
      };
      if(designOnly)labels.splice(0,labels.length,...labels.filter(label=>label==='vite build'));
      if(!labels.length) return {visual:await visual(repo),command:'git diff --check',report:'Patch checks only. No recognized project checks.'+(warnings?' '+warnings:'')};
      // Test in a separate checkout. Generated output cannot enter the patch.
      const cwd=join(dir,'checks-'+(++serial));
      await worktree('add','-q','--detach',cwd,before);
      try {
        if(hasDeps && labels.some(label=>label!=='cargo check')) {
          await cp(modules,join(cwd,'node_modules'),{recursive:true,filter:async path=>{
            signal.throwIfAborted();
            if(path===modules) return true;
            const st=await lstat(path);
            return (st.isFile()||st.isDirectory()) && !blocked(basename(path));
          }});
        }
        const report=await combinedChecks({cwd,signal,PATH:env.PATH,plan:labels,files,confirmDependencies});
        if(await head(cwd)!==before || await git(cwd,'diff','--name-only',before))
          throw Error('Tests changed tracked files.');
        let site;
        if(preview && labels.includes('vite build') && !files.some(p=>p.startsWith('dist/'))) {
          site=await captureSite(join(cwd,'dist'),signal).catch(()=>null);
          signal.throwIfAborted();
        }
        const built=labels.includes('vite build') && !files.some(p=>p.startsWith('dist/'));
        return {site,visual:await visual(built?cwd:repo,built),command:'git diff --check',report:warnings?report+' '+warnings:report};
      } finally {
        if(!signal.aborted) await worktree('remove','--force',cwd);
      }
    }
    async function publish(allowed,guard) {
      const files=await validate(repo,base,allowed);
      if(!files.length) throw Error('No changes to apply.');
      const patch=join(dir,'combined.patch');
      await git(repo,'diff','--binary','--no-renames','--no-ext-diff','--output='+patch,base,'HEAD');
      const current=await lstat(root);
      const drift=()=>Error('Project changed during Swarm. No patch applied.');
      if(identity.dev!==current.dev || identity.ino!==current.ino || await kind()!==mode) throw drift();
      if(original) {
        if(await clean(root)!==original) throw drift();
      } else {
        const names=await list();
        if(names.length!==stamps.size) throw drift();
        for(let i=0;i<names.length;i+=32) {
          signal.throwIfAborted();
          const batch=names.slice(i,i+32);
          const currentStamps=await Promise.all(batch.map(stamp));
          if(batch.some((file,k)=>!stamps.has(file)||stamps.get(file)!==currentStamps[k])) throw drift();
        }
      }
      // git apply from a subdirectory can silently skip unprefixed paths.
      // Use the disposable Git metadata and an explicit app-relative work tree.
      const apply=mode==='nested' ? [...scoped,'apply'] : ['apply'];
      await git(root,...apply,'--check',patch);
      guard();
      await git(root,...apply,patch);
      return files;
    }
    const summary=async()=>(await git(repo,'diff','--stat',base,'HEAD')).slice(0,1600);
    // The direct read-only loop has file tools but no shell for git diff.
    async function excerpt() {
      const patch=await git(repo,'diff','--no-ext-diff','--no-renames',base,'HEAD').catch(error=>{
        if(!error.message.includes('output exceeded 12 MiB')) throw error;
        return summary().then(stat=>stat+'\nLarge diff. Inspect the changed files directly.');
      });
      return patch.length<=6000 ? patch : await summary()+'\nPartial diff. Inspect changed files directly.\n'+patch.slice(0,5000);
    }
    // Only committed, scope-validated integration changes cross a restart.
    // Write a generation before switching the manifest so a crash cannot pair
    // the previous task list with a newer patch.
    const fingerprint=await git(repo,'rev-parse','HEAD^{tree}');
    const origin=JSON.stringify([root,identity.dev,identity.ino,mode,original,fingerprint.trim()]);
    // Compare the base blobs for all reserved outputs, including unfinished
    // assignments. An unrelated edit need not discard independent work.
    let generation=0, baseline, baselineKey;
    async function reserved(data){
      const files=[...new Set([...data.allowed,...data.tasks.flatMap(t=>t.files)])].sort();
      if(!files.length||files.join("").length>60000)return null;
      const key=JSON.stringify(files);
      if(key!==baselineKey){
        baseline=await git(repo,"--literal-pathspecs","ls-tree","-z",base,"--",...files);
        baselineKey=key;
      }
      return baseline;
    }
    async function save(folder,data,metadataOnly=false) {
      await mkdir(folder,{recursive:true,mode:0o700});
      const slot=metadataOnly?generation:1-generation;
      if(!metadataOnly) {
      const patch=join(folder,'patch-'+slot);
      await git(repo,'diff','--binary','--no-renames','--no-ext-diff','--output='+patch+'.tmp',base,'HEAD');
      await rename(patch+'.tmp',patch);
      }
      const manifest=join(folder,'state.json');
      await writeFile(manifest+'.tmp',JSON.stringify({origin,slot,data,baseline:await reserved(data)}),{mode:0o600});
      await rename(manifest+'.tmp',manifest);
      generation=slot;
    }
    async function restore(folder) {
      const {origin:saved,slot,data,baseline:before}=JSON.parse(await readFile(join(folder,'state.json'),'utf8'));
      const conflict=()=>Object.assign(Error('Project changed since the saved Mega Cook run. Your work is saved. Restore the original files before continuing, or use a new session.'),{code:'CHECKPOINT_CONFLICT'});
      if(![0,1].includes(slot)) throw conflict();
      const patch=join(folder,'patch-'+slot);
      const size=(await lstat(patch)).size;
      const previous=JSON.parse(saved);
      const current=JSON.parse(origin);
      // A reboot can renumber the volume. Path, inode, mode and the exact
      // snapshot still have to match, so the device number alone is not drift.
      previous[1]=current[1];
      const drifted=JSON.stringify(previous)!==origin;
      if(drifted) {
        // Old manifests can only recover fully merged patches after drift.
        const done=new Set(data.reports.map(([id])=>id));
        if(!size || !data.tasks.length || !current.slice(0,4).every((v,i)=>v===previous[i]))throw conflict();
        if(typeof before==="string"){
          if(before!==await reserved(data))throw conflict();
        }else if(!data.tasks.every(t=>done.has(t.id)))throw conflict();
      }
      generation=slot;
      if(size) {
        try { await git(repo,'apply','--index',patch); }
        catch(error) { if(drifted && !signal.aborted) throw conflict(); throw error; }
        await validate(repo,base,data.allowed);
        if(drifted) {
          // Even a clean apply can hide an edit elsewhere in the same file.
          // Compare the complete diff including pre/post blob IDs and modes.
          const replay=join(dir,'replayed.patch');
          await git(repo,'diff','--cached','--binary','--no-renames','--no-ext-diff','--output='+replay,base);
          if(!(await readFile(replay)).equals(await readFile(patch))) throw conflict();
          delete data.outstanding;
        }
        await git(repo,'commit','-qm','Restore saved Swarm');
      }
      return data;
    }
    // Reuse the snapshot inventory. Only expose conventional entry points.
    const entrypoints=[];
    for(const path of tracked) {
      if(/^(?:(?:src|app|pages|web|client|public)\/){0,2}(?:package\.json|index\.html|(?:index|main|App|page|layout)\.[jt]sx?|(?:index|globals?|app|style|styles)\.css|Cargo\.toml|go\.mod|pyproject\.toml|README\.md)$/.test(path))
        entrypoints.push(path);
      if(entrypoints.length===24) break;
    }
    return await work({availableFile:f=>!initialPaths.has(f.normalize().toLowerCase()),integration:repo,completeLock,empty:tracked.length===0,entrypoints,save,restore,isolate,merge,checks,renderDesign,publish,base,diskSlots,summary,excerpt});
  } finally { await rm(dir,{recursive:true,force:true,maxRetries:3}); }
}
