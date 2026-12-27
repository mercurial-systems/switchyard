import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync,
  rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, parse } from 'node:path';
import { createProjects } from '../electron/code-projects.cjs';

function fixture(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(),'sy-code-projects-')));
  t.after(() => rmSync(base,{recursive:true,force:true}));
  const home=join(base,'North'), other=join(base,'South'), folder=join(base,'Project One'), userData=join(base,'data');
  for (const dir of [home,other,folder,userData]) mkdirSync(dir);
  const dialog = { showOpenDialog: async () => ({canceled:false,filePaths:[folder]}) };
  const projects = () => createProjects({userData,dialog});
  const ctx = { home };
  const put = (relative, content) => {
    const path=join(folder,relative);
    mkdirSync(dirname(path),{recursive:true});
    writeFileSync(path,content);
    return path;
  };
  const git = (...args) => execFileSync('git',args,{cwd:folder,encoding:'utf8',stdio:'pipe',env:{
    PATH:process.env.PATH, SystemRoot:process.env.SystemRoot, HOME:base, GIT_CONFIG_NOSYSTEM:'1',
    GIT_AUTHOR_NAME:'Test',GIT_AUTHOR_EMAIL:'test@example.org',GIT_COMMITTER_NAME:'Test',GIT_COMMITTER_EMAIL:'test@example.org',
  }});
  const open = async () => {
    const service=projects(), {id}=await service.pick(ctx,{});
    return (op,path,query) => service.inspect(ctx,op,{projectId:id,path,query});
  };
  return {projects,ctx,other,base,folder,userData,put,dialog,git,open};
}

test('the native picker grants one company a stable project, forget only revokes access',async t=>{
  const {projects,ctx,other,base,folder,userData,put,dialog}=fixture(t);
  const selected = put('test.js','let n = 1;');
  const service=projects();
  const first=await service.pick(ctx,{});
  assert.equal(first.name,'Project One');
  assert.equal(first.path,folder);
  assert.equal(await projects().pick(ctx,{}).then(item=>item.id),first.id);
  assert.deepEqual(await projects().list(ctx),[first]);
  assert.deepEqual(await projects().list({home:other}),[]);
  await assert.rejects(service.get({home:other},first.id),/Open a project/);
  await assert.rejects(service.inspect(ctx,'read',{projectId:folder,path:'test.js'}),/Open a project/);
  await service.forget(ctx,first.id);
  assert.deepEqual(await service.list(ctx),[]);
  await assert.rejects(service.get(ctx,first.id));
  assert.equal(readFileSync(selected,'utf8'),'let n = 1;');
  const again = await service.pick(ctx,{});
  assert.notEqual(again.id,first.id);
  dialog.showOpenDialog = async () => ({canceled:true,filePaths:[]});
  assert.equal(await service.pick(ctx,{}),null);
  for (const path of [parse(base).root, base, userData, join(base,'.ssh')]) {
    if(!existsSync(path))mkdirSync(path);
    dialog.showOpenDialog = async () => ({filePaths:[path]});
    await assert.rejects(service.pick(ctx,{}),/protected/);
  }
  assert.deepEqual(await service.list(ctx),[again]);
});

test('a stored grant does not follow symlinks or folder replacement',async t=>{
  const {projects,ctx,folder,other}=fixture(t);
  const service=projects(), {id}=await service.pick(ctx,{});
  renameSync(folder,folder+'-moved');
  symlinkSync(other,folder,process.platform==='win32'?'junction':'dir');
  await assert.rejects(service.get(ctx,id),/unavailable/);
  await assert.rejects(service.pick(ctx,{}), /link/);
  rmSync(folder);
  mkdirSync(folder);
  await assert.rejects(service.get(ctx,id),/unavailable/);
  assert.notEqual((await service.pick(ctx,{})).id,id);
});

test('file explorer and searches share the runtime’s access boundaries',async t=>{
  const {base,folder,put,open}=fixture(t);
  const inspect=await open();
  put('src/sample.js','// start\nconst amount = 5;\n');
  put('readme.md','hello\n');
  put('long.txt','test\n'.repeat(800));
  put('dense.txt','\n'.repeat(20000));
  put('binary',Buffer.from([0,1,2]));
  put('large','x'.repeat(512*1024+1));
  const secret=join(base,'outside');
  writeFileSync(secret,'amount = private');
  linkSync(secret,join(folder,'hard'));
  symlinkSync(base,join(folder,'escape'),process.platform==='win32'?'junction':'dir');
  const protectedFiles=['.env.local','.ssh/id_dsa','file.key','credentials.json','node_modules/key.js','.npmrc'];
  for(const file of protectedFiles)put(file,'amount = private');
  const tree=await inspect('tree');
  assert.deepEqual(tree[0],{name:'src',path:'src',directory:true});
  assert.ok(!tree.some(e=>e.name==='escape' || e.name==='hard' || e.name.startsWith('.') || e.name==='credentials.json'));
  assert.deepEqual(await inspect('tree','src'),[{name:'sample.js',path:'src/sample.js',directory:false}]);
  assert.deepEqual(await inspect('search','', 'amount'),[{path:'src/sample.js',line:2,text:'const amount = 5;'}]);
  assert.deepEqual(await inspect('read','long.txt'),{text:'test\n'.repeat(800),truncated:false});
  assert.equal((await inspect('search','','test')).length,80);
  assert.equal((await inspect('read','dense.txt')).truncated,true);
  for(const path of [...protectedFiles,'../outside',secret,'escape/outside','hard','large','binary','src/../readme.md']) {
    await assert.rejects(inspect('read',path),undefined,path);
  }
  await assert.rejects(inspect('tree','escape'));
  await assert.rejects(inspect('delete','readme.md'));
  assert.equal((await inspect('changes')).git,false);
});

