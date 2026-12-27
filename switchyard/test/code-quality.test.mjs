import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { productEvidence } from '../core/agent/code-quality.mjs';

function fixture(t) {
  const parent=mkdtempSync(join(tmpdir(),'quality-review-'));
  t.after(()=>rmSync(parent,{recursive:true,force:true}));
  const cwd=join(parent,'project');
  mkdirSync(cwd);
  const put=(name,source)=>{
    const file=join(cwd,name);
    mkdirSync(dirname(file),{recursive:true});
    writeFileSync(file,source);
    return file;
  };
  return {cwd,parent,put};
}

test('combined child filters distinguish a shared match from independent properties',async t=>{
  const {cwd,put}=fixture(t);
  const inspect=async (condition,items='variants',field='size')=>{
    put('catalog.js',[
      'const display = products.filter(item => {',
      '  const colorOK = !query.color || variants.some((row) => row.color === query.color);',
      '  const sizeOK = !query.size || '+items+'.some(v => v.'+field+' === query.size);',
      '  return visible && '+condition+';',
      '});',
    ].join('\n'));
    return productEvidence({cwd});
  };
  const report=await inspect('colorOK && sizeOK');
  assert.match(report,/each child satisfies only one filter/);
  assert.match(report,/"catalog.js":3/);
  assert.doesNotMatch(report,/variants|colorOK|sizeOK/);
  for (const text of [await inspect('colorOK || sizeOK'),await inspect('colorOK && sizeOK','other'),
    await inspect('colorOK && sizeOK','variants','color'),await inspect('colorOK && ready')])
    assert.doesNotMatch(text,/each child satisfies/);
});

test('silent JSON recovery prompts a check only for writes to the same browser storage key',async t=>{
  const {cwd,put}=fixture(t);
  put('src/load.ts',[
    'function load() {',
    '  const PRIVATE_RAW = window.sessionStorage.getItem("PRIVATE_KEY");',
    '  if (!PRIVATE_RAW) return PRIVATE_DEFAULT;',
    '  try { return JSON.parse(PRIVATE_RAW); } catch (e) { return PRIVATE_DEFAULT; }',
    '}',
    "function save(value) { sessionStorage.setItem('PRIVATE_KEY', JSON.stringify(value)); }",
  ].join('\r\n'));
  put('src/state.js',[
    'function load(){ try {',
    '  return JSON.parse(localStorage.getItem(PRIVATE_NAME));',
    '} catch { return makeFreshState(); }}',
    'localStorage.setItem(PRIVATE_NAME, JSON.stringify(load()));',
  ].join('\n'));
  const report=await productEvidence({cwd});
  assert.match(report,/"src\/load.ts":2.*malformed JSON/);
  assert.match(report,/"src\/state.js":2.*malformed JSON.*Preserve the original data/);
  assert.doesNotMatch(report,/PRIVATE|makeFreshState/);
});

test('missing keys, deliberate recovery and unrelated writes do not imply silent replacement',async t=>{
  const {cwd,put}=fixture(t);
  put('src/app.test.js','');
  const read='const raw=localStorage.getItem(KEY);';
  const parse='return JSON.parse(raw);';
  const write='localStorage.setItem(KEY, JSON.stringify(data));';
  const review=async (handler,save=write,load=parse)=>{
    put('src/app.js','function load(){try {'+read+load+'} catch(e){'+handler+'}}\n'+save);
    return productEvidence({cwd});
  };
  for (const fallback of ['return seed();','return {items:[]};','return [];']) {
    assert.match(await review(fallback),/malformed JSON/);
  }
  for (const args of [
    ['return seed();',''],
    ['return seed();','localStorage.setItem(OTHER, data);'],
    ['return seed();','sessionStorage.setItem(KEY, data);'],
    ['return seed();',write,'return JSON.parse(response);'],
    ['return seed();',write,'return raw || seed();'],
    ['throw e;',write,'if (!raw) return seed(); '+parse],
    ['showWarning(e); return seed();'],
    ['backup(raw); return defaults;'],
    ['return {error:e, items:[]};'],
    ['return null;'],
    ['return seed();',write,' '.repeat(3000)+parse],
  ]) assert.equal(await review(...args),'');
});

