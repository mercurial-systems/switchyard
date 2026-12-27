// The project inspector never runs project commands or writes to the worktree.
import { execFile } from 'node:child_process';
import { constants, promises as fs } from 'node:fs';
import { devNull } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { diff, promisify } from 'node:util';
import { blocked, maxBytes, workspaceTools } from './tools.mjs';

const execute = promisify(execFile);
// A tiny file containing mostly line breaks must not allocate hundreds of
// thousands of DOM rows or block the main process while generating a patch.
function excerpt(text) {
  const breaks = /\n/g;
  for (let i=0;i<12000;i++) if (!breaks.exec(text)) return {text,truncated:false};
  return { text:text.slice(0,breaks.lastIndex), truncated:breaks.lastIndex<text.length };
}

const valid = path => typeof path === 'string' && path.length <= 2048 && !path.split('/').some(blocked);
const decode = bytes => {
  const text = new TextDecoder('utf-8', { fatal:true, ignoreBOM:true }).decode(bytes);
  if (text.includes('\0')) throw Error('Binary file');
  return text;
};

// No shell, repository hooks, credential prompts, network fetches, or inherited
// Git variables. Explicit git-dir keeps a project inside its own boundary.
async function repository(folder) {
  const dir = join(folder, '.git');
  const stat = await fs.lstat(dir).catch(() => null);
  if (!stat || !(stat.isDirectory() || stat.isFile())) return null;
  let git;
  for (const base of (process.env.PATH || '').split(delimiter)) {
    if (!isAbsolute(base)) continue;
    const path = join(base, process.platform === 'win32' ? 'git.exe' : 'git');
    if (await fs.access(path, constants.X_OK).then(() => true, () => false)) { git = path; break; }
  }
  if (!git) throw Error('Install Git to review project changes.');
  const env = {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, GIT_TERMINAL_PROMPT:'0',
    GIT_CONFIG_NOSYSTEM:'1', GIT_CONFIG_GLOBAL:devNull, GIT_NO_LAZY_FETCH:'1',
    GIT_NO_REPLACE_OBJECTS:'1', GIT_ALLOW_PROTOCOL:'', LC_ALL:'C',
  };
  const options = ['--no-pager','--no-optional-locks','--literal-pathspecs',
    '--git-dir='+dir, '--work-tree='+folder, '-c','core.hooksPath='+devNull,
    '-c','core.fsmonitor=false','-c','core.untrackedCache=false','-c','protocol.allow=never'];
  async function run(args, maxBuffer=4*1024*1024, optional=false) {
    try {
      const {stdout} = await execute(git, [...options, ...args], {
        cwd:folder, env, windowsHide:true, timeout:8000, maxBuffer, encoding:'buffer',
      });
      return stdout;
    } catch (error) {
      if (optional && error.code === 1) return Buffer.alloc(0);
      if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw Error('Too large to preview.');
      throw Error('Git could not inspect this project.');
    }
  }
  // Worktree comparisons can invoke custom clean/process filters even when
  // external diffs are disabled. Shadow every local filter before comparing.
  const keys = await run(['config','--includes','-z','--name-only','--get-regexp','^filter\\..*\\.(clean|process)$'], 65536, true);
  for (const key of new Set(keys.toString().split('\0').filter(Boolean))) {
    if (!/^filter\.[\w .-]+\.(?:clean|process)$/.test(key)) throw Error('Unsupported Git filter configuration.');
    options.push('-c',key+'=', '-c',key.replace(/\.(clean|process)$/, '.required=false'));
  }
  return run;
}

