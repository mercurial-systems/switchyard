import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {start} from '../electron/updates.cjs';
test('release update checks coalesce and defer installation to normal quit',t=>{
  const app=Object.assign(new EventEmitter(),{isPackaged:true,getVersion:()=> '1.2.3'});
  t.after(()=>app.emit('before-quit'));
  let count=0;
  const updater=Object.assign(new EventEmitter(),{
    setFeedURL({url}){assert.equal(url,'https://updates.example/darwin/arm64/1.2.3');},
    checkForUpdates(){count++;}
  });
  const notes=[];
  const options={app,updater,dialog:{async showMessageBox({message}){notes.push(message);}},platform:'darwin',arch:'arm64'};
  for(const feed of [undefined,'http://updates.example','https://user@updates.example','https://updates.example/path'])
    assert.equal(start({...options,feed}),undefined);
  const check=start({...options,feed:'https://updates.example'});
  check();check();assert.equal(count,1);
  updater.emit('error',Error('private'));check();assert.equal(count,2);
  updater.emit('update-downloaded');check();assert.equal(count,2);
  assert.doesNotMatch(notes.join(),/private/);
  assert.match(notes.at(-1),/quit/);
});
