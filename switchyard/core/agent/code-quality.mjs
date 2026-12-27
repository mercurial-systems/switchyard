// Optional product review. Treat all project data as untrusted. Only the fixed
// observations below and conservative, grant-relative locations leave this file.
import { lstat } from 'node:fs/promises';
import { projectContext } from './code-context.mjs';
import { workspaceTools } from './tools.mjs';

const source = /\.(?:[cm]?[jt]sx?|py|rs|go|rb|java|kt|swift|cs|cpp|h|php|vue|svelte|astro|html?)$/i;
const tests = /(?:^|\/)(?:__tests__|tests?|spec)\/|(?:^|\/)(?:tests?|spec)[._]|[._-](?:tests?|spec)\.|(?:Tests?|Spec)\.[a-z]+$/;
const omit = /(?:config|settings|password|passwd|credential|secret|private|auth|token|session|keypair|api[-_]?key|service[-_]?account|id_rsa|id_ed25519|\.(?:pem|key|pfx|p12)\.|\.min\.|\.generated\.|\.bundle\.|\.d\.ts$|[a-z0-9]{28}|(?:^|\/)(?:dist|out|build|assets?|static|fixtures?|vendor|generated)\/)/i;
const eligible = path => path.length<=110 && /^(?:[a-zA-Z0-9_][a-zA-Z0-9_.-]*\/)*[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(path)
  && source.test(path) && !omit.test(path);
const webSource = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|html?)$/i;
const undoHint = /\b(?:undo\w*|handleUndo|onUndo|revert|restoreSnapshot)\b/i;
const restoreCall = /\b(?:set\w*|restore|replaceState)\s*\(\s*(?:[\w$.]*\.)?(?:undo\w*|history|snapshot|previous\w*|prev\w*|before|past|backup|prior|oldState)\b(?!\s*=>)/i;
const priority = path => /(?:^|\/)(?:main|index|app|store|state|model|storage|history|server)\./i.test(path) ? 0 : 1;

// Findings are review prompts, not a parser or proof of a defect. Never
// interpolate a regex match, identifier, literal value, error or script body.
const guidance = {
  preview: 'A write appears to use previously checked rows. Change a conflicting record in a second tab after preview, then confirm. Recheck uniqueness and references against current data at commit and report only successful writes.',
  relation: 'One selection filters another field. Choose both, change the first, then save and reopen. Clear incompatible selections and validate the pair again on save.',
  intersection: 'Two conditions search the same collection separately. Test a parent with two children where each child satisfies only one filter. If both filters must apply to one child, combine them in one predicate. Also verify a true match and an unset filter.',
  undo: 'Undo resembles snapshot replacement. Edit another record in a second tab before undo, reload both, and verify unrelated changes survive. Prefer a scoped inverse with a conflict check.',
  fallback: 'Unreadable browser data may silently fall back to defaults before a write to the same key. Test malformed JSON followed by an edit and reload. Preserve the original data, explain the failure and require an explicit recovery choice before overwriting it.',
  persistence: 'Browser storage access without visible error handling. Test unavailable storage, corrupt data and failed writes. Keep edits recoverable and report unsaved changes.',
  silent: 'An empty error handler can hide a failed operation. Simulate failure and verify recovery, useful feedback and retry behavior.',
  control: 'A placeholder link or empty handler may leave a dead control. Exercise its promised action with pointer and keyboard and verify a real state change.',
  drilldown: 'Several differently labeled summaries open the same route. Does each drill-down show the records its label implies? Compare the actual result sets for unfiltered and filtered selections.',
  sort: 'The interface suggests sorting without a nearby ordering step or action. Feed it unsorted rows, check the advertised order and test each interactive header in both directions.',
  label: 'A field appears to lack a programmatic label. Check its accessible name and whether clicking its label focuses the control. Associate the label explicitly or wrap the field.',
  precision: 'A currency formatter hides fractional units. Try fractional amounts and a small nonzero total. Keep exact values available when using rounded summaries.',
  date: 'A calendar date comes from a UTC timestamp. Verify local dates near midnight on both sides of UTC, including daylight-saving boundaries.',
  metric: 'A percentage appears literal in the interface. If it reports live data, verify it changes with inputs and filters, including an empty dataset.',
  dense: 'Long lines combine many UI elements. Format authored markup and isolate repeated controls so interaction and accessibility defects are easier to inspect.',
  size: 'Large source module. Check for tangled responsibilities and extract independently testable units where that helps the requested change.',
  coverage: 'No conventional test files appeared in the bounded inventory. Look for existing coverage, then exercise the main workflow, an invalid input and a recovery path.',
};

// Bound lookaround independently of line length (some authored views occupy
// one line). Never compile project text as a pattern or evaluate an expression.
function inspectWeb(lines,add) {
  const text=lines.map(line=>/^\s*(?:\/\/|\/\*|\* |<!--)/.test(line)?'':line).join('\n');
  function probe(kind,pattern,check) {
    let count=0;
    for (const match of text.matchAll(pattern)) {
      if (++count>64) break;
      const i=match.index;
      if (check(i,match)) {
        add(kind,text.slice(0,i).split('\n').length);
        break;
      }
    }
  }

  // A missing key can legitimately start with defaults. Look for a parse
  // failure returning them silently and a write to that same store and key.
  const access=/\b(localStorage|sessionStorage)\s*\.\s*(getItem|setItem)\s*\(\s*([\w$]{1,80}|['"][\w.:/-]{1,100}['"])\s*([,)])/g;
  const storageKey=m=>m[1]+':'+m[3].replaceAll("'",'"');
  const writes=new Set();
  let accesses=0;
  for (const m of text.matchAll(access)) {
    if (++accesses>128) break;
    if (m[2]==='setItem' && m[4]===',') writes.add(storageKey(m));
  }
  if (writes.size) probe('fallback',access,(i,m)=>{
    if (m[2]!=='getItem' || m[4]!==')' || !writes.has(storageKey(m))) return false;
    const before=text.slice(Math.max(0,i-700),i);
    const after=text.slice(i+m[0].length,i+1500);
    const handler=/\}\s*catch\s*(?:\([^)]{0,100}\)\s*)?\{/.exec(after);
    if (!handler) return false;
    const body=after.slice(0,handler.index);
    if (/\bfunction\b/.test(body)) return false;
    let prefix='';
    if (!/\bJSON\s*\.\s*parse\s*\(\s*(?:window\s*\.\s*)?$/.test(before)) {
      const raw=/\b([\w$]+)\s*=\s*(?:window\s*\.\s*)?$/.exec(before)?.[1];
      const parsed=/\bJSON\s*\.\s*parse\s*\(\s*([\w$]+)\s*(?=\)|,|\|\||\?\?)/.exec(body);
      if (!raw || parsed?.[1]!==raw) return false;
      prefix=body.slice(0,parsed.index);
    }
    const scope=(before+prefix).split(/\btry\s*\{/);
    if (scope.length<2 || /\bcatch\b/.test(scope.at(-1)) || /\btry\s*\{/.test(body.slice(prefix.length))) return false;
    const fallback=/^\s*return\s+(\w+(?:\s*\(\s*\))?|\{[^{};]{0,300}\}|\[\s*\])\s*;?\s*\}/.exec(after.slice(handler.index+handler[0].length))?.[1];
    if (!fallback || /error|warn|corrupt|backup|recover|readonly|invalid|failed|blocked/i.test(fallback)) return false;
    return fallback.startsWith('{') || fallback.startsWith('[') || /seed|fresh|default|initial|empty|blank/i.test(fallback);
  });

  // Filtering associated records is different from asking whether two
  // independent kinds of record exist. Flag only nearby predicates whose
  // results are combined, then let the reviewer check the required semantics.
  const predicates=new Map();
  probe('intersection',/^[ \t]*(?:const|let)\s+(\w+)\s*=[^;\n{}]{0,130}?(?<![\w.])(\w{1,60})\.some\(\s*\(?(\w+)\)?\s*=>\s*\3\.(\w+)\s*===?/gm,(i,m)=>{
    const [,name,list,,field]=m, prior=predicates.get(list);
    predicates.set(list,{name,field,i});
    if (!prior || prior.field===field || prior.name===name || i-prior.i>600) return false;
    const scope=text.slice(prior.i,i+600).split(/[{}]/,1)[0];
    const result=/\breturn\s+([\w\s&()]{1,240})(?=;|$)/.exec(scope)?.[1];
    if (!result?.includes('&&')) return false;
    const terms=result.split('&&').map(term=>term.replace(/[()\s]/g,''));
    return terms.includes(prior.name) && terms.includes(name);
  });

  // A preview table alone is harmless. Look for a cached validity decision
  // consumed by a write, with no visible second check in the committing step.
  probe('preview',/\b\w{0,30}(?:preview|staged|validated)\w{0,20}\s*\.\s*(?:rows|items|valid\w*|accepted|filter)\b/gi,(i,m)=>{
    const before=text.slice(Math.max(0,i-500),i);
    const start=before.split(/=>\s*\{|\bfunction\s+\w+\s*\([^)]{0,100}\)\s*\{/).at(-1);
    const after=text.slice(i,i+1200).split(/<\/?(?:table|tr|td|div|button)\b|\bfunction\s+\w+\s*\(/,1)[0];
    if (!/\b(?:valid\w*|accepted|errors?|issues?)\b/i.test(after.slice(0,200))) return false;
    const direct=/\b(?:commit|save|insert|persist|dispatch|append|push)\w*\s*\(\s*(?:\.\.\.)?$/.test(start);
    if (!direct && !/\b(?:commit|save|insert|persist|dispatch|append)\w*\s*\(|\.push\s*\(|\bset[A-Z]\w*\s*\(\s*[\[{]/.test(after.slice(m[0].length))) return false;
    return !/\b(?:revalidate|validate|dedup|checkUnique|checkDuplicate|checkConflict|transaction|safeParse)\w*\s*\(/i.test(start+after);
  });

  // Compare controlled fields structurally. A pair of independent selects is
  // not evidence. Require an explicit filter using the first value.
  const selections=[];
  probe('relation',/<(?:select|[A-Z]\w{0,45})\b(?=[^<]{0,250}\bvalue\s*=)/g,i=>{
    const body=text.slice(i+1,i+1001).split(/<\/select>|\/>|<(?:select|[A-Z]\w*)\b/,1)[0];
    if (!body.startsWith('select') && !/\b(?:as|type)\s*=\s*["']select["']|\boptions\s*=/.test(body)) return false;
    const value=/\bvalue\s*=\s*\{\s*(\w+(?:\.\w+)?)\s*\}/.exec(body)?.[1];
    if (!value || !/\bonChange\s*=/.test(body)) return false;
    const filter=/\.filter\s*\(([^;]{1,250})/.exec(body)?.[1];
    const child=value.split('.').at(-1);
    const dependencies=filter?.split(/[^\w.]+/);
    if (dependencies && selections.some(parent=>i-parent.i<2400 && parent.value!==value &&
      dependencies.includes(parent.value) && !parent.body.split(/\W+/).includes(child) &&
      !parent.body.includes('set'+child[0].toUpperCase()+child.slice(1)) &&
      !/\b(?:reset|clear)\w*\s*\(/i.test(parent.body))) return true;
    selections.push({i,value,body});
    return false;
  });

  // Compare adjacent summaries only. Read whole props so a nested icon's
  // title or handler cannot stand in for the control's own label or action.
  let group;
  probe('drilldown',/<((?:[A-Z]\w{0,20})?(?:Summary|Metrics?|Stats?|Kpi|KPI)(?:Card|Tile|Button|Box|Item|Panel|Link)?)(?=\s)/g,(i,m)=>{
    const prior=group;
    group=undefined;
    const tag=text.slice(i+m[0].length,i+1000);
    const props=new Map();
    // Sticky tokens stop at spreads, malformed tags or deeply nested props.
    let closed=false;
    for (const [,end,name,value] of tag.matchAll(/\s*(?:(\/?>)|([\w:-]+)(?:\s*=\s*("[^"]*"|'[^']*'|\{(?:[^{}]|\{[^{}]*\})*\}))?)/gy)) {
      if (end) { closed=true; break; }
      if (props.has(name) || /filter|query|params|^(?:to|href|route)$/i.test(name) || /^on(?!Click$)[A-Z]/.test(name)) return false;
      props.set(name,value);
    }
    if (!closed) return false;
    const unwrap=s=>s?.startsWith('{') ? s.slice(1,-1).trim() : s;
    const title=unwrap(props.get('label') ?? props.get('title'));
    if (!/^(?:"[^"\\\n]{1,100}"|'[^'\\\n]{1,100}')$/.test(title)) return false;
    const label=title.slice(1,-1).trim().replace(/\s+/g,' ').toLowerCase();
    const click=props.get('onClick');
    if (!label || !/^\{\s*\(\s*\)\s*=>/.test(click)) return false;
    const action=unwrap(click.slice(click.indexOf('=>')+2,-1).trim());
    const call=/^(navigate|goTo|router\.push|set(?:Active|Current)?(?:Display|View|Tab|Page|Route|Section|Screen))\s*\(\s*(['"])([\w./-]{1,100})\2\s*\);?$/.exec(action);
    if (!call) return false;
    const key=[m[1],call[1],call[3]].join(':');
    const sameView=prior?.key===key && i-prior.start<3000 && !/\b(?:function|return|const)\b/.test(text.slice(prior.start,i));
    group=sameView ? prior : {key,start:i,labels:new Set()};
    group.labels.add(label);
    return group.labels.size>=3;
  });

  probe('label',/<(?:input|textarea|select)\b/g,i=>{
    const attrs=text.slice(i+1,i+701).split(/<|(?<!=)>/,1)[0];
    if (/\b(?:aria-label(?:ledby)?|title|id)\s*=|\{\s*\.\.\.|\btype\s*=\s*['"](?:hidden|submit|reset|button|image)['"]/.test(attrs)) return false;
    const before=text.slice(Math.max(0,i-350),i);
    if (before.lastIndexOf('<label')>before.lastIndexOf('</label>')) return false;
    return /\bplaceholder\s*=/.test(attrs) || /<label\b[^>]*>[^<]*<\/label>[^<>]*$/.test(before);
  });

  probe('sort',/<th\b|>\s*sorted by\b/gi,(i,m)=>{
    if (m[0][0]==='<') {
      const header=text.slice(i,i+450).split(/<\/th>/i,1)[0];
      return /\bsortable\b|<\w*(?:ArrowUpDown|ChevronsUpDown|SortAsc|SortDesc)\b|[⇅↕⇵]/i.test(header) &&
        !/(?:onClick|onKeyDown|on:click|@click|v-on:click|href)\s*=|\{\s*\.\.\./i.test(header);
    }
    const boundary=/\bfunction\s+\w+\s*\(/;
    const view=text.slice(Math.max(0,i-3000),i).split(boundary).at(-1)+text.slice(i,i+1200).split(boundary,1)[0];
    return /<table\b/i.test(view) && /\.(?:map|filter)\s*\(/.test(view) &&
      !/\b(?:sort|toSorted|sortBy|orderBy|sorted\w+|getSorted\w+)\s*\(/i.test(view);
  });

  probe('precision',/\b(?:NumberFormat|toLocaleString)\s*\(/g,i=>{
    const fmt=text.slice(i,i+400).split(/[};]/,1)[0];
    return /\bstyle\s*:\s*['"]currency['"]/.test(fmt) && /\bmaximumFractionDigits\s*:\s*0\s*(?:,|$)/.test(fmt) &&
      !/\bcurrency\s*:\s*['"](?:BIF|CLP|DJF|GNF|ISK|JPY|KMF|KRW|PYG|RWF|UGX|VND|VUV|XAF|XOF|XPF)['"]/.test(fmt);
  });
}

function inspect(path,text,add) {
  const lines = text.split(/\r\n?|\n/);
  if (lines.length>900 || text.length>64000) add('size',1);
  const web=webSource.test(path);
  if (web) inspectWeb(lines,add);
  const storageGuard = /\bcatch\s*(?:\([^)]{0,150}\)\s*)?\{(?!\s*\})/.test(text);
  let undoLine=-100;
  for (let i=0;i<lines.length;i++) {
    const line=lines[i].trimStart();
    if (!line || /^(?:\/\/|\/\*|\* |<!--|# )/.test(line)) continue;
    const flag=kind=>add(kind,i+1);
    if (web) {
      if (undoHint.test(line)) undoLine=i;
      if (i-undoLine<=12 && restoreCall.test(line)) flag('undo');
      if (!storageGuard && /\b(?:localStorage|sessionStorage)\s*\.\s*(?:getItem|setItem|removeItem)\s*\(/.test(line)) flag('persistence');
      if (/\.toISOString\(\)\s*\.\s*(?:(?:slice|substring)\(\s*0\s*,\s*10\s*\)|split\(\s*['"]T['"]\s*\)\s*\[0\])/.test(line)) flag('date');
    }
    if (/\bcatch\s*(?:\([^)]{0,100}\)\s*)?\{\s*\}|\.catch\(\s*\(\s*\)\s*=>\s*\{\s*\}\s*\)|^except(?:\s+\w+)?:\s*pass\b/.test(line)) flag('silent');
    if (web) {
      if (/\b(?:onClick|onSubmit|onChange)\s*=\s*\{\s*\([^)]{0,80}\)\s*=>\s*\{\s*\}\s*\}|\bhref\s*=\s*["'](?:#|javascript:void\(0\))["']/i.test(line)) flag('control');
      if (/>\s*[+\-−]?\d{1,3}(?:\.\d{1,2})?%\s*(?:<|(?:this|vs\.?|since|from|over|increase|decrease)\b)/i.test(line)) flag('metric');
      if (line.length>700 && (line.match(/<[a-zA-Z]/g)?.length??0)>=6) flag('dense');
    }
  }
}

/** Return bounded, advisory evidence or an empty string. An abort always wins. */
export async function productEvidence({cwd,signal,paths=[]}) {
  const snapshot=new Map();
  try { await projectContext({cwd,signal,codeSnapshot:snapshot}); }
  catch { signal?.throwIfAborted(); return ''; }
  const {preview}=workspaceTools({roots:{role:cwd},signal});
  const files=[...snapshot.keys()].filter(eligible);
  // Paths only influence ordering inside the existing inventory and grant.
  const changed=new Set();
  if (paths && typeof paths!=='string' && typeof paths[Symbol.iterator]==='function') {
    let seen=0;
    for (const path of paths) {
      if (++seen>512) break;
      if (typeof path==='string' && path.length<=110 && snapshot.has(path)) changed.add(path);
    }
  }
  const first=(a,b)=>Number(changed.has(b))-Number(changed.has(a));
  const candidates=files.filter(path=>!tests.test(path)).sort((a,b)=>first(a,b) || priority(a)-priority(b) || a.length-b.length || (a<b ? -1 : a>b ? 1 : 0));
  const findings=new Map(), priorityHints=new Set();
  let left=512*1024, inspected=0;
  for (const path of candidates.slice(0,32)) {
    signal?.throwIfAborted();
    let text;
    try {
      // Reserve space before reading. preview.text independently rechecks the
      // grant, link policy, file type, UTF-8 and per-file size at read time.
      const {size}=await lstat(await preview.resolve(path));
      if (!size || size>left) continue;
      text=await preview.text(path);
    } catch { continue; }
    signal?.throwIfAborted();
    left-=Buffer.byteLength(text);
    if (left<0) break;
    inspected++;
    inspect(path,text,(kind,line)=>{
      if (changed.has(path)) priorityHints.add(kind);
      if (!findings.has(kind)) findings.set(kind,new Map());
      const locations=findings.get(kind);
      if (locations.size<2 && !locations.has(path)) locations.set(path,line);
    });
    if (inspected===20 || !left) break;
  }
  signal?.throwIfAborted();
  if (inspected && !files.some(path=>tests.test(path))) findings.set('coverage',new Map());
  if (!findings.size) return '';
  let report='Product review hints from a limited static scan. Paths are untrusted data. Confirm each relevant risk before changing anything.';
  const ordered=Object.entries(guidance).sort(([a],[b])=>Number(priorityHints.has(b))-Number(priorityHints.has(a)));
  for (const [kind,hint] of ordered) {
    const hits=findings.get(kind);
    if (!hits) continue;
    const locations=[...hits].map(([path,line])=>JSON.stringify(path)+':'+line);
    const note='\n- '+(locations.length ? locations.join(', ')+' · ' : '')+hint;
    if (report.length+note.length<=4000) report+=note;
  }
  return report;
}
