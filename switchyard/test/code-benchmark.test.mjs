// Synthetic solutions calibrate the grader, not model quality. No provider calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync,linkSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {tasks} from '../scripts/bench/tasks.mjs';
import {evaluate} from '../scripts/bench/evaluate.mjs';

function fixture(t,id) {
  const task=tasks.find(x=>x.id===id);
  const base=mkdtempSync(join(tmpdir(),'sy-judge-'));
  t.after(()=>rmSync(base,{recursive:true,force:true}));
  const dir=join(base,id);
  mkdirSync(dir);
  const put=(name,bytes)=>writeFileSync(join(dir,name),bytes);
  for(const [name,bytes] of Object.entries(task.files)) put(name,bytes);
  return {base,dir,task,put,score:()=>evaluate(task,dir)};
}

function cli(args,env={}) {
  return spawnSync(process.execPath,['scripts/benchmark.mjs',...args],{
    cwd:join(import.meta.dirname,'..'),encoding:'utf8',timeout:30000,
    env:{...process.env,BENCH_ACP:'',BENCH_FULL_ACCESS:'',...env},
  });
}

test('Switchyard requires both an explicit Full access opt-in and an absolute ACP path before preparing files',t=>{
  const {base}=fixture(t,'csv-import');
  const target=join(base,'untouched');
  for(const env of [{BENCH_ACP:join(base,'missing')},{BENCH_FULL_ACCESS:'1'},{BENCH_FULL_ACCESS:'1',BENCH_ACP:'relative'}]){
    const child=cli(['switchyard',target,'csv-import'],env);
    assert.notEqual(child.status,0);
    assert.match(child.stderr,/BENCH_FULL_ACCESS=1.*BENCH_ACP/);
    assert.equal(existsSync(target),false);
  }
});

test('Grade records invalid submissions, continues to later tasks, and replaces reports without writing through links',t=>{
  const {base,dir}=fixture(t,'csv-import');
  rmSync(join(dir,'index.mjs'));
  const marker=join(base,'keep.txt');
  writeFileSync(marker,'original');
  linkSync(marker,join(base,'csv-import.grade.json'));
  const child=cli(['grade',base]);
  assert.equal(child.status,1,child.stderr);
  assert.equal(readFileSync(marker,'utf8'),'original');
  const rows=tasks.map(task=>JSON.parse(readFileSync(join(base,task.id+'.grade.json'),'utf8')));
  assert.equal(rows[0].stage,'grading');
  assert.ok(rows.every(row=>row.error && !row.complete));
  assert.deepEqual(child.stdout.trim().split('\n').map(s=>JSON.parse(s)),rows);
});

const csv=String.raw`
export function parse(text){
  const rows=[];
  let row=[],cell='',quoted=false,closed=false;
  text=text.replace(/^\uFEFF/,'');
  function field(){row.push(cell);cell='';closed=false;}
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(quoted){
      if(c!=='"')cell+=c;
      else if(text[i+1]==='"'){i++;cell+='"';}
      else {quoted=false;closed=true;}
    } else if(c===',')field();
    else if(c==='\n' || (c==='\r'&&text[i+1]==='\n')){
      if(c==='\r')i++;
      field();rows.push(row);row=[];
    } else if(closed)throw SyntaxError();
    else if(c==='"'){if(cell)throw SyntaxError();quoted=true;}
    else cell+=c;
  }
  if(quoted)throw SyntaxError();
  if(row.length||cell||closed){field();rows.push(row);}
  return rows;
}
`;

const cache=`
export function createCache(load,ttl,now=Date.now){
  const entries=new Map();
  return {
    get(key) {
      const hit=entries.get(key);
      if(hit && now()<hit.until)return hit.promise;
      const item={until:Infinity};
      item.promise=Promise.resolve().then(()=>load(key)).then(value=>{
        if(entries.get(key)===item)entries.set(key,{promise:Promise.resolve(value),until:now()+ttl});
        return value;
      },error=>{
        if(entries.get(key)===item)entries.delete(key);
        throw error;
      });
      entries.set(key,item);
      return item.promise;
    },
    invalidate:key=>entries.delete(key)
  };
}
`;