async function changes(run, preview) {
  if (!run) return {git:false, branch:null, files:[]};
  const output = await run(['status','--porcelain=v1','--branch','-z','--no-renames','--ignore-submodules=all','--untracked-files=all']);
  const [head,...rows] = output.toString().split('\0');
  const name = head.replace(/^## (?:No commits yet on |Initial commit on )?/, '').split('...')[0];
  const branch = name === 'HEAD (no branch)' ? (await run(['rev-parse','--short','HEAD'])).toString().trim() : name;
  const files = new Map();
  for (const row of rows) {
    const path = row.slice(3), code = row.slice(0,2);
    if (!row || !valid(path) || path.includes('\uFFFD')) continue;
    if (files.size >= 500) return {git:true, branch, files:[...files.values()], truncated:true};
    try {
      const absolute = await preview.resolve(path);
      if (!(await fs.lstat(absolute)).isFile()) continue;
    } catch (error) {
      if (error.code !== 'ENOENT' || !code.includes('D')) continue;
    }
    const status = code.includes('U') || ['AA','DD'].includes(code) ? 'U'
      : code.includes('D') ? 'D' : code.includes('A') ? 'A' : code === '??' ? '?' : 'M';
    files.set(path,{path,status:files.has(path) ? 'M' : status});
  }
  return {git:true, branch, files:[...files.values()]};
}

// Compare validated UTF-8 snapshots directly, never a repository's configured
// external diff or textconv command. Show three lines of context on both sides.
function patch(path, before, after) {
  if (before === after) return {text:'',truncated:false};
  const lines = text => text?.match(/[^\n]*\n|[^\n]+$/g) || [];
  const left = lines(before), right = lines(after);
  // Trim equal ends before Myers. Bound work for completely rewritten files.
  let start=0, end=0;
  while (start < left.length && left[start] === right[start]) ++start;
  while (end < Math.min(left.length,right.length)-start && left.at(-1-end) === right.at(-1-end)) ++end;
  const prefix = Math.max(0,start-3);
  const a = left.slice(start,left.length-end), b = right.slice(start,right.length-end);
  const edits = a.length+b.length > 4000
    ? [...a.map(line=>[1,line]), ...b.map(line=>[-1,line])]
    : diff(a,b);
  const rows = [...left.slice(prefix,start).map(line=>[0,line]), ...edits,
    ...left.slice(left.length-end,left.length-end+3).map(line=>[0,line])];
  const out = ['--- '+(before == null ? '/dev/null' : 'a/'+path),'+++ '+(after == null ? '/dev/null' : 'b/'+path)];
  let old = prefix+1, next = prefix+1, count = 0;
  for (let i=0; i<rows.length;) {
    if (rows[i][0] === 0 && !rows.slice(i,i+4).some(([op])=>op)) { ++old; ++next; ++i; continue; }
    let tail=i;
    while (tail < rows.length && (rows[tail][0] || rows.slice(Math.max(i,tail-3),tail+4).some(([op])=>op))) ++tail;
    const from = old, to = next, header = out.length;
    out.push('');
    for (;i<tail;++i) {
      const [op,line] = rows[i];
      if (op!==-1) ++old;
      if (op!==1) ++next;
      out.push((op ? op===1 ? '-' : '+' : ' ') + line.replace(/\n$/,''));
      if (!line.endsWith('\n')) out.push('\\ No newline at end of file');
      count+=line.length;
    }
    out[header] = '@@ -'+(old===from ? from-1 : from)+','+(old-from)+' +'+(next===to ? to-1 : to)+','+(next-to)+' @@';
    if(count>maxBytes) break;
  }
  const text = out.join('\n')+'\n';
  return {text:text.slice(0,maxBytes), truncated:text.length>maxBytes};
}

async function fileDiff(run, preview, path) {
  if (!run || !valid(path)) throw Error('Choose a project file.');
  let after = null, before = null;
  try { after = await preview.text(path); }
  catch (e) { if (e.code !== 'ENOENT') throw e; }
  if ((await run(['rev-parse','--verify','-q','HEAD'], 128, true)).length) {
    const record = await run(['ls-tree','-z','HEAD','--',path], 8192);
    if (record.length) {
      const match = /^100(?:644|755) blob ([0-9a-f]{40,64})\t/.exec(record.toString());
      if (!match) throw Error('Only regular files have a text preview.');
      before = decode(await run(['cat-file','blob',match[1]], maxBytes));
    }
  }
  const original=before===null ? null : excerpt(before);
  const current=after===null ? null : excerpt(after);
  const result = patch(path,original?.text ?? null,current?.text ?? null);
  if (original?.truncated || current?.truncated) result.truncated=true;
  return result;
}

export async function inspectProject(folder, op, {path='', query}={}) {
  const { preview } = workspaceTools({roots:{role:folder}});
  try {
    switch (op) {
      case 'tree': {
        if (path && !valid(path)) throw Error('Invalid folder path.');
        const entries = await preview.list(path);
        return entries.map(e=>({name:e.name, directory:e.isDirectory(), path:path ? path+'/'+e.name : e.name}))
          .sort((a,b)=>Number(b.directory)-Number(a.directory) || a.name.localeCompare(b.name,undefined,{numeric:true}));
      }
      case 'read': return excerpt(await preview.text(path));
      case 'search': return await preview.search(query);
      case 'changes': return await changes(await repository(folder), preview);
      case 'diff': return await fileDiff(await repository(folder), preview, path);
      default: throw Error('Unknown project operation.');
    }
  } catch (error) {
    if (error.syscall) throw Error('Could not inspect project file ('+error.code+').');
    throw error;
  }
}
