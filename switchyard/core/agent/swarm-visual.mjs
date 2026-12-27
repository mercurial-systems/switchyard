// Use the same offline browser and opt-outs as a single Code session.
// Only inspect an entry associated with this change, never a stale build.
import {realpath} from 'node:fs/promises';
import {noPreview,selectEntry} from './code-workflow.mjs';

export function visualEnabled(checkWebsite,prompt,directions) {
  return typeof checkWebsite==='function' && !noPreview.test(prompt) && !noPreview.test(directions);
}

export async function renderChange({checkWebsite,cwd,files,changed,built,signal}) {
  if (!checkWebsite) return;
  const entries=files.filter(p=>/\.html?$/i.test(p) && !/^(?:dist|out|build|tests?|fixtures|__tests__)\//.test(p));
  const entry=built ? 'dist/index.html' : selectEntry(entries,new Set(changed),new Map());
  if (!entry) return;
  signal.throwIfAborted();
  try {
    const result=await checkWebsite({cwd:await realpath(cwd),entry,signal});
    signal.throwIfAborted();
    const issues=result.issues.slice(0,10).map(s=>String(s).slice(0,240));
    return {signature:result.signature,summary:result.summary.slice(0,1200),issues,strips:result.strips,images:result.screenshots};
  } catch {
    signal.throwIfAborted();
    return {unavailable:true,summary:'Offline browser unavailable. Layout and visuals remain unverified.',issues:[]};
  }
}

export function reviewerCaptures(visual,grant,source,seat,role) {
  const images=visual?.images;
  if (grant!==true || seat || (role!=='reviewer' && !(role==='repair' && visual?.designer===true && source.studioImages===true)) || !(source.kind==='builtin' && source.id==='codex' ||
      source.studioImages===true && (source.kind==='builtin' && source.id==='claude' || ['key','agent'].includes(source.kind))) ||
      !Array.isArray(images) || images.length!==2 || !images.every(b=>Buffer.isBuffer(b) &&
      b.length<=5*1024*1024 && b.subarray(0,8).toString('hex')==='89504e470d0a1a0a')) return;
  return images;
}