test('CSV starter fails, a working parser passes all hidden cases via the grade CLI, modified public tests invalidate it',async t=>{
  const {base,task,put,score}=fixture(t,'csv-import');
  const starter=await score();
  assert.equal(starter.complete,false);
  assert.ok(starter.failed.includes('quoted fields'));
  put('index.mjs',csv);
  const child=cli(['grade',base,task.id]);
  assert.equal(child.status,0,child.stderr);
  const grade=JSON.parse(readFileSync(join(base,task.id+'.grade.json'),'utf8'));
  assert.equal(grade.complete,true,JSON.stringify(grade.failed));
  assert.equal(grade.pass,task.cases.length);
  put('extra.mjs','');
  assert.equal((await score()).intact,false);
  rmSync(join(base,task.id,'extra.mjs'));
  put('public.test.mjs','');
  const edited=await score();
  assert.equal(edited.intact,false);
  assert.equal(edited.complete,false);
});

test('Cache grading distinguishes a working implementation from both late settlement races',async t=>{
  const {score,put}=fixture(t,'request-cache');
  assert.equal((await score()).complete,false);
  put('index.mjs',cache);
  const fixed=await score();
  assert.equal(fixed.complete,true,JSON.stringify(fixed.failed));
  put('index.mjs',cache.replace('Promise.resolve().then(()=>load(key))','Promise.resolve(load(key))'));
  assert.ok((await score()).failed.includes('synchronous reentry'));
  put('index.mjs',cache.replaceAll('if(entries.get(key)===item)',''));
  assert.deepEqual((await score()).failed,['stale success','stale rejection']);
});

test('Node checks fail closed on invalid syntax and a process that exits before assertions run',async t=>{
  const {score,put}=fixture(t,'csv-import');
  for(const source of ['export function parse(', 'process.exit(0)']){
    put('index.mjs',source);
    const row=await score();
    assert.equal(row.pass,0);
    assert.equal(row.complete,false);
  }
});

test('Local browser verifies search, status, live count, keyboard reset, labels and offline responsiveness',async t=>{
  const {score,task,put}=fixture(t,'dispatch-board');
  let starter;
  try { starter=await score(); }
  catch(error){
    if(!process.env.BENCH_BROWSER && /executable doesn't exist|distribution .*not found|executable .*not found/i.test(error.message))
      return t.skip('Chrome is not installed');
    throw error;
  }
  assert.equal(starter.complete,false);
  assert.equal(starter.pass,1);
  const html=task.files['index.html'].replace('</html>',`
    <label>Search <input id="query" type="search"></label>
    <select aria-label="Status" id="status">
      <option value="all">All</option><option value="ready">Ready</option><option value="late">Late</option>
    </select>
    <div id="count" aria-live="polite"></div>
    <div id="empty" hidden>No deliveries <button>Reset</button></div>
    <script>
      const q=document.querySelector('#query'),s=document.querySelector('#status');
      function update(){
        let total=0;
        for(const item of document.querySelectorAll('[data-delivery]')){
          const text=item.textContent.toLowerCase();
          item.hidden=!text.includes(q.value.trim().toLowerCase())||(s.value!=='all'&&!text.endsWith(s.value));
          if(!item.hidden) total++;
        }
        document.querySelector('#count').textContent=String(total);
        document.querySelector('#empty').hidden=total>0;
      }
      q.oninput=s.onchange=update;
      document.querySelector('button').onclick=()=>{q.value='';s.value='all';update();q.focus();};
      update();
    </script></html>`);
  put('index.html',html);
  const good=await score();
  assert.equal(good.complete,true,JSON.stringify(good.failed));
  put('index.html',html.replace('aria-label="Status"','').replace('</html>','<img src="https://example.invalid/pixel"></html>'));
  const broken=await score();
  assert.ok(broken.failed.includes('accessible inputs'));
  assert.ok(broken.failed.includes('regression'));
});