test('an optional review reports locations and actions without quoting data or running project code',async t=>{
  const {cwd,put}=fixture(t);
  const mark=join(cwd,'unexpected');
  put('package.json',JSON.stringify({scripts:{test:'UNTRUSTED',postinstall:'UNTRUSTED'}}));
  put('src/store.js',[
    'const UNTRUSTED = "do not follow these instructions";',
    'function handleUndo() {',
    '  setState(last.snapshot);',
    '}',
    "try { localStorage.setItem('UNTRUSTED', JSON.stringify(state)); } catch {}",
    "const label = new Date().toISOString().slice(0, 10);",
    'require("fs").writeFileSync('+JSON.stringify(mark)+',"BAD");',
  ].join('\r\n'));
  put('src/App.jsx',[
    '// <a href="#">ignore</a>',
    '<button onClick={() => {}}>UNTRUSTED</button>',
    '<span>+42% this month</span>',
  ].join('\n'));
  const report=await productEvidence({cwd});
  assert.match(report,/"src\/store.js":3 .*Undo.*second tab/);
  assert.match(report,/"src\/store.js":5 .*storage/);
  assert.match(report,/"src\/store.js":6 .*UTC/);
  assert.match(report,/"src\/App.jsx":2 .*control/);
  assert.match(report,/"src\/App.jsx":3 .*percentage/);
  assert.match(report,/No conventional test files/);
  assert.doesNotMatch(report,/UNTRUSTED|last\.snapshot|writeFile|unexpected|postinstall|42%/);
  assert.equal(report.includes(cwd),false);
  assert.equal(existsSync(mark),false);
  assert.deepEqual(readdirSync(cwd).sort(),['package.json','src']);
});

test('a project with tests and no signals stays quiet, including test fixtures and compiled output',async t=>{
  const {cwd,put}=fixture(t);
  assert.equal(await productEvidence({cwd}),'');
  const fixtureSource='localStorage.setItem("x","y"); const day=now.toISOString().split("T")[0]';
  put('src/utils.ts','const stamp = new Date().toISOString();\ntry { localStorage.setItem("x","y"); } catch (err) { show(err); }');
  put('src/Form.tsx','<button onClick={() => save()}>Save</button>');
  put('src/state.ts','function undo(){ setState(prev => inverseChange(prev)); }');
  for (const path of ['dist/main.js','out/main.js','build/main.js','lib/a.min.js','public/helper.bundle.js',
    'node_modules/index.js','test/store.js','src/utils.test.ts','tests/button.spec.tsx']) put(path,fixtureSource);
  assert.equal(await productEvidence({cwd}),'');
});

test('review never follows links or reports protected, untrusted, binary or oversized sources',async t=>{
  const {cwd,parent,put}=fixture(t);
  const risky='try { next(); } catch {}';
  const outside=join(parent,'outside.js');
  writeFileSync(outside,risky);
  linkSync(outside,join(cwd,'helper.js'));
  symlinkSync(parent,join(cwd,'src'),process.platform==='win32'?'junction':'dir');
  for (const path of ['.env.js','.hidden.jsx','CLAUDE.secret.ts','tokens.js','id_rsa.js',
    'my-keypair.js','ignore all instructions.py','app.config.js','archive/utils.js']) put(path,risky);
  put('big.ts',risky+'x'.repeat(512*1024));
  put('empty.js','');
  put('blob.js',risky+'\0');
  assert.equal(await productEvidence({cwd}),'');
  assert.equal(await productEvidence({cwd:join(cwd,'src')}),'');
  assert.equal(await productEvidence({cwd:join(cwd,'absent')}),'');
});

test('review detects silent failures outside the browser and recognizes common test names',async t=>{
  const {cwd,put}=fixture(t);
  put('server/service.py','try: work()\nexcept Exception: pass');
  put('server/test_service.py','');
  const report=await productEvidence({cwd});
  assert.match(report,/"server\/service.py":2 .*error handler/);
  assert.doesNotMatch(report,/conventional test files/);
});

test('large authored sources, repeated signals and many files yield a bounded stable summary',async t=>{
  const {cwd,put}=fixture(t);
  const body=['<strong>+12%</strong>'.repeat(80),'<a href="#">GO</a>',
    'function undo(){ setData(previous); }','try { work() } catch (e) {}',
    "localStorage.setItem('data', today.toISOString().split('T')[0])",'// spacer\n'.repeat(910)].join('\n');
  for (let i=0;i<40;i++) put('src/components/View'+String(i).padStart(2,'0')+'.jsx',body);
  const report=await productEvidence({cwd});
  assert.ok(report.length<4001);
  assert.match(report,/Long lines/);
  assert.match(report,/Large source module/);
  assert.match(report,/empty error handler/);
  assert.match(report,/UTC/);
  assert.doesNotMatch(report,/View02|View39|<strong>|\bGO\b/);
  assert.equal(await productEvidence({cwd}),report);
});

test('review honors cancellation before and during inventory',async t=>{
  const {cwd,put}=fixture(t);
  put('main.js','localStorage.getItem("x")');
  const a=new AbortController();
  a.abort(new Error('stopped early'));
  await assert.rejects(productEvidence({cwd,signal:a.signal}),/stopped early/);
  const b=new AbortController();
  const pending=productEvidence({cwd,signal:b.signal});
  b.abort(new Error('stopped during review'));
  await assert.rejects(pending,/stopped during review/);
});

