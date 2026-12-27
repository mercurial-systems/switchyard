// Local signals for Deep build. A specification can select existing review
// questions, never supply commands, permissions, provider text or test names.
import {positive} from './design-skills.mjs';
import {lstat} from 'node:fs/promises';
import {workspaceTools} from './tools.mjs';

const requirements = [
  ['boundaries', /\b(?:conflicts?|overlaps?|limits?|capacities|capacity|thresholds?|availability|constraints?)\b/i, /conflict|overlap|boundary|adjacen|exact|capacity|limit|threshold|unavailable/i,
    'Exercise just below, at and above each boundary in both orders. Reject invalid edits as well as additions, explain why, and check the original data survives.'],
  ['recovery', /\b(?:undo|redo|restore|recover(?:y)?)\b/i, /undo|redo|restor|recover/i,
    'Reverse one change after an unrelated edit. Check identity, linked fields and derived totals, then repeat after reopening where applicable.'],
  ['relationships', /\b(?:linked|related|associated|relationships?|move|reassign|replace|without losing|without dropping)\b/i, /relat|link|reassign|replace|move|switch|change|preserv/i,
    'Edit the parent or move the selection. Reopen both ends of the relationship and verify no dependent data was lost, orphaned or duplicated.'],
  ['durability', /\b(?:persist\w*|storage|reloads?|offline|saved?|after refresh)\b/i, /reload|storage|persis|refresh|quota|offline/i,
    'Test an edit after a refresh, then separately simulate an unavailable store and a failed write. In disposable storage try malformed data and an older schema. Verify visible feedback, recoverability before overwrites and usable in-memory state.'],
  ['time', /\b(?:time ?zones?|calendar|deadlines?|duration|start and end|date range|due dates?|chronological\w*)\b/i, /midnight|timezone|time.zone|date|duration|chronolog|overnight|rollover/i,
    'Use out-of-order inputs, a midnight crossing and another client time zone. Check displayed dates, units, sorting, totals and grouping against independent examples. For conflicting intervals try both input orders. Assert the explanation names the correct cause, direction and records as well as the decision.'],
  ['navigation', /\b(?:deep[ -]?links?|browser back|permalinks?|reopenable|history|back button)\b/i, /goBack|popstate|hashchange|deep.?link|history|location|permalink|back button/i,
    'Open a detail URL in a fresh context. Test Back and Forward after filtering, including scroll position and focus restoration.'],
  ['discovery', /\b(?:search|filter\w*|sorting|sort by)\b/i, /search|filter|sort|reset|query/i,
    'Combine a non-primary search field with two filters. Verify mixed case, zero matches, reset, result counts, correct order and return from a result. Toggle sorting twice on unsorted data. Compare the first and last visible values in both directions.'],
  ['exchange', /\b(?:import|export|csv|spreadsheets?)\b/i, /import\W+(?:file|row|data)|export\W+(?:file|row|data)|csv|round.?trip|spreadsheet/i,
    'Round-trip a record with punctuation and Unicode. Mix valid, duplicate and malformed inputs. Compare preview, committed count and re-imported values.'],
  ['keyboard', /\b(?:keyboard|focus|accessible|escape|screen readers?)\b/i, /keyboard|keypress|keydown|activeElement|focus|escape|tabIndex/i,
    'Complete a critical path with keys only. Check focus appearance, order, modal containment, Escape and where focus lands after dismissal.'],
  ['touch', /\b(?:phones?|mobile|touch|responsive)\b/i, /touch|mobile|viewport|isMobile|screen.width|phone/i,
    'Perform the whole task at a small touch viewport. Confirm no clipped action, nested scroll trap, hover dependency or keyboard obstruction.'],
];
const named = /(?:^|[\s("'‘“\x60])((?:docs\/)?(?:brief|spec|specification|requirements|prd|design|acceptance)(?:\.md|\.txt))(?=$|[\s)"'’”\x60,;!?]|[.](?:\s|$))/ig;
const testPath = /(?:^|\/)(?:tests?|__tests__|e2e|spec)\/|(?:^|[./_-])(?:test|spec|smoke|e2e)(?:[._-]|$)/i;
const eligible = /^(?:[\w-]+\/)*[\w.-]+\.[cm]?[jt]sx?$/i;

async function readSmall(preview,path,limit,signal) {
  signal.throwIfAborted();
  try {
    const size=(await lstat(await preview.resolve(path))).size;
    if (size && size<=limit) {
      const text=await preview.text(path);
      if (Buffer.byteLength(text)<=limit) return text;
    }
  } catch { /* Inaccessible files contribute no evidence. */ }
  finally { signal.throwIfAborted(); }
  return '';
}

// An exclusion can govern a list, cross newlines or follow the filename.
// If its scope is unclear, omit the optional read rather than guessing.
const exclusion=/\b(?:ignore|skip|except|avoid|exclude|excluded|no|not|never|without|instead of|don['’]?t|cannot|forbidden|off[- ]limits|private)\b/i;
function restricted(text) {
  const from=text.search(exclusion);
  if (from<0) return false;
  if (/\b(?:private|off[- ]limits|forbidden|excluded)\b/i.test(text)) return true;
  const tail=text.slice(from);
  return /\b(?:read\w*|access\w*|inspect\w*|open\w*|look|scan\w*|load\w*|files?|documents?|briefs?|specs?|folders?)\b/i.test(tail)
    || !tail.matchAll(named).next().done;
}

export async function taskContract({cwd,signal,prompt,history=[]}) {
  const {preview}=workspaceTools({roots:{role:cwd},signal});
  const request=prompt.slice(0,16000);
  const files=new Set();
  if (request===prompt && !restricted(prompt) && !history.some(m=>m.role==='user' && restricted(m.content))) {
    for (const match of request.matchAll(named)) {
      files.add(match[1]);
      if (files.size===2) break;
    }
  }
  let scope=positive(request);
  for (const path of files) scope+='\n'+positive(await readSmall(preview,path,32768,signal));
  const topics=requirements.filter(([,trigger])=>trigger.test(scope));
  const design=[];
  if (/\b(?:art[- ]directed|artwork|posters?|illustrations?|imagery|album covers?|visual identity)\b/i.test(scope)) design.push('artwork');
  if (/\b(?:calendars?|timeline|itinerary|agenda|schedules?|scheduling|timetable)\b/i.test(scope)) design.push('schedule');
  if (/\b(?:charts?|metrics|graphs?|analytics|visuali[sz]ations?|dashboard|kpis?)\b/i.test(scope)) design.push('chart');
  if (/\b(?:boards?|collections?|list|table|grid|kanban|pipeline)\b/i.test(scope)) design.push('collections');
  if (/\b(?:motion|transitions?|animation)\b/i.test(scope)) design.push('motion');
  if (/\b(?:forms?|dialog|modal|data entry|edit(?:ing)?|input fields?)\b/i.test(scope)) design.push('forms');
  const plan=topics.map(([name,,,question])=>'- '+name+' · '+question);
  return {
    design,
    plan:plan.length ? ['Acceptance probes. Apply only where relevant and allowed by the user. Use the real interface where available. Retain repeatable checks for the highest-risk transitions.',...plan].join('\n') : '',
    async gaps(paths,{interactions=true}={}) {
      if (!topics.length) return '';
      const seen=new Set();
      let count=0,remaining=192*1024,browser=false,interactionTest=false;
      for (const path of paths) {
        if (!testPath.test(path) || !eligible.test(path) || path.length>120 ||
            /secret|private|credential|password|token|auth|config|settings|api[-_]?key/i.test(path)) continue;
        if (++count>12 || !remaining) break;
        const sample=await readSmall(preview,path,Math.min(65536,remaining),signal);
        remaining-=Buffer.byteLength(sample);
        const ui=/\b(?:page|cy|browser)\.(?:goto|visit|getByRole|locator|click|waitFor|url|findByRole)\s*\(/i.test(sample);
        browser ||= ui;
        if (ui && /\.(?:click|dblclick|press|tap|fill|check|selectOption|type|dragTo)\s*\(/.test(sample) &&
            /\b(?:assert(?:\.\w+)?|expect|should)\s*\(/.test(sample)) interactionTest=true;
        for (const [name,,marker] of topics) if (marker.test(sample)) seen.add(name);
      }
      const missed=topics.map(([name])=>name).filter(name=>!seen.has(name));
      if (!missed.length && (!interactions || interactionTest)) return '';
      return [
        'Limited scan of changed JS/TS tests only. This cannot establish coverage. Check existing tests and actual behavior before deciding what to add.',
        ...(interactions && !browser?['No browser journey detected in the sample. When permitted, run real controls with available local tools, assert user-visible outcomes and keep reusable regression tests.']:[]),
        ...(interactions && browser && !interactionTest?['Browser code appeared without both an input action and an assertion in the same sampled test file. A screenshot alone cannot confirm a working control. Check helper files and verify the resulting state.']:[]),
        ...(missed.length?['No test signals for '+missed.join(', ')+'. Verify relevant gaps, including the unhappy path.']:[]),
      ].join('\n');
    }
  };
}
