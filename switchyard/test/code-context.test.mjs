import test from 'node:test';
import assert from 'node:assert/strict';
import { linkSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { projectContext } from '../core/agent/code-context.mjs';

function fixture(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(),'sy-orientation-')));
  t.after(()=>rmSync(base,{recursive:true,force:true}));
  const cwd = join(base,'Synthetic Project');
  mkdirSync(cwd);
  const put = (name, content='') => {
    const path = join(cwd,name);
    mkdirSync(dirname(path),{recursive:true});
    writeFileSync(path,content);
    return path;
  };
  return {base,cwd,put};
}

test('Code detects an empty project and notices new HTML on the next pass',async t=>{
  const {cwd,put}=fixture(t);
  const empty = await projectContext({cwd});
  assert.equal(empty.web,false);
  assert.deepEqual(empty.entries,[]);
  assert.match(empty.text,/No visible project files/);
  assert.deepEqual(readdirSync(cwd),[]);
  put('dist/index.html','<h1>UNTRUSTED-HTML</h1>');
  put('index.html');
  put('public/plans.html');
  put('src/AGENTS.md','UNTRUSTED-INSTRUCTION');
  const site = await projectContext({cwd});
  assert.equal(site.web,true);
  assert.deepEqual(site.entries,['dist/index.html','index.html','public/plans.html']);
  assert.match(site.text,/src\/AGENTS.md/);
  assert.doesNotMatch(site.text,/UNTRUSTED/);
});

test('Code names existing conventions and design resources without copying project contents',async t=>{
  const {cwd,put} = fixture(t);
  put('package.json',JSON.stringify({
    name:'INTERNAL', description:'UNTRUSTED', packageManager:'pnpm@10.0.0+INTERNAL',
    scripts:{dev:'UNTRUSTED',build:'INTERNAL','test:e2e':'INTERNAL',deploy:'INTERNAL','UNTRUSTED':true},
    dependencies:{next:'UNTRUSTED','private-package':'INTERNAL',react:'INTERNAL'},
    devDependencies:{tailwindcss:'UNTRUSTED',typescript:'INTERNAL'},
  }));
  for(const path of ['AGENTS.md','README.md','yarn.lock','src/app/page.tsx','src/components/Header.tsx',
    'src/styles/tokens.css','src/assets/brand/mark.svg','public/fonts/Display Bold.woff2','test/web.test.js']) put(path,'UNTRUSTED');
  const result = await projectContext({cwd});
  assert.equal(result.web,true);
  assert.deepEqual(result.entries,[]);
  for (const expected of ['AGENTS.md','README.md','pnpm','next','react','tailwindcss','typescript',
    'dev','build','test:e2e','src/app/page.tsx','src/components/Header.tsx','src/styles/tokens.css',
    'src/assets/brand/mark.svg','public/fonts/Display Bold.woff2','test/web.test.js']) {
    assert.ok(result.text.includes('"'+expected+'"'),expected);
  }
  assert.doesNotMatch(result.text,/INTERNAL|UNTRUSTED|deploy|private-package|yarn|Synthetic Project/);
  assert.deepEqual(await projectContext({cwd}),result);
});

test('Code omits hidden, linked, sensitive and unrelated data and never follows a linked grant',async t=>{
  const {cwd,base,put}=fixture(t);
  const outside = join(base,'outside');
  mkdirSync(outside);
  writeFileSync(join(outside,'index.html'),'PRIVATE');
  writeFileSync(join(outside,'package.json'),JSON.stringify({dependencies:{astro:'1'}}));
  symlinkSync(outside,join(cwd,'public'),process.platform==='win32'?'junction':'dir');
  linkSync(join(outside,'index.html'),join(cwd,'index.html'));
  linkSync(join(outside,'package.json'),join(cwd,'package.json'));
  for (const name of ['.env','credentials.js','password.ts','private.html','api-key.txt','service-account.js',
    '.ssh/README.md','node_modules/index.html','assets/secrets.svg','archive/index.html','dist/secret.html',
    'src/.config.ts','src/abcdefghijklmnopqrstuvwxyz1234567890.png']) put(name,'PRIVATE');
  const {text,entries,web} = await projectContext({cwd});
  assert.equal(web,false);
  assert.deepEqual(entries,[]);
  assert.doesNotMatch(text,/PRIVATE|astro|assets\/secrets|index\.html|package\.json|public|archive|password|credential|secret|private|service-account|abcdef|\.config|README|\.env/);
  await assert.rejects(projectContext({cwd:join(cwd,'public')}),/selected project/);
});

test('Code tolerates invalid metadata, bounds inventory size and honors cancellation',async t=>{
  const {cwd,put}=fixture(t);
  put('package.json','{"UNTRUSTED":');
  put('pnpm-lock.yaml','UNTRUSTED');
  put('src/assets/brand/logo.svg');
  for(let i=0;i<75;i++) {
    put('assets/banner'+i+'.png');
    put('pages/section'+i+'.html');
    put('src/styles/page'+i+'.css');
  }
  const result = await projectContext({cwd});
  assert.match(result.text,/Package metadata unavailable/);
  assert.match(result.text,/pnpm/);
  assert.match(result.text,/src\/assets\/brand\/logo\.svg/);
  assert.doesNotMatch(result.text,/UNTRUSTED/);
  assert.ok(result.text.length<4000);
  assert.equal(result.entries.length,8);
  const stop = new AbortController();
  const pending = projectContext({cwd,signal:stop.signal});
  stop.abort(new Error('Stopped'));
  await assert.rejects(pending,/Stopped/);
  await assert.rejects(projectContext({cwd,signal:stop.signal}),/Stopped/);
});

test('JSX and a React dependency distinguish a web project from an Expo project',async t=>{
  const {cwd,put} = fixture(t);
  put('src/App.tsx');
  put('package.json',JSON.stringify({dependencies:{react:'*','react-native':'*',expo:'*'}}));
  assert.equal((await projectContext({cwd})).web,false);
  put('package.json',JSON.stringify({dependencies:{react:'*'}}));
  assert.equal((await projectContext({cwd})).web,true);
});
