// Isolated, local-only test for Switchyard's desktop website reviewer.
import { _electron } from '@playwright/test';
import electron from 'electron';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';

const temp = realpathSync(mkdtempSync(join(tmpdir(),'switchyard-review-')));
const cwd = join(temp,'project');
const dist = join(cwd,'dist');
const profile = join(temp,'profile');
const boot = join(temp,'fixture.js');
const worker = resolve(import.meta.dirname,'../electron/code-web-check.cjs');
const requests = [];
const server = createServer((req,res)=>{ requests.push(req.url); res.end('unexpected'); });
let app;
try {
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const sink = 'http://127.0.0.1:'+server.address().port;
  mkdirSync(dist,{recursive:true});
  writeFileSync(boot,`
    const {app}=require('electron');
    app.on('window-all-closed',()=>{});
    global.studio=require(${JSON.stringify(resolve(import.meta.dirname,'../electron/code-studio.cjs'))});
    global.review=require(${JSON.stringify(worker)}).checkWebsite;
  `);
  app = await _electron.launch({executablePath:electron,args:[boot,'--user-data-dir='+profile]});
  const check = (entry='dist/index.html',abort=false,deepBuild=false,tryForms=false)=>app.evaluate(async ({app},params)=>{
    await app.whenReady();
    const controller = new AbortController();
    if (params.abort) setTimeout(()=>controller.abort(Error('Canceled by test')),100);
    const {summary,issues,screenshots,signature} = await global.review({...params, signal:controller.signal});
    const dimensions = screenshots.map(png=>[png.readUInt32BE(16),png.readUInt32BE(20)]);
    const sheets=summary.includes('Rendered') && !params.deepBuild ? global.studio.combine([screenshots,screenshots,screenshots])?.map(png=>[png.readUInt32BE(16),png.readUInt32BE(20)]) : undefined;
    return {summary,issues,dimensions,sheets,signature};
  },{cwd,entry,abort,deepBuild,tryForms});
  const meta='<meta name="viewport" content="width=device-width, initial-scale=1">';
  const page=html=>writeFileSync(join(dist,'index.html'),'<!doctype html>'+meta+html);
  page('<canvas width="320" height="180"></canvas>');
  const canvas=await check();
  assert.match(canvas.summary,/canvas 320×180, offline preview (rAF p95 .*gameplay unverified|cadence unavailable)/);
  writeFileSync(join(dist,'style.css'),'h1{font-size:24px} @media(max-width:480px){.wide{width:800px}}');
  writeFileSync(join(dist,'index.js'),`
    if (typeof require !== 'undefined' || window.switchyard) throw Error('unexpected preload');
    document.querySelector('h1').textContent='Rendered';
    document.querySelector('button').addEventListener('click',()=>{throw Error('must not click')});
  `);
  page('<link rel="stylesheet" href="/style.css"><h1>Hello</h1><button>Works</button><a href="#target">Jump</a><section id="target"></section><script type="module" src="./index.js"></script>');
  const good = await check();
  assert.deepEqual(good.issues,[]);
  assert.deepEqual(good.sheets,[[2128,440],[1186,844]]);
  assert.equal(good.signature.length,2);
  assert.match(good.summary,/Rendered/);
  assert.deepEqual(good.dimensions,[[1280,800],[390,844]]);
  console.log('Local assets, script handlers and desktop/mobile PNGs passed');
  page(`<link rel="stylesheet" href="style.css"><h1 class="wide">Too wide</h1>
    <button>Works</button><button>Inactive</button><a href="#missing">Missing target</a>
    <img src="missing.png"><script src="index.js"></script><script>throw Error("fixture")</script>`);
  const bad = (await check()).issues.join('\n');
  assert.match(bad,/Mobile: Horizontal overflow/);
  assert.doesNotMatch(bad,/Desktop: Horizontal overflow|Works/);
  for(const pattern of [/Uncaught Error/,/broken local image/,/missing.png/,/#missing/,/Inactive/]) assert.match(bad,pattern);
  page(`<h1>Tabs</h1><div role="tabpanel" hidden><button>Open preview</button></div>
    <script>document.addEventListener("keydown",()=>{});</script>`);
  assert.match((await check()).issues.join('\n'),/Open preview/);
  page(`<style>
    body{background:#fff;color:#111}
    .tiny{width:16px;height:16px;box-sizing:border-box;padding:0}
    .off{position:fixed;left:-410px;top:30px}
    .clip{overflow:hidden;white-space:nowrap;width:25px}
    .muted{color:#bbb}
    @media(min-width:810px) and (max-width:830px){main{width:1000px}}
  </style><main>
    <h1>PRIVATE_HEADING</h1><h3>Jump</h3><a href="#PRIVATE_ANCHOR">Go</a>
    <button class="tiny" onclick="throw Error('do not click')"></button>
    <div role="button" onclick="throw Error('do not click')">Private action</div>
    <input class="off" aria-label="PRIVATE_LABEL" value="PRIVATE_VALUE">
    <p class="clip">PRIVATE_TEXT_IS_CUT_OFF</p><p class="muted">Low contrast</p>
    <img src="PRIVATE_FILE.png">
    ${Array.from({length:14},(_,i)=>'<span style="font-size:'+(i+11)+'px"> x </span>').join('')}
  </main>`);
  const deep=await check(undefined,false,true);
  assert.deepEqual(deep.dimensions,good.dimensions);
  assert.match(deep.summary,/Tablet 820×1024/);
  const flags=deep.issues.join('\n');
  for (const text of ['Tablet: Horizontal overflow','low estimated contrast','clip content','tab order',
    'beyond the horizontal viewport','accessible name','small touch targets','Heading hierarchy','visual consistency']) {
    assert.ok(flags.includes(text),text+' absent in '+flags);
  }
  assert.equal(deep.issues.filter(issue=>issue.includes('clip content')).length,1);
  assert.match(deep.issues.slice(0,10).join('\n'),/Tablet: Horizontal overflow/);
  assert.doesNotMatch(flags,/Desktop: Horizontal overflow|Mobile: Horizontal overflow|Desktop: .*small touch|Uncaught/);
  assert.doesNotMatch(JSON.stringify(deep),/PRIVATE|Private action/);
  const ordinary=await check(undefined,false,'true');
  assert.doesNotMatch(JSON.stringify(ordinary),/Tablet|clip content|contrast|tab order|small touch|Tab press/);
  page(`<meta charset="utf-8"><style>button{width:24%;height:90px;background:#fff;color:#111;border:none}</style>
    <h1>Overview</h1><button onclick="void 0">PRIVATE_A $134</button>
    <button onclick="void 0">PRIVATE_B 12%</button><button onclick="void 0">PRIVATE_C €765</button>`);
  const overview=await check(undefined,false,true);
  assert.match(overview.summary,/row of similar numeric controls/);
  assert.match(overview.summary,/Desktop .*3 distinct focus targets/);
  assert.doesNotMatch(overview.summary,/PRIVATE_|134|765/);
  assert.deepEqual(overview.issues,[]);
  assert.doesNotMatch((await check()).summary,/numeric controls/);
  page('<h1>Directory</h1><div style="height:850px"></div><ul>'+
    '<li><button onclick="void 0">PRIVATE_PERSON</button></li>'.repeat(4)+'</ul>');
  const below=await check(undefined,false,true);
  assert.match(below.summary,/Desktop [^.]*\. All sampled collection items start below/);
  assert.doesNotMatch(below.summary,/Tablet [^.]*\. All sampled collection|PRIVATE_PERSON/);
  assert.doesNotMatch(below.issues.join(' '),/collection items/);
  const series=unique=>'<style>.art{position:relative;width:150px;height:180px;display:inline-block}'+
    '.art::before,.art::after{content:"";position:absolute;top:20%;left:20%;width:60%;height:40%;background:currentColor}'+
    '.art::after{transform:rotate(var(--angle));border-radius:50%}</style><h1>Gallery</h1>'+
    ['red','orange','blue','green'].map((color,n)=>
      '<div class="art" role="img" aria-label="PRIVATE_ART_'+n+'" style="color:'+color+';--angle:'+(unique?n:0)+'deg"></div>').join('');
  page(series(false));
  const repetition=await check(undefined,false,true);
  assert.match(repetition.summary,/4 large CSS illustrations/);
  assert.doesNotMatch(repetition.summary,/PRIVATE_ART|orange|matrix/);
  assert.doesNotMatch(repetition.issues.join(' '),/illustrations/);
  assert.doesNotMatch((await check()).summary,/illustrations/);
  page(series(true));
  assert.doesNotMatch((await check(undefined,false,true)).summary,/illustrations/);
  page(`<style>body{background:white;color:#111}
    .board{overflow:auto;width:120px;display:flex;gap:320px}
    .truncated{width:24px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
    button{padding:10px}
    </style><h1>Page</h1><label for="city">City</label><input id="city">
    <span id="name">Generate</span><button aria-labelledby="name" onclick="throw Error()"></button>
    <div class="board"><button onclick="throw Error()">One</button><button onclick="throw Error()">Two</button></div>
    <p class="truncated">Intentional ellipsis</p><button hidden></button>
    <p style="background-image:linear-gradient(black,navy);color:white">Gradient</p>`);
  assert.deepEqual((await check(undefined,false,true)).issues,[]);
  page(`<style>
    @media(max-width:330px) {main{min-width:365px}}
    @keyframes drift{to{transform:translateY(5px)}}
    #move{animation:drift 5s linear infinite}
    .cover{position:absolute;inset:0 auto auto 0;height:50px;width:180px;background:black}
    </style><main>
    <button onclick="throw Error('must not click')">Hidden</button><div class="cover"></div>
    <h1 id="move">Heading</h1></main>`);
  const narrow=await check(undefined,false,true);
  assert.deepEqual(narrow.dimensions,good.dimensions);
  assert.match(narrow.summary,/reduced motion.*320×/);
  const narrowFlags=narrow.issues.join('\n');
  assert.match(narrowFlags,/Narrow: Horizontal overflow/);
  assert.match(narrowFlags,/Narrow: .*reduced motion/);
  assert.match(narrowFlags,/controls may be covered/);
  assert.doesNotMatch(narrowFlags,/Uncaught/);
  page(`<h1>Keyboard</h1><button id="focus" aria-hidden="true" onclick="throw Error()">PRIVATE_FOCUS</button>
    <button style="position:fixed;left:-500px" onclick="throw Error()">PRIVATE_OFFSCREEN</button>`);
  const keyReport=await check(undefined,false,true);
  assert.match(keyReport.issues.join('\n'),/Desktop: Tab reached a hidden element/);
  assert.match(keyReport.issues.join('\n'),/Desktop: Tab moved focus outside/);
  assert.doesNotMatch(JSON.stringify(keyReport),/PRIVATE_|Uncaught/);
  const stops='<button onclick="throw Error()">PRIVATE_ONE</button><button onclick="throw Error()">PRIVATE_TWO</button>';
  page('<h1>Keyboard</h1>'+stops+'<script>document.onkeydown=e=>e.preventDefault()</script>');
  const unreachable=await check(undefined,false,true);
  assert.match(unreachable.summary,/1 Tab press, 0 distinct focus targets/);
  assert.match(unreachable.issues.join('\n'),/Desktop: Tab did not reach a control/);
  assert.doesNotMatch(JSON.stringify(unreachable),/PRIVATE_|Uncaught/);
  page('<h1>Keyboard</h1>'+stops+'<script>'+
    'const first=document.querySelector("button");'+
    'first.onfocus=()=>{throw Error("PRIVATE_HANDLER")};'+
    'first.onkeydown=e=>e.preventDefault();</script>');
  const stalled=await check(undefined,false,true);
  assert.match(stalled.summary,/8 Tab presses, 1 distinct focus target/);
  assert.match(stalled.issues.join('\n'),/Desktop: Repeated Tab presses/);
  assert.match(stalled.issues.join('\n'),/Desktop: Uncaught exception at line/);
  assert.doesNotMatch(JSON.stringify(stalled),/PRIVATE_/);
  page('<h1>Keyboard</h1>'+stops+'<dialog aria-label="PRIVATE_MODAL">'+stops+'</dialog>'+
    '<script>const modal=document.querySelector("dialog");modal.showModal();modal.onkeydown=e=>e.preventDefault()</script>');
  const modal=await check(undefined,false,true);
  assert.match(modal.summary,/8 Tab presses, 1 distinct focus target/);
  assert.doesNotMatch(JSON.stringify(modal),/PRIVATE_|Uncaught|Repeated Tab presses|Tab did not reach/);
  console.log('Offline keyboard focus sampling, reduced motion and narrow layouts passed');
  page(`<h1>Graphics</h1>
    <svg width="140" height="90" style="overflow:hidden">
      <text x="110" y="25">PRIVATE_LABEL</text>
      <text x="10" y="55">Fits</text>
    </svg>
    <div style="display:grid;grid-template-columns:62px auto;font:20px monospace">
      <strong>123456</strong><button style="padding:0;border:none;font:inherit;justify-self:start;background:none" onclick="void 0">PRIVATE_NAME</button>
    </div>
    <img width="200" height="80" alt="PRIVATE_PHOTO">
    <script>
      const c=document.createElement('canvas');c.width=c.height=100;
      document.querySelector('img').src=c.toDataURL()
    </script>`);
  const graphics=await check(undefined,false,true);
  assert.ok(graphics.issues.some(i=>i.includes('adjacent text may overlap')),graphics.issues.join(' '));
  assert.ok(graphics.issues.some(i=>i.includes('SVG text may be cut off') && i.includes('(1 flagged)')));
  assert.ok(graphics.issues.some(i=>i.includes('images may be stretched')));
  assert.doesNotMatch(JSON.stringify(graphics),/PRIVATE_/);
  page(`<h1>Graphics</h1><svg width="140" height="90" style="overflow:visible">
    <text x="100" y="25">Label here</text></svg>
    <div style="display:flex;font:16px monospace"><strong>123456</strong><span>Aligned</span></div>
    <img width="200" height="80" alt="Photo" style="object-fit:cover">
    <script>const c=document.createElement('canvas');c.width=c.height=100;document.querySelector('img').src=c.toDataURL()</script>`);
  assert.deepEqual((await check(undefined,false,true)).issues,[]);
  console.log('Deep product inspection, tablet breakpoint, two captures, private output and no button activation passed');
  // Each probe gets fresh, disposable data. Only a valid form submission reaches
  // the handler, so opening the dialog or clicking an empty form cannot pass.
  const projectPage=({open='New project',fail=false,password=false,submit='Save',external=false}={})=>page(`
    <style>h1{overflow-wrap:anywhere}button,input{padding:10px}label{display:block}</style>
    <h1>PRIVATE_PROJECTS</h1>
    <button type="button" id="PRIVATE_OPEN" onclick="document.querySelector('dialog').showModal()">${open}</button>
    <ul></ul>
    <dialog aria-label="PRIVATE_DIALOG"><form id="PRIVATE_RECORD" ${external?'action="'+sink+'/submit"':''}>
      <label>Name <input id="PRIVATE_NAME" name="name" required></label>
      <label>Email <input id="PRIVATE_EMAIL" name="email" type="email" required></label>
      ${password?'<label>Password <input type="password" name="password"></label>':''}
      <button type="submit">${submit}</button>
    </form></dialog>
    <script>
      const form=document.querySelector('form');
      const forbidden=()=>{throw Error('PRIVATE_UNSAFE_ACTION')};
      if (${password}) form.addEventListener('input',forbidden);
      if (${password || external || submit!=='Save'}) form.querySelector('button').addEventListener('click',forbidden);
      form.addEventListener('submit',event=>{
        event.preventDefault();
        if (${fail || password || external || submit!=='Save'}) throw Error('PRIVATE_SUBMISSION_FAILED');
        const name=form.elements.namedItem('name').value.trim();
        if (!name || !form.checkValidity()) throw Error('PRIVATE_INVALID_RECORD');
        const row=document.createElement('li');
        row.textContent=name;
        document.querySelector('ul').append(row);
        document.querySelector('dialog').close();
      });
    </script>`);
  const forms=async()=>{
    const report=await check(undefined,false,true,true);
    assert.deepEqual(report.dimensions,good.dimensions);
    assert.match(report.summary,/Offline forms/);
    assert.doesNotMatch(JSON.stringify(report),/PRIVATE_|127\.0\.0\.1|(?:New|Create|Add) project/i);
    return report;
  };
  projectPage();
  const created=await forms();
  assert.match(created.summary,/Offline forms.*1 submitted/);
  assert.deepEqual(created.issues,[]);
  projectPage({open:'Create project',fail:true});
  assert.match((await forms()).issues.join('\n'),/form.*exception/i);
  page(`<style>button{padding:10px}</style><h1>Planning</h1>
    <button onclick="document.querySelector('dialog').showModal()">Add task</button>
    <dialog aria-label="PRIVATE_DIALOG"><form>
      <label for="PRIVATE_TITLE">Title</label><input required id="PRIVATE_TITLE">
      <span id="PRIVATE_PRIORITY">Priority</span><select required aria-labelledby="PRIVATE_PRIORITY">
        <option disabled selected value="">Choose</option><option disabled>Skip</option>
        <option value="x">Delete</option><option value="x">Ambiguous</option><option>Normal</option>
      </select>
      <input type="date" required min="2100-01-01" max="2100-01-04" aria-label="Due date">
      <label>Category<select><option>Default</option><option>Other</option></select></label>
      <input type="date" aria-label="Reminder day" oninput="throw Error('Optional date changed')">
      <button disabled>Create task</button>
    </form></dialog>
    <script>
      const form=document.querySelector('form');
      form.onchange=()=>{form.querySelector('button').disabled=!form.checkValidity()};
      form.onsubmit=e=>{
        e.preventDefault();
        const [priority,category]=form.querySelectorAll('select');
        if (!form.checkValidity() || priority.value!=='Normal' || category.value!=='Default') throw Error('PRIVATE_BAD_CHOICE');
        document.querySelector('dialog').close();
      };
    </script>`);
  const scheduled=await forms();
  assert.match(scheduled.summary,/Offline forms.*1 submitted/);
  assert.deepEqual(scheduled.issues,[]);
  page(`<h1>Reading</h1><button onclick="document.querySelector('[role=dialog]').hidden=false">New book</button>
    <section hidden role="dialog" aria-modal="true">
      <form><span>PRIVATE_LABEL</span><input placeholder="PRIVATE_TEXT" aria-labelledby="PRIVATE_MISSING">
        <button>Save</button></form>
    </section>
    <script>
      document.querySelector('form').onsubmit=e=>{
        e.preventDefault();
        document.querySelector('input').setAttribute('aria-invalid','true');
      }
    </script>`);
  const inaccessible=await forms();
  assert.match(inaccessible.summary,/Offline forms.*1 submitted/);
  for (const pattern of [/focus.*outside.*dialog/i,/accessible label/i,/validation.*synthetic/i]) {
    assert.match(inaccessible.issues.join('\n'),pattern);
  }
  page(`<h1>Books</h1><button onclick="void 0">New book</button>`);
  assert.match((await forms()).issues.join('\n'),/no new form or dialog/i);
  page(`<h1>Books</h1><button onclick="document.querySelector('form').hidden=false">New book</button>
    <form hidden><label>Title <input required></label><button disabled>Save</button></form>`);
  const disabled=await forms();
  assert.match(disabled.summary,/Offline forms.*0 submitted/);
  assert.match(disabled.issues.join('\n'),/save stayed disabled/i);
  assert.doesNotMatch(disabled.issues.join('\n'),/focus.*outside.*dialog/i);
  page('<h1>Projects</h1><button onclick="throw Error()">New project</button>');
  for (const [deep,attempt] of [[true,false],[true,'true'],[false,true],['true',true]]) {
    const report=await check(undefined,false,deep,attempt);
    assert.doesNotMatch(report.summary,/Offline forms/);
    assert.doesNotMatch(report.issues.join('\n'),/exception|uncaught/i);
  }
  const skipped=async()=>{
    const report=await forms();
    assert.match(report.summary,/Offline forms.*0 submitted/);
    assert.doesNotMatch(report.issues.join('\n'),/exception|uncaught/i);
  };
  page(`<h1>Projects</h1><button onclick="document.querySelector('form').hidden=false">New project</button>
    <form hidden onsubmit="throw Error('Unexpected submit')">
      <label>Send invitations?<select required onchange="throw Error('Unexpected change')"><option value="">Choose</option>
        <option>Yes</option><option>No</option></select></label><button>Create project</button>
    </form>`);
  await skipped();
  for (const label of ['Delete','New payment']) {
    page(`<h1>Projects</h1><button onclick="throw Error()">${label}</button>`);
    await skipped();
  }
  for (const options of [{open:'Add project',password:true},{submit:'Continue'},{submit:'Delete'},{external:true}]) {
    projectPage(options);
    await skipped();
  }
  page(`<h1>Books</h1><button onclick="document.querySelector('dialog').showModal()">New book</button>
    <dialog><form><label>Title<input></label><button>Save</button></form></dialog>
    <script>
      const field=document.querySelector('input');
      field.oninput=()=>{field.insertAdjacentHTML('afterend','<input type="password">')};
      field.onchange=()=>{throw Error('PRIVATE_CONTINUED_AFTER_SENSITIVE_FIELD')};
    </script>`);
  await skipped();
  assert.deepEqual(requests,[]);
  console.log('Opt-in offline form submission, private exceptions and restricted controls passed');
  page('<body></body>');
  assert.match((await check()).issues.join('\n'),/No visible/);
  writeFileSync(join(dist,'index.html'),'<h1>A desktop-only layout</h1>');
  assert.match((await check()).issues.join('\n'),/Mobile: Missing mobile viewport/);
  console.log('Mobile-only overflow, broken assets, missing target, inactive control and exception checks passed');
  writeFileSync(join(cwd,'private.js'),'document.body.textContent="outside";throw Error()');
  writeFileSync(join(dist,'.env.js'),'throw Error()');
  if (process.platform!=='win32') symlinkSync(join(cwd,'private.js'),join(dist,'linked.js'));
  page(`<h1>Inside</h1><script src="../private.js"></script><script src=".env.js"></script>
    <script src="linked.js"></script><img src="${sink}/image"><iframe src="${sink}/frame"></iframe>
    <script>
      fetch("${sink}/network").catch(()=>{});
      window.open("${sink}/popup");
      location.href="${sink}/navigation";
    </script>`);
  const restricted = await check();
  const errors = restricted.issues.join('\n');
  assert.match(errors,/private.js/);
  assert.match(errors,/\.env.js/);
  assert.match(errors,/linked.js/);
  assert.doesNotMatch(errors,/Uncaught Error/);
  const isolatedDeep=await check(undefined,false,true);
  assert.match(isolatedDeep.issues.join('\n'),/Unavailable local asset/);
  assert.doesNotMatch(JSON.stringify(isolatedDeep),/private\.js|linked\.js|\.env|127\.0\.0\.1/);
  assert.deepEqual(requests,[]);
  assert.match(restricted.summary,/Remote assets were blocked/);
  await assert.rejects(check('../private.html'));
  await assert.rejects(check('dist/missing.html'));
  page('<script>while (true) {}</script>');
  await assert.rejects(check('dist/index.html',true),/Canceled by test/);
  await assert.rejects(check('dist/index.html',true,true),/Canceled by test/);
  // A cancellation rejects the check immediately. Electron may finish
  // destroying the interrupted renderer on a subsequent event-loop turn.
  assert.equal(await app.evaluate(async ({webContents})=>{
    const until=Date.now()+2000;
    while (webContents.getAllWebContents().length && Date.now()<until)
      await new Promise(resolve=>setTimeout(resolve,25));
    return webContents.getAllWebContents().length;
  }),0);
  console.log('Offline isolation, blocked paths, cancellation and renderer cleanup passed');
} finally {
  server.close();
  server.closeAllConnections();
  try { await app?.close(); } finally { rmSync(temp,{recursive:true,force:true}); }
}
