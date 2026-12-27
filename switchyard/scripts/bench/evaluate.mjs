import {spawnSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {readFileSync, readdirSync, lstatSync, writeFileSync, realpathSync, mkdtempSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

function gradeNode(task,dir) {
  return task.cases.map(([name,run,arg])=>{
    // Isolate each case, keep the grader out of the worktree, and require a
    // completion signal. Exiting with status 0 during import isn't a pass.
    const token=randomUUID();
    const input=[
      "import strict from 'node:assert/strict'; import {writeSync} from 'node:fs';",
      "const assert=Object.freeze({...strict}); const report=writeSync.bind(null,3);",
      "const m=await import('./index.mjs');",
      "await ("+String(run)+")(m,"+JSON.stringify(arg)+");",
      "report("+JSON.stringify(token)+");",
    ].join('\n');
    const result=spawnSync(process.execPath,['--permission','--allow-fs-read='+dir,'--input-type=module'],{
      cwd:dir,env:{},input,timeout:3000,killSignal:'SIGKILL',maxBuffer:30000,stdio:['pipe','pipe','pipe','pipe']});
    return {name,pass:!result.error && result.status===0 && result.output[3]?.toString()===token};
  });
}

async function gradeWeb(task,file) {
  const {chromium,expect:assertion}=await import('@playwright/test');
  const expect=assertion.configure({timeout:1500});
  const browser=await chromium.launch({channel:process.env.BENCH_BROWSER || 'chrome',headless:true});
  const checks=[];
  try {
    const html=readFileSync(file);
    const context=await browser.newContext({offline:true,serviceWorkers:'block',viewport:{width:1280,height:800}});
    context.setDefaultTimeout(1500);
    const page=await context.newPage();
    let offline=true;
    await context.route('**/*',route=>{
      const request=route.request();
      if(request.url()==='http://fixture.test/' && request.isNavigationRequest() && request.frame()===page.mainFrame()) {
        return route.fulfill({contentType:'text/html',body:html});
      }
      offline=false;
      return route.abort();
    });
    await context.routeWebSocket('**/*',ws=>{offline=false;return ws.close()});
    const rows=page.locator('[data-delivery]:visible');
    const query=page.locator('#query'), status=page.locator('#status');
    const count=page.locator('#count:is([aria-live="polite"],[aria-live="assertive"])');
    const visible=()=>rows.evaluateAll(es=>es.map(e=>e.dataset.delivery).sort());
    const matches=async expected=>{
      await expect.poll(visible,{timeout:800}).toEqual(expected);
    };
    const all=['101','102','103'];
    const check=async (fn,requiresControls=true)=>{
      let pass=false;
      try {
        // Don't let a broken search or Reset contaminate other scores.
        await page.goto('http://fixture.test/',{waitUntil:'load',timeout:3000});
        if(!requiresControls || await query.count()===1 && await status.count()===1) {
          await fn();
          pass=true;
        }
      } catch { /* Missing elements, failed assertions or a timeout fail this case. */ }
      checks.push({name:task.cases[checks.length],pass});
    };
    await check(async()=>{
      await matches(all);
      await expect(page.getByRole('heading',{name:/^today[’']s deliveries$/i})).toBeVisible();
      for(const [id,name,state] of [['101','Atlas Press','Ready'],['102','Baker Studio','Late'],['103','Atlas Works','Late']]) {
        const row=page.locator('[data-delivery="'+id+'"]:visible');
        await expect(row).toContainText(name,{ignoreCase:true,useInnerText:true});
        await expect(row).toContainText(state,{ignoreCase:true,useInnerText:true});
      }
    },false);
    await check(async()=>{
      for(const field of [query,status]) {
        await expect(field).toBeVisible();
        await expect(field).toBeEnabled();
        await expect(field).toHaveAccessibleName(/\S/);
        expect(await field.evaluate(e=>e.tabIndex>=0)).toBe(true);
      }
      await expect(query).toBeEditable();
      expect(await query.evaluate(e=>e.matches('input[type=search],input[type=text],input:not([type])'))).toBe(true);
      expect(await status.evaluate(e=>e.matches('select') && ['all','ready','late'].every(s=>[...e.options].some(o=>o.value===s && !o.disabled)))).toBe(true);
    });
    await check(async()=>{
      await expect(count).toHaveText(/\b3\b/);
      await status.selectOption('ready');await matches(['101']);
      await expect(count).toHaveText(/\b1\b/);
      await status.selectOption('late');await matches(['102','103']);
      await expect(count).toHaveText(/\b2\b/);
      await query.fill('Nobody matches');
      await expect(count).toHaveText(/\b0\b/);
    });
    await check(async()=>{
      await query.fill('  aTLas ');await matches(['101','103']);
      await query.fill('bAKER');await matches(['102']);
    });
    await check(async()=>{
      await query.fill('Atlas');await status.selectOption('late');await matches(['103']);
      await status.selectOption('ready');await matches(['101']);
      await query.fill('Baker');await matches([]);
    });
    await check(async()=>{
      await status.selectOption('late');await query.fill('Nothing matches');await matches([]);
      await expect(page.locator('body')).toContainText(/no deliveries/i,{useInnerText:true});
      const reset=page.getByRole('button',{name:/^reset$/i});
      await expect(reset).toBeVisible();
      expect(await reset.evaluate(e=>e.tabIndex>=0)).toBe(true);
      await reset.press('Enter');await matches(all);
      await expect(status).toHaveValue('all');
      await expect(query).toHaveValue('');
      await expect(query).toBeFocused();
    });
    await check(async()=>{
      for(const width of [1280,390]){
        await page.setViewportSize({width,height:820});
        await matches(all);
        expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1 && ['query','status'].every(id=>{
          const r=document.getElementById(id).getBoundingClientRect();
          return r.width>0 && r.height>0 && r.left>=-1 && r.right<=innerWidth+1;
        }))).toBe(true);
      }
    });
    // A UI that relies on blocked requests does not meet the offline brief.
    if(!offline)checks[0].pass=false;
  } finally {await browser.close();}
  return checks;
}

// Recreate only the target file in a clean project before grading. Agent-added
// packages, tests and configuration never enter the evaluator.
export async function evaluate(task,cwd){
  const name=task.id==='dispatch-board'?'index.html':'index.mjs';
  const dir=realpathSync(mkdtempSync(join(tmpdir(),'sy-score-')));
  try{
    const file=join(dir,name),src=join(cwd,name);
    const st=lstatSync(src);
    if(!st.isFile()||st.nlink!==1||st.size>524288)throw Error('Invalid output file');
    const bytes=readFileSync(src);
    writeFileSync(file,bytes);
    const checks=name==='index.html'?await gradeWeb(task,file):gradeNode(task,dir);
    const intact=readdirSync(cwd).every(n=>Object.hasOwn(task.files,n)) && Object.keys(task.files).filter(n=>n!==name).every(n=>{
      try{
        const path=join(cwd,n),stat=lstatSync(path);
        return stat.isFile() && stat.nlink===1 && stat.size===Buffer.byteLength(task.files[n]) && readFileSync(path,'utf8')===task.files[n];
      }catch{return false;}
    });
    const pass=checks.filter(c=>c.pass).length;
    return {pass,total:task.cases.length,complete:task.cases.length>0&&pass===task.cases.length&&intact,intact,
      failed:checks.filter(c=>!c.pass).map(c=>c.name),sha256:createHash('sha256').update(bytes).digest('hex')};
  }finally{rmSync(dir,{recursive:true,force:true});}
}
