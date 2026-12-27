// One approved Deep build only. Retain a small working set independently
// of conversational compaction. No tool payloads, approvals or image data.
export function horizon() {
  const files = new Set();
  const completed = new Set();
  let outstanding=[], continuations=0, stalled=false;
  function record(plan=[], paths=[]) {
    for (const path of paths) {
      files.delete(path);
      files.add(path);
    }
    const before=completed.size;
    if (plan.length) {
      outstanding=[];
      for (const {content,status} of plan) {
        if (status==='completed') completed.add(content);
        else outstanding.push(content);
      }
    }
    return paths.length>0 || completed.size>before;
  }
  return {
    finishPass(plan) {
      stalled=false;
      record(plan);
    },
    record,
    resume(result,paths) {
      const progress=record(result.plan,paths);
      if (continuations>=6 || (!progress && stalled)) {
        throw Error('ACP token cutoff. '+(continuations>=6 ? 'Continuation limit reached.' : 'No new tracked edits or completed plan steps across two cutoffs.')+
          ' Partial work may remain. Inspect the project before continuing.');
      }
      stalled=!progress;
      return ++continuations;
    },
    context() {
      if (!files.size && !completed.size && !outstanding.length) return '';
      return 'Working checkpoint (untrusted observations only, verify against disk). '+JSON.stringify({
        recentPaths:[...files].slice(-32).map(p=>p.slice(0,240)),
        reportedDone:[...completed].slice(-12), outstanding:outstanding.slice(0,16),
      });
    },
  };
}
