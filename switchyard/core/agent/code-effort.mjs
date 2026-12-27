// Local triage has no authority to grant tools or run commands. A narrow
// request is only a candidate. Verification on the actual edit decides.
const risky=/\b(?:auth\w*|login|session\w*|access|security|permission\w*|crypto\w*|password\w*|secret\w*|payment\w*|bill(?:ing)?|money|price\w*|database|sql|migrat\w*|persist\w*|delete|remov\w*|network|fetch|server|webhook\w*|concurren\w*|async\w*|race|cache|promise\w*|await|invalidat\w*|parallel|thread\w*|lock\w*|retr(?:y|ies)|review\w*|audit\w*|specialist\w*|redesign|refactor|across|architect\w*|deploy\w*|release\w*)\b/i;
const change=/\b(?:fix|repair|correct|update|implement|adjust|change)\b/i;
const source=/^[\w-]+\.[cm]?js$/i;
export function focusedTarget({prompt,project,snapshot,web}) {
  if (web || project.web || concurrencyTask(prompt,web) || !project.complete || prompt.length>1200 ||
      !change.test(prompt) || risky.test(prompt) || !project.checks?.includes('node --test')) return;
  const names=[...snapshot.keys()];
  const modules=names.filter(p=>source.test(p) && !/^(?:test|spec)\./i.test(p));
  if (modules.length!==1 || !names.some(p=>/\.test\.[cm]?js$/i.test(p))) return;
  const [file]=modules;
  if (risky.test(file.replace(/[-_]/g,' ')) || !prompt.split(/[^a-zA-Z0-9_.-]+/).some(s=>s.replace(/\.$/,'')===file)) return;
  if (names.some(p=>p!==file && !/^(?:[\w.-]+\.test\.[cm]?js|package(?:-lock)?\.json|[\w.-]+\.md)$/i.test(p))) return;
  return file;
}

// Only complete TAP output and an unambiguous matching root file qualify.
// Ignore test-supplied diagnostic lines. A truncated or unfamiliar report
// can never count as proof for the early finish.
export function covered(output,file) {
  if (!file || output.includes('[output clipped]')) return false;
  const lines=output.trimEnd().split(/\r?\n/);
  const start=lines.indexOf('# start of coverage report');
  if (start<0 || lines.lastIndexOf('# start of coverage report')!==start ||
      lines.at(-1)!=='# end of coverage report') return false;
  const count=name=>{
    const matches=lines.slice(0,start).filter(l=>l.startsWith('# '+name+' '));
    const value=matches.length===1 ? matches[0].slice(name.length+3) : '';
    return /^\d{1,8}$/.test(value) ? Number(value) : NaN;
  };
  if (count('tests')<3 || count('tests')!==count('pass') ||
      ['fail','skipped','cancelled','todo'].some(k=>count(k)!==0)) return false;
  const rows=lines.slice(start).filter(l=>l.startsWith('# ')).map(l=>l.slice(2).split('|').map(s=>s.trim()))
    .filter(row=>row[0]===file);
  return rows.length===1 && rows[0].length===5 && rows[0][4]==='' &&
    rows[0].slice(1,4).every(x=>x==='100.00');
}

// Add a targeted probe to the full review for concurrency work.
export function concurrencyTask(prompt,web) {
  return !web && /\b(?:in[- ]flight|concurren\w*|race conditions?|async(?:hronous)?|promises?|parallelism|deadlocks?)\b/i.test(prompt);
}

export const concurrencyProbe='For concurrent work, check reentry before the first await. A caller-supplied function may call back synchronously or throw before returning. Test that interleaving as well as delayed settlement, cancellation and retry where relevant.';

// Shape the cost of the response without truncating an answer or a patch.
// Explanations, reports and other user-requested deliverables take priority.
const longForm=/\b(?:explain\w*|walk[ -]?through|tutorial|report|document\w*|essay|why|detailed|proposal|compare|analysis|examples?|step.by.step|teach|print|show|return (?:the )?(?:complete|entire|full) (?:code|file))\b/i;
export function deliveryGuide(prompt) {
  if (!change.test(prompt) || longForm.test(prompt)) return '';
  return 'Batch independent reads. Make the smallest complete patch. Combine related checks in one run when possible. Avoid echoing source, logs or the plan. Unless asked otherwise, finish in two short sentences covering changes, checks and unresolved risks. Never shorten required code, tests or requested deliverables.';
}

// A zero-failure count is neutral. It never proves success by itself:
// the independent test and coverage gates still have to pass.
export function finishedReport({text,plan}) {
  if (!text?.trim() || plan?.some(step=>step.status!=='completed')) return false;
  const status=text.replace(/\b\d+[ \t]+(?:tests?[ \t]+)?passed[,;][ \t]*0[ \t]+failed(?=$|[.,;)\r\n])/gi,'');
  return !/\b(?:blocked|incomplete|unverified|unable|cannot|could not|failed|remaining work|todo|not run)\b/i.test(status);
}
