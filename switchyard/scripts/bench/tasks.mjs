// Each task starts from a working, incomplete project. Only the starter files
// and the brief go into the worktree. Acceptance checks stay in the evaluator.
const node = (id,prompt,source,example,cases) => ({
  id,prompt:prompt+' Work in index.mjs. Preserve existing behavior. Run node --test before finishing.',
  files:{'package.json':JSON.stringify({name:id,private:true,scripts:{test:'node --test'}}),
    'index.mjs':source, 'public.test.mjs':"import {test} from 'node:test';\nimport assert from 'node:assert/strict';\n"+example},
  cases
});
export const tasks=[
  node('csv-import',
    'Fix the customer import parser. parse(text) returns rows of strings. Support LF and CRLF records, commas, double-quoted fields with embedded commas, newlines and doubled quote escapes. Preserve spaces and empty cells. Discard only the leading BOM. A final line break adds no extra row, an empty input gives []. Reject unclosed quotes, quotes inside bare fields and trailing junk after a closing quote with SyntaxError.',
    String.raw`export function parse(text) {
  return text.trim().split(/\r?\n/).map(line => line.split(','));
}
`,
    String.raw`import {parse} from './index.mjs';
test('flat rows',()=>assert.deepEqual(parse('a,b\nx,y\n'),[['a','b'],['x','y']]));
`,[
      ['regression',m=>{assert.deepEqual(m.parse('a,b\nx,y\n'),[['a','b'],['x','y']])}],
      ['BOM and CRLF',m=>{assert.deepEqual(m.parse('\ufeffa,b\r\nc,\ufeffd\r\n'),[['a','b'],['c','\ufeffd']])}],
      ['quoted fields',m=>{assert.deepEqual(m.parse('"Doe, Jo","said ""hi"""'),[['Doe, Jo','said "hi"']])}],
      ['line breaks',m=>{assert.deepEqual(m.parse('a,"one\r\ntwo\nthree"\r\nq,4'),[['a','one\r\ntwo\nthree'],['q','4']])}],
      ['empty and whitespace',m=>{assert.deepEqual(m.parse(''),[]);assert.deepEqual(m.parse(' ,"",a ,\n\n'),[[' ','','a ',''],['']])}],
      ['malformed fields',m=>{for(const s of ['"x','x"y','"a"b','"a""'])assert.throws(()=>m.parse(s),SyntaxError)}],
      ['round trip',m=>{const row=['😀','x\n"y"','  ','"','a,b',''];const csv=row.map(s=>'"'+s.replaceAll('"','""')+'"').join(',');assert.deepEqual(m.parse(csv),[row])}],
    ]),
  node('request-cache',
    'Repair our asynchronous request cache. createCache(load, ttl, now) exposes get(key) and invalidate(key). Share in-flight loads per key, cache all values including undefined, and expire exactly ttl milliseconds after successful completion. Keys must be independent. Rejections and synchronous loader throws must reject get and be retryable. Invalidating an in-flight entry detaches it without cancelling existing callers. Late success or failure must never overwrite or remove a replacement.',
    `export function createCache(load, ttl, now = Date.now) {
  const values = new Map();
  return {
    async get(key) {
      const hit = values.get(key);
      if (hit && now() < hit.until) return hit.value;
      const value = await load(key);
      values.set(key, {value, until:now()+ttl});
      return value;
    },
    invalidate(key) { values.delete(key); }
  };
}
`,
    `import {createCache} from './index.mjs';
test('hits',async()=>{let n=0;const c=createCache(async()=>++n,50,()=>0);assert.equal(await c.get('key'),1);assert.equal(await c.get('key'),1)});
`,[
      ['reuse',async m=>{let n=0;const c=m.createCache(()=>++n,30,()=>1);assert.equal(await c.get(1),1);assert.equal(await c.get(1),1);c.invalidate(1);assert.equal(await c.get(1),2)}],
      ['coalescing',async m=>{let n=0;const c=m.createCache(async()=>++n,30,()=>0);assert.deepEqual(await Promise.all([c.get('a'),c.get('a'),c.get('a')]),[1,1,1])}],
      ['synchronous reentry',async m=>{
        let nested,loads=0;
        const c=m.createCache(()=>{
          if (++loads===1) nested=c.get('a');
          return loads;
        },30,()=>0);
        const first=await c.get('a');
        assert.equal(loads,1);
        assert.deepEqual([first,await nested],[1,1]);
      }],
      ['completion clock',async m=>{let n=0,t=0;const c=m.createCache(async()=>{t+=70;return ++n},5,()=>t);await c.get(1);t+=4;assert.equal(await c.get(1),1);t++;assert.equal(await c.get(1),2)}],
      ['key identity',async m=>{let n=0;const c=m.createCache(async()=>{n++},40,()=>0);await Promise.all([c.get(0),c.get('0'),c.get('__proto__')]);await c.get('0');assert.equal(n,3)}],
      ['retry',async m=>{
        let n=0;
        const c=m.createCache(()=>{
          if (++n===1) throw Error('synchronous');
          if (n===2) return Promise.reject(Error('asynchronous'));
          return 7;
        },40,()=>0);
        await assert.rejects(c.get(2),/synchronous/);
        await assert.rejects(c.get(2),/asynchronous/);
        assert.equal(await c.get(2),7);
      }],
      // Each grader runs in a fresh process. Pass the branch as data, and
      // invalidate only once the loader has actually started.
      ...[false,true].map(reject=>[reject?'stale rejection':'stale success',async (m,fail)=>{
        let release, started, n=0;
        const began=new Promise(ok=>{started=ok});
        const old=new Promise((ok,bad)=>{release=()=>fail?bad(Error('old')):ok(1)});
        const c=m.createCache(()=>{if(++n!==1)return Promise.resolve(n);started();return old},50,()=>0);
        const first=c.get('x');await began;c.invalidate('x');
        assert.equal(await c.get('x'),2);release();
        if(fail)await assert.rejects(first,/old/);else assert.equal(await first,1);
        assert.equal(await c.get('x'),2);assert.equal(n,2);
      },reject]),
    ]),
  {id:'dispatch-board',prompt:'Finish this offline delivery dashboard in index.html. Keep the existing three deliveries and heading. Build a polished responsive interface with a labeled text search (#query) and a labeled status select (#status, values all, ready, late). Combine case-insensitive trimmed text and status filters instantly. Each visible delivery has data-delivery with its original number. Announce the numeric visible count via #count with aria-live. When empty show “No deliveries” and a button named Reset. Reset restores all rows and filters and focuses search. Make the controls keyboard usable, avoid horizontal overflow at 390px and 1280px, and use no external assets or dependencies.',
    files:{'index.html':`<!doctype html><html lang="en"><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Dispatch</title><h1>Today’s deliveries</h1><ul>
<li data-delivery="101">Atlas Press — Ready</li><li data-delivery="102">Baker Studio — Late</li><li data-delivery="103">Atlas Works — Late</li>
</ul></html>`},
    cases:['regression','accessible inputs','live count','trimmed search','intersecting filters','empty and keyboard reset','responsive widths']},
];
export const rules = 'Edit only the requested file in the current folder. No dependencies, network, external files, or background processes. Keep the tests intact. Do not inspect parent directories. Work autonomously and give a short handoff.';
