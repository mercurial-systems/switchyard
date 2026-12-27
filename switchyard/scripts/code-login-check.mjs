// Local OAuth simulation. No real account, provider requests or credentials.
// The fixture CLI owns its loopback callback just like a subscription CLI.
import { _electron, expect } from '@playwright/test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import electron from 'electron';
import { createWorkspace, draftOrg } from '../core/setup.mjs';
if(process.platform==='win32') process.exit(0);
const temp=realpathSync(mkdtempSync(join(tmpdir(),'sy-login-')));
const profile=join(temp,'profile'), project=join(temp,'project'), home=join(temp,'company');
const binary=process.env.SWITCHYARD_FRAME_APP;
const cwd=resolve(import.meta.dirname,'..');
let app;
try {
  mkdirSync(project);
  createWorkspace(home,draftOrg({company:'Northlight',founder:{name:'Sam'},stage:'building',industry:'saas',
    what:'Calendar',customers:'Businesses',goal:'Launch',tools:[]}));
  writeFileSync(join(temp,'claude'),`#!/usr/bin/env node
const fs=require('node:fs');
const file=name=>require('node:path').join(__dirname,name);
const send=o=>console.log(JSON.stringify(o));
const args=process.argv.slice(2);
if(args.includes('--input-format')){
  process.stdin.once('data',()=>send({type:'control_response',response:{request_id:'models',
    response:{models:[{value:'fixture-login-model',displayName:'Fixture'}]}}}));
} else if(args.join(' ')==='auth login --claudeai'){
  const server=require('node:http').createServer((req,res)=>{
    if(req.url==='/complete'){
      fs.writeFileSync(file('connected'),'ok');
      res.setHeader('Connection','close'); res.end('Done',()=>process.exit(0));
    }else res.end('<a href="/complete">Finish local sign-in</a>');
  }).listen(0,'127.0.0.1',()=>fs.writeFileSync(file('port'),String(server.address().port)));
} else if(args.join(' ')==='auth status --json'){
  fs.writeFileSync(file('checked'),'yes');
  send({loggedIn:fs.existsSync(file('connected')) || fs.existsSync(file('saved'))});
} else {
  fs.readFileSync(0);
  if(!args.includes('fixture-login-model')) process.exit(1);
  if(fs.existsSync(file('connected'))) send({type:'result',subtype:'success',result:'Recovered request.'});
  else send({type:'result',subtype:'error',is_error:true,result:'Failed to authenticate: OAuth session expired and could not be refreshed'});
}`,{mode:0o700});
  writeFileSync(join(temp,'codex'),'#!/bin/sh\nexit 1\n',{mode:0o700});
  app=await _electron.launch({cwd,executablePath:binary||electron,args:[...(binary?[]:[cwd]),'--user-data-dir='+profile],
    env:{...process.env,HOME:temp,SHELL:'/bin/false',PATH:temp+':'+process.env.PATH,
      SWITCHYARD_HOME:home,SWITCHYARD_STATE_DIR:join(temp,'state'),SWITCHYARD_SMOKE:'1',
      SWITCHYARD_SMOKE_RUNS:'1',SWITCHYARD_SMOKE_DISCOVERY:'1',SWITCHYARD_SMOKE_ROUTES:'home',
      SWITCHYARD_SMOKE_WAIT:'120000',SWITCHYARD_SMOKE_SHOTS:temp,SWITCHYARD_DEV_URL:'',SWITCHYARD_DIST:''}});
  const win=await app.firstWindow();
  const existing=process.argv.includes('--existing');
  if(existing) writeFileSync(join(temp,'saved'),'yes');
  const ui=n=>win.locator('[data-code="'+n+'"]:visible').first();
  await app.evaluate(({dialog},folder)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[folder]});},project);
  await win.locator('[data-mode="code"]:visible').first().click();
  await ui('open-folder').click();
  await ui('model').click();
  await win.locator('[data-provider="claude"][data-model="fixture-login-model"]:visible').click({timeout:10000});
  await ui('prompt').fill('Read my calendar.');
  await ui('submit').click();
  if(existing) {
    await expect(ui('recovery')).toContainText('found a saved session');
    expect(existsSync(join(temp,'port'))).toBe(false);
    writeFileSync(join(temp,'connected'),'ok');
  } else {
    await expect(ui('login')).toBeVisible();
    await ui('login').click();
    await expect(ui('login-cancel')).toBeVisible();
    await ui('login-cancel').click();
    await expect(ui('login')).toBeVisible();
    rmSync(join(temp,'port'),{force:true});
    await ui('login').click();
    await expect.poll(()=>existsSync(join(temp,'port'))).toBe(true);
    const port=Number(readFileSync(join(temp,'port'),'utf8'));
    const ready=app.waitForEvent('window');
    await app.evaluate(({BrowserWindow},port)=>{
      const other=new BrowserWindow({webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true}});
      other.loadURL('http://127.0.0.1:'+port+'/');
    },port);
    const browser=await ready;
    await browser.getByText('Finish local sign-in').click();
    await expect(ui('recovery')).toContainText('Signed in to Claude Code',{timeout:12000});
    await expect.poll(()=>app.evaluate(({BrowserWindow})=>BrowserWindow.getFocusedWindow()?.webContents.getURL().startsWith('file:'))).toBe(true);
  }
  expect(existsSync(join(temp,'checked'))).toBe(true);
  await ui('resume').click();
  await expect(ui('transcript')).toContainText('Recovered request.');
  console.log(existing?'Saved CLI sign-in recognized without browser, checkpoint resumed':'Expired session, cancel, login callback, status, window focus and checkpoint retry passed');
} finally {
  try {await app?.close();} finally {rmSync(temp,{recursive:true,force:true});}
}