test('Git review includes staged, working, untracked and deleted files, without refreshing the index',async t=>{
  const {folder,put,open,git}=fixture(t);
  const inspect=await open();
  git('init','-b','trunk');
  put('src/delete.txt','removed\n');
  put('src/revise file.txt','one\ntwo\nthree\n');
  put('.env','private\n');
  put('.gitignore','ignored.txt\n');
  git('add','.');
  assert.equal((await inspect('changes')).branch,'trunk');
  assert.match((await inspect('diff','src/delete.txt')).text,/--- \/dev\/null/);
  git('commit','-qm','Initial');
  rmSync(join(folder,'src/delete.txt'));
  put('src/revise file.txt','one\nnew\nthree\n');
  put('src/staged.js','const z = true;\n');
  git('add','src/staged.js');
  put('ignored.txt','not shown');
  put('new.txt','new contents');
  put('.env','updated private\n');
  const index=join(folder,'.git/index');
  const original=readFileSync(index), mtime=statSync(index).mtimeMs;
  const result=await inspect('changes');
  assert.equal(result.git,true);
  assert.equal(result.branch,'trunk');
  assert.deepEqual(Object.fromEntries(result.files.map(f=>[f.path,f.status])),{
    'src/delete.txt':'D','src/revise file.txt':'M','src/staged.js':'A','new.txt':'?',
  });
  assert.match((await inspect('diff','src/revise file.txt')).text,/@@ -1,3 \+1,3 @@\n one\n-two\n\+new\n three/);
  assert.match((await inspect('diff','src/delete.txt')).text,/\+\+\+ \/dev\/null\n@@ -1,1 \+0,0 @@\n-removed/);
  assert.match((await inspect('diff','src/staged.js')).text,/\+const z/);
  assert.match((await inspect('diff','new.txt')).text,/\+new contents\n\\ No newline/);
  await assert.rejects(inspect('diff','.env'));
  await assert.rejects(inspect('diff','../outside'));
  assert.deepEqual(readFileSync(index),original);
  assert.equal(statSync(index).mtimeMs,mtime);
});

test('status and diffs never run Git hooks, clean filters or external diff commands',async t=>{
  const {folder,put,git,open}=fixture(t);
  const inspect=await open();
  git('init','-b','main');
  put('notes.md','first\n');
  put('.gitattributes','*.md filter=review diff=review\n');
  git('add','.');
  git('commit','-qm','Seed');
  const trap='echo unexpectedly-invoked > hook-marker';
  git('config','filter.review.clean',trap);
  git('config','filter.review.required','true');
  git('config','diff.review.textconv',trap);
  git('config','diff.external',trap);
  git('config','core.fsmonitor',trap);
  chmodSync(put('.git/hooks/post-index-change','#!/bin/sh\n'+trap+'\n'),0o755);
  put('notes.md','other\n');
  assert.equal((await inspect('changes')).files[0].status,'M');
  assert.match((await inspect('diff','notes.md')).text,/-first\n\+other/);
  assert.equal(existsSync(join(folder,'hook-marker')),false);
});

test("import reuses a known project without another picker and isolates missing or protected locations",async t=>{
  const {projects,ctx,folder,dialog}=fixture(t);
  const service=projects();
  const known=await service.pick(ctx,{});
  dialog.showOpenDialog=()=>assert.fail("No Finder during import");
  const target=await service.importTarget(ctx,folder);
  assert.deepEqual(target.commit(),known);
  for(const path of [null,join(folder,"missing"),parse(folder).root]) {
    const fallback=await service.importTarget(ctx,path);
    assert.equal(fallback.path,null);
    const p=fallback.commit();
    assert.deepEqual(await service.get(ctx,p.id),p);
    assert.notEqual(p.path,folder);
  }
  renameSync(folder,folder+"-old");mkdirSync(folder);
  assert.throws(()=>target.commit(),/changed/);
});

test('home volume renumbering retains grants and continuity without trusting a replacement',async t=>{
  const {ctx,base,folder,other,userData,dialog}=fixture(t);
  const {createHash}=await import('node:crypto');
  const file=join(userData,'code',createHash('sha256').update(realpathSync(ctx.home)).digest('hex'),'projects.json');
  const initial=createProjects({userData,dialog,platform:'linux'});
  const first=await initial.pick(ctx,{});
  dialog.showOpenDialog=async()=>({filePaths:[other]});
  const second=await initial.pick(ctx,{});
  const items=JSON.parse(readFileSync(file,'utf8'));
  for(const row of items)row.identity='999999999:'+row.identity.split(':')[1];
  writeFileSync(file,JSON.stringify(items));
  const projects=createProjects({userData,dialog,platform:'darwin',homeRoot:base});
  assert.equal((await projects.get(ctx,first.id)).scopeDevice,'999999999');
  assert.equal((await projects.pick(ctx,{})).id,second.id);
  assert.equal((await projects.get(ctx,first.id)).path,folder);
  renameSync(folder,folder+'.old');
  mkdirSync(folder);
  await assert.rejects(projects.get(ctx,first.id),/unavailable/);
});