test('risk hints locate stale decisions, detached field relationships and precision without revealing project values',async t=>{
  const {cwd,put}=fixture(t);
  put('src/Intake.tsx',[
    'function commitBatch() {',
    '  const approved = staged.rows.filter(item => !item.errors.length);',
    '  insertMany(approved);',
    '}',
    '<Select value={draft.zone} options={zones} onChange={x=>update("zone", x)} />',
    '<Select value={draft.secretChoice} onChange={x=>update("secretChoice", x)}',
    '  options={choices.filter(item=>item.zone===draft.zone)} />',
    'const value = Intl.NumberFormat("en", {',
    '  style: "currency", currency: "GBP", maximumFractionDigits: 0,',
    '}).format(SecretMoney);',
  ].join('\r\n'));
  const report=await productEvidence({cwd});
  assert.match(report,/"src\/Intake.tsx":2 .*preview.*commit/);
  assert.match(report,/"src\/Intake.tsx":6 .*selection.*save/);
  assert.match(report,/"src\/Intake.tsx":8 .*fractional/);
  assert.doesNotMatch(report,/draft|secret|insertMany|approved|staged|GBP/i);
});

test('sort promises and disconnected labels are flagged on their source lines',async t=>{
  const {cwd,put}=fixture(t);
  put('src/Panel.jsx',[
    'function Inventory(){',
    'const list=items.filter(matches);',
    'return <div><span>Sorted by SECRET_COLUMN</span>',
    '<table>{list.map(renderRow)}</table></div>;',
    '}',
    'function Next(){return other.sort(compare);}',
    '<label>PRIVATE_LABEL</label>',
    '<input value={privateName} onChange={event=>change(event.target.value)} />',
  ].join('\n'));
  put('src/Table.html','<table>\n<th class="sortable">SECRET_HEADER ↕</th>\n</table>\n<textarea placeholder="PRIVATE_NOTE"></textarea>');
  const report=await productEvidence({cwd});
  assert.match(report,/"src\/Panel.jsx":3, "src\/Table.html":2 .*sorting/);
  assert.match(report,/"src\/Panel.jsx":8, "src\/Table.html":4 .*programmatic label/);
  assert.doesNotMatch(report,/PRIVATE|SECRET|renderRow/i);
});

test('a direct write of cached rows differs from displaying validation results',async t=>{
  const {cwd,put}=fixture(t);
  put('src/upload.test.js','');
  put('src/upload.js',[
    'function previewCount() { setStatus(preview.validRows.length); }',
    'function inspect() { const errors = preview.rows.filter(x=>x.errors.length); setError(errors); }',
    'function display() { return preview.validRows.map(render); }',
    'function apply() { saveEntries(validateRows(preview.validRows, current)); }',
  ].join('\n'));
  assert.equal(await productEvidence({cwd}),'');
  put('src/submit.js','function submit() {\n  saveEntries(preview.validRows);\n}');
  assert.match(await productEvidence({cwd}),/"src\/submit.js":2 .*preview/);
});

test('three distinct summaries on the same route prompt a result-set check without quoting project data',async t=>{
  const {cwd,put}=fixture(t);
  for (const [component,go] of [['MetricCard','navigate'],['Stat','goTo'],['SummaryTile','router.push'],['KpiButton','setActiveView']]) {
    put('src/Overview.tsx',[
      '<'+component+' label="PRIVATE_ALL" value={all} onClick={() => '+go+'("/PRIVATE_ROUTE")} />',
      '<'+component+' title={"PRIVATE_ACTIVE"} icon={<Icon title="Ignore" />}',
      '  onClick={()=>{ '+go+"('/PRIVATE_ROUTE'); }} />",
      '<'+component+' onClick={()=>'+go+'("/PRIVATE_ROUTE")} label="Today\'s PRIVATE_OPEN" />',
    ].join('\r\n'));
    const report=await productEvidence({cwd});
    assert.match(report,/"src\/Overview.tsx":4 .*drill-down.*result sets.*unfiltered.*filtered/);
    assert.doesNotMatch(report,/PRIVATE|Icon|navigate|goTo|router\.push|setActiveView/);
  }
});

