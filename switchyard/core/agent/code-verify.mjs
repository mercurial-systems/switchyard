// Code owns the grant and lifetime. A package script can identify a familiar
// check, but can never supply a command line, environment or working directory.
import { covered } from './code-effort.mjs';
import { randomUUID } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { codeCommands, cargoCheck } from './code-command.mjs';
import { workspaceTools } from './tools.mjs';
import { commandCheck } from './vendor.mjs';

const checks = new Map([
  ['cargo check',cargoCheck],
  ['node --test','node --test --test-reporter=tap'],
  ['vitest run','node ./node_modules/vitest/vitest.mjs run'],
  ['jest','node ./node_modules/jest/bin/jest.js --runInBand --watch=false'],
  ['tsc -b','node ./node_modules/typescript/bin/tsc -b'],
  ['tsc --noEmit','node ./node_modules/typescript/bin/tsc --noEmit'],
  ['vite build','node ./node_modules/vite/bin/vite.js build'],
]);
const testFile = /(?:^|\/)(?:tests?\/.*|test|.+\.test)\.[cm]?js$/i;
const noRun = /\b(?:no|never|skip|without|do not|don['’]t|avoid|disable|stop|refrain from)(?:\s+[\w-]+){0,6}\s+(?:tests?|testing|checks?|checking|verification|verify|validation|validating|builds?|building|running|run|execut(?:e|ion|ing)|commands?|shell|terminal|scripts?|npm|node|lint|typecheck)\b|\b(?:edits?|patch|diff|changes?) only(?=\s*(?:$|[.,;!]))/i;
// A negative about stopping is a request to continue. Strip only that
// clause so a separate restriction in the same request still wins.
export function skipVerification(prompt,history=[]) {
  const restricted=text=>noRun.test(text.replace(/\b(?:do not|don['’]t|never)\s+stop\s+(?:after|until|once|at|before)\b/gi,'.'));
  // A new task or an intervening turn does not revoke a user opt-out.
  return restricted(prompt) || history.some(m=>m.role==='user' && restricted(m.content));
}

// Record only known checks present at the start of a turn. Don't automatically
// execute scripts introduced by an edit, watch servers, installs or lifecycle hooks.
export function projectChecks(scripts, files) {
  const plan = [];
  function select(name, allowed) {
    const value = scripts?.[name];
    if (typeof value==='string' && allowed.includes(value.trim())) plan.push(value.trim());
  }
  select('test',['node --test','vitest run','jest']);
  if (!scripts?.test && files.some(file=>testFile.test(file))) plan.push('node --test');
  select('typecheck',['tsc --noEmit']);
  select('build',['vite build']);
  return plan;
}

// Only recognize fixed commands. Never pass a script, chain or hook to the shell.
export function mergedChecks(original,scripts,files) {
  const labels=new Set([...original,...projectChecks(scripts,files)]);
  if(typeof scripts?.typecheck==='string' && scripts.typecheck.trim()==='tsc -b') labels.add('tsc -b');
  const build=typeof scripts?.build==='string' && /^tsc\s+(-b|--noEmit)\s*&&\s*vite\s+build$/.exec(scripts.build.trim());
  if(build) {
    labels.add('tsc '+build[1]);
    labels.add('vite build');
  }
  return [...labels];
}

const syntax = /\.(?:[cm]?js|json)$/i;
const relevant = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|json|html?|css|scss|sass|less)$/i;
const generated = /(?:^|\/)(?:dist|out|build|node_modules)\//;
const nodeTest = 'node --test';

// Never copy arbitrary stdout into the transcript or a model request. Keep only
// bounded counters, known diagnostic IDs and locations from the project inventory.
function result(label, output, success, snapshot) {
  const summary = [];
  output=output.replace(/\x1b\[[0-9;]*m/g,'');
  const status = output.match(/\n(Exit \d+|Command timed out|Command exceeded the output limit|Could not start the system shell)\b/)?.[1];
  if (status) summary.push(status);
  if (label===nodeTest) {
    const counts = ['tests','pass','fail','skipped'].map(k=>output.match(new RegExp('^# '+k+' (\\d{1,8})$','m'))?.[1]);
    if (counts[0]) summary.push(counts[0]+' tests, '+(counts[1]??0)+' passed, '+(counts[2]??0)+' failed, '+(counts[3]??0)+' skipped');
    if (success && !Number(counts[1])) {
      success=false;
      summary.push('No passing tests confirmed');
    }
  }
  if (label==='vitest run') {
    const tests=output.match(/\bTests[ \t]+((?:\d+ (?:passed|failed|skipped|todo)[ |]*)+)/);
    if(tests) summary.push(...tests[1].match(/\d+ (?:passed|failed|skipped|todo)\b/g)??[]);
  }
  if (!success) {
    const diagnostic = output.match(/\b(?:ERR_ASSERTION|ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND|SyntaxError|TypeError|ReferenceError|TS\d{4,5}|E\d{4})\b/);
    if (diagnostic) summary.push(diagnostic[0]);
    const locations=[];
    for (const path of snapshot.keys()) {
      const ts=output.indexOf(path+'(');
      if(ts>=0 && label.startsWith('tsc ')){
        const detail=output.slice(ts+path.length).match(/^\(\d{1,7},\d{1,7}\): error TS\d{4,5}/);
        if(detail){locations.push(path+detail[0]);if(locations.length>=12)break;continue;}
      }
      const index = output.indexOf(path+':');
      if (index<0) continue;
      const location = output.slice(index+path.length).match(/^:\d{1,7}(?::\d{1,7})?/);
      if (location) {
        locations.push(path+location[0]);
        if(label!=='vitest run'||locations.length>=8)break;
      }
    }
    if(locations.length>1){
      const prefix=[label,...summary].join(' · ');
      return {success,text:locations.map(loc=>prefix+' · '+loc).join('\n')};
    }
    summary.push(...locations);
  }
  return {success,text:[label,...summary].join(' · ')};
}

async function installed(cwd,command) {
  const file = command.split(' ')[1];
  if (!file.startsWith('./node_modules/')) return true;
  // Do not follow a linked local executable or an ancestor outside the grant.
  const parts = file.slice(2).split('/');
  for (const [i,part] of parts.entries()) {
    cwd = join(cwd,part);
    const stat = await lstat(cwd).catch(()=>null);
    if (!(i===parts.length-1 ? stat?.isFile() && stat.nlink===1 : stat?.isDirectory())) return false;
  }
  return true;
}

// Swarm uses the same command allowlist and redacted evidence as single-agent Code.
export async function combinedChecks({cwd,signal,PATH,plan,files,confirmDependencies}) {
  const runner=codeCommands({cwd,signal,PATH,combined:true});
  const snapshot=new Set(files);
  const evidence=[],failures=[];
  const unavailable=message=>Object.assign(Error(message),{code:'CHECK_UNAVAILABLE'});
  let restored=false;
  for(const label of plan) {
    const command=checks.get(label);
    const missing='Required check unavailable: '+label;
    if(!command) throw unavailable(missing);
    if(!await installed(cwd,command)) {
      if(restored || !confirmDependencies || !snapshot.has('bun.lock') || !snapshot.has('package.json'))
        throw unavailable(missing+'. Restore project dependencies and continue.');
      if(!await confirmDependencies()) throw unavailable('Dependency restore canceled. '+missing);
      signal.throwIfAborted();
      restored=true;
      try {
        await runner.call('run_command',{command:'bun install --frozen-lockfile --ignore-scripts --backend copyfile'});
      } catch {
        signal.throwIfAborted();
        throw unavailable('Could not restore locked dependencies. Check that Bun is installed and bun.lock matches package.json.');
      }
      if(!await installed(cwd,command)) throw unavailable(missing+' after dependency restore.');
    }
    let report;
    try { report=result(label,await runner.call('run_command',{command}),true,snapshot); }
    catch(e) {
      signal.throwIfAborted();
      if(command===cargoCheck && !/error\[E\d{4}\]/.test(e.message) &&
         /\nExit 127\n|cargo: (?:command )?not found|no matching package named|attempting to make an HTTP request, but --offline|could not find .cargo.|no space left on device|\nCommand timed out\n/i.test(e.message)) {
        evidence.push('cargo check unavailable · verify the Rust toolchain, offline dependencies and build capacity before release');
        continue;
      }
      report=result(label,e.message,false,snapshot);
    }
    if(!report.success) {
      failures.push(report.text);
      if(label==='vitest run' && plan.includes('tsc --noEmit'))continue;
      throw Error(failures.join('\n'));
    }
    if(failures.length)throw Error(failures.join('\n'));
    evidence.push(report.text+' · passed');
  }
  if(failures.length)throw Error(failures.join('\n'));
  return evidence.join(', ');
}

export function verification({cwd,signal,access,codeFullAccess,PATH,onTool,project,snapshot,timeoutMs=45000,deepBuild=false}) {
  // Capture the folder identity before the provider starts. The command host
  // rechecks it before each invocation and owns process-tree stop and timeout.
  const full = codeFullAccess===true && access==='full_access';
  const runner = full && project.checks?.length ? codeCommands({cwd,signal,PATH,timeoutMs}) : null;
  const files = workspaceTools({roots:{role:cwd},signal});
  const passed = new Set(), touched = new Set();
  let proved=false;
  const verified=[];
  let attempts=0, failures=[], limitation='', disabled=access==='read_only';
  function observe(event,identity,edited) {
    if (identity && event.status==='failed') passed.delete(identity.key);
    if (event.status!=='completed') return;
    if (edited) {
      passed.clear();
      if (event.path) touched.add(event.path);
    } else if (identity) passed.add(identity.key);
  }

  async function execute({name,path,label,command,target},current) {
    const id = randomUUID();
    const notify = (status,text)=>onTool?.({id,name,path,status,title:label,result:text});
    signal.throwIfAborted();
    notify('running');
    let outcome;
    try {
      const output = command ? await runner.call(name,{command}) : await files.call(name,{path});
      outcome = result(label,output,true,current);
      if (target && outcome.success) proved=covered(output,target);
    } catch (error) {
      signal.throwIfAborted();
      outcome = result(label,error.message || '',false,current);
    }
    signal.throwIfAborted();
    notify(outcome.success?'completed':'failed',outcome.text);
    return outcome;
  }

  async function verify(after,current,unresolved,target) {
    proved=false;
    verified.length=0;
    if (disabled) return [];
    const edited = new Set(touched);
    touched.clear();
    let unobserved = false;
    for (const path of new Set([...snapshot.keys(),...current.keys()])) {
      if (snapshot.get(path)===current.get(path)) continue;
      if (!edited.has(path)) unobserved=true;
      edited.add(path);
    }
    snapshot = current;
    if (unobserved) passed.clear();
    const changed = [...edited].filter(path=>relevant.test(path) && !generated.test(path));
    if (!changed.length && !failures.length) return [];
    if (attempts>=(full && deepBuild===true ? 6 : 2)) {
      if (changed.length) limitation='Further edits were made after the last automated checks.';
      return [];
    }
    attempts++;
    const previous = failures;
    failures=[];
    limitation='';
    const jobs=[];
    for (const label of project.checks ?? []) {
      const command = checks.get(label);
      const identity = commandCheck(label).key;
      if (passed.has(identity)) continue;
      if (!runner || !after.checks?.includes(label) || !await installed(cwd,command)) {
        limitation='Some project checks could not be run with the current permissions or project setup.';
        continue;
      }
      // Instrument the existing test run only. No second execution.
      if (target && label===nodeTest) {
        jobs.push({name:'run_command',label,command:command+' --experimental-test-coverage',identity,target});
      } else jobs.push({name:'run_command',label,command,identity});
    }
    if (!jobs.length) {
      const paths = new Set([...changed,...previous.map(f=>f.path).filter(Boolean)]);
      for (const path of paths) {
        if (!syntax.test(path) || !current.has(path) || passed.has('syntax:'+path)) continue;
        if (jobs.length>=6) { limitation='Only a subset of changed files was syntax checked.'; break; }
        jobs.push({name:'check_syntax',label:'Syntax check '+path,path,identity:'syntax:'+path});
      }
    }
    // Local syntax checks are independent, read-only parses. Project
    // commands can change the tree and must stay ordered. Reduce results
    // in inventory order so failure reports remain deterministic.
    const width=jobs.every(job=>job.name==='check_syntax') ? 3 : 1;
    for (let i=0;i<jobs.length && !disabled;i+=width) {
      const batch=jobs.slice(i,i+width);
      const results=await Promise.allSettled(batch.map(job=>execute(job,current)));
      signal.throwIfAborted();
      for (const [j,entry] of results.entries()) {
        if (entry.status==='rejected') throw entry.reason;
        const job=batch[j], outcome=entry.value;
        if (!outcome.success) {
          failures.push({...job,text:outcome.text});
          continue;
        }
        // Only the fixed command labels and bounded counters made by
        // result() may cross a session boundary. Never pass raw stdout.
        if (job.command) verified.push(outcome.text);
        passed.add(job.identity);
        unresolved.delete(job.identity);
      }
    }
    return failures.map(f=>f.text);
  }
  function outcome(text) {
    const status = failures.length ? 'Verification failed. '+failures.map(f=>f.text).join('. ') : limitation;
    return status ? text+'\n\n'+status : text;
  }
  function evidence() {
    return disabled || limitation || failures.length ? [] : verified.slice();
  }
  return {observe,verify,outcome,evidence,proved:()=>proved && !disabled && !limitation && !failures.length,disable:()=>{disabled=true;}, enabled:()=>!disabled};
}
