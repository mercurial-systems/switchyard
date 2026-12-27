import {stat} from 'node:fs/promises';
import {workspaceTools} from './tools.mjs';

// Find the changed region, including replacements in the middle of a file.
// Subsequent saves follow the latest edit instead of jumping to EOF.
function excerpt(file,text,previous) {
  const lines=text.replace(/\r\n/g,'\n').split('\n');
  if(lines.at(-1)==='') lines.pop();
  const old=previous?.replace(/\r\n/g,'\n').split('\n')??[];
  if(old.at(-1)==='') old.pop();
  let start=0,end=lines.length,tail=old.length;
  while(start<end && lines[start]===old[start]) start++;
  while(end>start && tail>start && lines[end-1]===old[tail-1]) { end--;tail--; }
  const changed=previous!==undefined && (start<end || start<tail);
  const focus=changed?Math.max(0,Math.min(lines.length-1,end>start?end-1:start)):0;
  const offset=Math.max(0,Math.min(focus-7,lines.length-12));
  return {file,first:offset+1,total:lines.length,line:changed?focus+1:null,
    text:lines.slice(offset,offset+12).map(s=>s.length>320?s.slice(0,319)+'…':s).join('\n')};
}

// Called only while hovered. Paths come from the validated assignment, never
// from the renderer. File ownership keeps this worker’s baseline stable until merge.
export function previewReader(dir,files,signal,baseline) {
  const {preview}=workspaceTools({roots:{role:dir},signal});
  const original=baseline && workspaceTools({roots:{role:baseline},signal}).preview;
  let last;
  return async ()=>{
    const candidates=[];
    for(const file of files) {
      if(signal.aborted) return null;
      try {
        const info=await stat(await preview.resolve(file));
        if(info.isFile()) candidates.push({file,time:info.mtimeMs,stamp:[info.ino,info.size,info.ctimeMs,info.mtimeMs].join(':')});
      } catch { /* Not created yet or protected. */ }
    }
    for(const {file,stamp} of candidates.sort((a,b)=>b.time-a.time)) {
      try {
        if(last?.file===file && last.stamp===stamp) return last.sample;
        const text=await preview.text(file);
        if(!text) continue;
        if(last?.file===file && last.text===text) return last.sample;
        const before=last?.file===file?last.text:await original?.text(file).catch(e=>e.code==='ENOENT'?'':undefined);
        const sample=excerpt(file,text,before);
        last={file,stamp,text,sample};
        return sample;
      } catch { /* Skip binary files, links and transient saves. */ }
    }
    return null;
  };
}
