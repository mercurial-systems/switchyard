import {_electron,expect} from '@playwright/test';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import electron from 'electron';
import assert from 'node:assert/strict';

const root=await mkdtemp(join(tmpdir(),'community-start-'));
const profile=join(root,'profile');
let app;
try {
  for(const cmd of ['gemini','grok','devin','qwen','opencode'])
    await writeFile(join(root,cmd),'#!/bin/sh\nexit 0\n',{mode:0o700});
  for(let i=0;i<2;i++){
    const binary=process.env.SWITCHYARD_FRAME_APP;
    app=await _electron.launch({executablePath:binary||electron,
      args:[...(binary?[]:[resolve(import.meta.dirname,'..')]),'--user-data-dir='+profile],
      env:{HOME:root,PATH:root+':'+process.env.PATH,DISPLAY:process.env.DISPLAY,XAUTHORITY:process.env.XAUTHORITY,
        LD_LIBRARY_PATH:process.env.LD_LIBRARY_PATH,XDG_CONFIG_HOME:root,XDG_DATA_HOME:root,SHELL:'/bin/false',
        SWITCHYARD_WORK_ROOT:join(root,'work'),SWITCHYARD_HARNESS_HOME:join(root,'engine')}});
    const page=await app.firstWindow();
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    if(!i){
      const start=page.getByRole('button',{name:'Start coding'});
      await start.waitFor({timeout:30000});
      await start.click();
      await page.locator('.sy-setup:visible').first().waitFor({timeout:45000});
    } else {
      await page.waitForFunction(()=>!!document.querySelector('.side, [data-sy-id="rail.raise"], .cx-root, .sidebar, .stage'),null,{timeout:30000});
      await expect(page.getByRole('button',{name:'Start coding'})).toHaveCount(0);
    }
    const data=await page.evaluate(async()=>{
      const api=window.switchyard;
      const state=await api.models('state');
      let denied=false;
      try {await api.models('enable',{id:'custom',command:'other'});} catch {denied=true;}
      return {ids:state.sources.map(s=>s.id).sort(),account:!!api.account,denied};
    });
    assert.deepEqual(data,{ids:['claude','codex','devin','gemini','grok'],account:false,denied:true});
    assert.deepEqual(errors,[]);
    console.log(i?'Local workspace restored':'Fresh install reached Code and Models',data.ids);
    await app.close();app=null;
  }
} finally {await app?.close();await rm(root,{recursive:true,force:true});}