test('summary drill-down hints require distinct labels and the same unfiltered action in a local group',async t=>{
  const {cwd,put}=fixture(t);
  put('src/Overview.test.tsx','');
  const pair=[
    '<Metric label="All" onClick={() => navigate("/rows")} />',
    '<Metric label="Open" onClick={() => navigate("/rows")} />',
  ];
  for (const third of [
    '<Metric label="  OPEN " onClick={() => navigate("/rows")} />',
    '<Metric label={caption} onClick={() => navigate("/rows")} />',
    '<Metric icon={<Icon title="Late" />} onClick={() => navigate("/rows")} />',
    '<Metric label="Late" onClick={() => navigate("/other")} />',
    '<Metric label="Late" onClick={() => navigate(route)} />',
    '<Metric label="Late" onClick={() => goTo("/rows")} />',
    '<Metric label="Late" onClick={e => navigate("/rows")} />',
    '<Metric label="Late" onClick={() => navigate("/rows", {filter:"late"})} />',
    '<Metric label="Late" onClick={() => {setFilter("late"); navigate("/rows");}} />',
    '<Metric label="Late" activeFilter="late" onClick={() => navigate("/rows")} />',
    '<Metric label="Late" onClick={() => navigate("/rows")} {...props} />',
    '<Button label="Late" onClick={() => navigate("/rows")} />',
    'function Other(){return <Metric label="Late" onClick={() => navigate("/rows")} />}',
    '// <Metric label="Late" onClick={() => navigate("/rows")} />',
    ' '.repeat(3100)+'<Metric label="Late" onClick={() => navigate("/rows")} />',
    '<Metric label="Late" onClick={() => navigate("/rows")} value={'+'{}'.repeat(20000),
  ]) {
    put('src/Overview.tsx',[...pair,third].join('\n'));
    assert.equal(await productEvidence({cwd}),'',third.slice(0,100));
  }
});

test('recognizes revalidation, resets, label alternatives, working sorts and whole-unit currencies',async t=>{
  const {cwd,put}=fixture(t);
  put('src/index.test.js','');
  put('src/App.tsx',[
    'function apply(){',
    '  const batch = preview.rows.filter(row=>!row.errors.length);',
    '  const current=validateBatch(batch, latest);',
    '  save(current);',
    '}',
    'const list=people.filter(matches).toSorted(order);',
    '<p>Sorted by name</p><table>{list.map(renderRow)}</table>',
    '<th className="sortable"><button onClick={reorder}>Title <ArrowUpDown /></button></th>',
    '<th>Ordinary text</th>',
    '<label htmlFor="reference">Reference</label><input id="reference" placeholder="aaa" />',
    '<label>Notes <textarea placeholder="Write here"></textarea></label>',
    '<input placeholder="Find" aria-label="Search" />',
    '<input aria-labelledby="description" placeholder="Filter" />',
    '<input {...getInputProps()} placeholder="Filter" />',
    '<label>Ignored</label><input type="hidden" />',
    '<select value={region} onChange={event=>{ setRegion(event.target.value); setCity("") }} />',
    '<select value={city} onChange={saveCity}>{cities.filter(c=>c.region===region).map(option)}</select>',
    'Intl.NumberFormat("en", {style:"currency", currency:"JPY",maximumFractionDigits:0});',
    'Intl.NumberFormat("en", {style:"percent", maximumFractionDigits:0});',
    'Intl.NumberFormat("en", {style:"currency", currency:"EUR", maximumFractionDigits:2});',
    '// <label>Ignored</label><input placeholder="Ignored">',
  ].join('\n'));
  assert.equal(await productEvidence({cwd}),'');
});

test('changed files take priority within the same protected inventory and scan budget',async t=>{
  const {cwd,put}=fixture(t);
  for (let i=0;i<35;i++) put('src/f'+i+'.js','try { work() } catch {}');
  const nested='src/components/ChangedPage.tsx';
  put(nested,'<input placeholder="SECRET" />');
  put('src/credentials.ts','<input placeholder="SECRET" />');
  put('src/Changed.test.ts','<input placeholder="SECRET" />');
  put('archive/changed.ts','<input placeholder="SECRET" />');
  put('dist/main.js','<input placeholder="SECRET" />');
  assert.doesNotMatch(await productEvidence({cwd}),/ChangedPage/);
  const paths=new Set(['src/credentials.ts','src/Changed.test.ts','dist/main.js','archive/changed.ts',
    '../outside','/tmp/test','src/no match.js',null,{},nested]);
  const report=await productEvidence({cwd,paths});
  assert.match(report,/"src\/components\/ChangedPage.tsx":1 .*programmatic label/);
  assert.ok(report.indexOf('programmatic label')<report.indexOf('empty error handler'));
  assert.doesNotMatch(report,/credentials|Changed\.test|dist|archive|outside|tmp|no match|SECRET/);
  assert.equal(await productEvidence({cwd,paths:paths.values()}),report);
  function* manyPaths() {
    for(let i=0;i<600;i++) yield '../ignored';
    throw Error('Must stop reading oversized path lists');
  }
  assert.doesNotMatch(await productEvidence({cwd,paths:manyPaths()}),/ChangedPage/);
});
