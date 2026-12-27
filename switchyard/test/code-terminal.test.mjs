import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { create } from '../electron/code-terminal.cjs';

function fixture(t) {
  const path = realpathSync(mkdtempSync(join(tmpdir(),'sy-tty-')));
  const project = {id:'studio',path};
  const sessionId = randomUUID();
  const events = [];
  const terminal = create();
  const doc = {win:{isDestroyed:()=>false,webContents:{send:(channel,event)=>{
    assert.equal(channel,'switchyard:code:terminal');
    assert.equal(event.sessionId,sessionId);
    events.push(event);
  }}}};
  const permission = {getProject:async()=>project, current:()=>true, confirm:async()=>true};
  const send = (action,args={},owner=doc)=>terminal.invoke(owner,
    {sessionId,projectId:project.id,cols:80,rows:24,action,...args},permission);
  t.after(()=>{
    terminal.close(doc);
    rmSync(path,{force:true,recursive:true});
  });
  return {terminal,doc,project,permission,send,events};
}

test('Only an approved terminal can open, and it is tied to the current project and document',async t=>{
  const {permission,send,project,events}=fixture(t);
  permission.confirm=async()=>false;
  await assert.rejects(send('start',{cols:0}), /size/);
  await assert.rejects(send('start'), /canceled/);
  await assert.rejects(send('write',{data:'ignored'}), /closed/);
  let currentProject=project;
  permission.getProject=async()=>currentProject;
  permission.confirm=async()=>{
    currentProject={...project,path:project.path+'-new'};
    return true;
  };
  await assert.rejects(send('start'), /project changed/);
  let current=true;
  permission.current=()=>current;
  permission.confirm=async()=>{
    current=false;
    return true;
  };
  await assert.rejects(send('start'), /project changed/);
  assert.deepEqual(events,[]);
});

test('Closing the project during approval cancels pending launches',async t=>{
  const {terminal,doc,send,permission}=fixture(t);
  permission.confirm=async()=>{
    terminal.close(doc);
    return true;
  };
  await assert.rejects(send('start'), /project changed/);
});

test('Terminal starts a real PTY in the grant, applies resize, and isolates input', async t=>{
  const {send,project,events,terminal,doc}=fixture(t);
  const home=process.env.HOME;
  t.after(()=>{ if(home) process.env.HOME=home; else delete process.env.HOME; });
  process.env.HOME=project.path;
  const result=await send('start',{cwd:'ignored',command:'ignored'});
  assert.ok(result.shell);
  await assert.rejects(send('start'), /already has/);
  await assert.rejects(send('write',{sessionId:randomUUID(),data:'ignored'}), /closed/);
  await assert.rejects(send('write',{data:'ignored'},{...doc}), /closed/);
  await assert.rejects(send('write',{data:'a'.repeat(65537)}), /Invalid terminal/);
  await send('resize',{cols:104,rows:32});
  const win=process.platform==='win32';
  await send('write',{data:win?'cd\recho READY\rexit 7\r':'pwd\rstty size\rexit 7\r'});
  for(let i=0;i<400 && events.at(-1)?.exitCode===undefined;i++) await delay(15);
  const text=events.map(e=>e.data).join('');
  assert.ok(text.includes(project.path));
  if (!win) assert.match(text,/32 104/);
  assert.equal(events.at(-1)?.exitCode,7);
  await assert.rejects(send('write',{data:'ignored'}), /closed/);
  await send('start');
  terminal.close(doc,project.id);
  await assert.rejects(send('write',{data:'ignored'}), /closed/);
});
