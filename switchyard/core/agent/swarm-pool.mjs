// One pool per desktop process, across projects and company switches.
// Only actual provider calls consume slots. Never reserve a whole turn.
import {availableParallelism,freemem,totalmem} from 'node:os';

export function machineSlots() {
  const mib=1024*1024;
  const free=process.availableMemory?.() || freemem();
  // Vendor processes spend most of their time waiting on the network.
  return Math.max(1,Math.min(48,availableParallelism()*2,
    Math.floor(totalmem()/(768*mib)),Math.floor(free/(384*mib))));
}

export function createPool(capacity) {
  let active=0,recheck;
  const waiting=new Set();
  function drain() {
    clearTimeout(recheck);
    while(waiting.size && active<Math.max(1,capacity())) {
      const next=waiting.values().next().value;
      waiting.delete(next);
      active++;
      next();
    }
    if(waiting.size) recheck=setTimeout(drain,2000);
  }
  return async function acquire(signal) {
    signal.throwIfAborted();
    await new Promise((resolve,reject)=>{
      const cancel=()=>{waiting.delete(start);if(!waiting.size) clearTimeout(recheck);reject(signal.reason);};
      const start=()=>{signal.removeEventListener('abort',cancel);resolve();};
      signal.addEventListener('abort',cancel,{once:true});
      waiting.add(start);
      drain();
    });
    return ()=>{active--;drain();};
  };
}
export const acquireSlot=createPool(machineSlots);
