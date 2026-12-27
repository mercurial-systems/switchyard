// Only Code's explicitly confirmed Full access turn registers this tool.
// Commands run as the signed-in user. The working directory is a starting
// location, not a sandbox. Never pass the engine's keys or IPC state to it.
import { execFile, spawn } from 'node:child_process';
import { lstatSync, realpathSync } from 'node:fs';
import { delimiter, isAbsolute, join, parse, relative } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { stripVTControlCharacters } from 'node:util';
import { tool } from './tools.mjs';

const windows = process.platform === 'win32';
const system32 = windows && join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const shell = windows ? join(system32, 'cmd.exe') : '/bin/sh';
const TIMEOUT = 120_000;
const KEEP = /^(?:HOME|USER|LOGNAME|LANG|LC_ALL|LC_CTYPE|TZ|TMPDIR|TMP|TEMP|USERPROFILE|SYSTEMROOT|WINDIR|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES|PROGRAMFILES\(X86\)|XDG_CONFIG_HOME|XDG_DATA_HOME|XDG_CACHE_HOME)$/i;
const commandTool = tool('run_command',
  'Run a non-interactive ' + (windows ? 'cmd.exe' : 'sh') + ' command in the project as the current user. ' +
  'Use for requested development tasks and checks. Do not access credentials, elevate privileges, or start background services. ' +
  'Each command starts in the project folder and has a two-minute limit.', {command:{type:'string'}});

function environment(cwd, PATH) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => KEEP.test(k)));
  // A project should not implicitly replace the user's installed tools.
  env.PATH = PATH.split(delimiter).filter(dir => {
    if (!isAbsolute(dir)) return false;
    const rel = relative(cwd,dir);
    return isAbsolute(rel) || rel === '..' || rel.startsWith(windows ? '..\\' : '../');
  }).join(delimiter) || (windows ? system32 : '/usr/bin:/bin');
  if (windows) {
    env.ComSpec = shell;
    env.PATHEXT = '.COM;.EXE;.BAT;.CMD';
    env.NoDefaultCurrentDirectoryInExePath = '1';
  } else env.SHELL = shell;
  env.GIT_TERMINAL_PROMPT = '0';
  env.NO_COLOR = '1';
  return env;
}

async function stopTree(child, env) {
  if (!child.pid) return;
  if (windows) {
    if (child.exitCode != null || child.signalCode != null) return;
    await new Promise(done => execFile(join(system32,'taskkill.exe'), ['/pid', String(child.pid), '/T', '/F'],
      { env, windowsHide:true, timeout:2000 }, () => done()));
    if (child.exitCode == null) child.kill();
    return;
  }
  // Detached puts the shell and ordinary children in their own process group.
  // The shell itself can already have exited while a tool holds its pipes open.
  try { process.kill(-child.pid,'SIGTERM'); } catch { return; }
  await delay(250);
  try { process.kill(-child.pid,'SIGKILL'); } catch { /* already gone */ }
}

function run(command, {cwd,env,signal,timeoutMs}) {
  const args = windows ? ['/d','/s','/c','"'+command+'"'] : ['-c',command];
  return new Promise((resolve,reject) => {
    const child = spawn(shell,args,{
      cwd, env, shell:false, windowsHide:true, windowsVerbatimArguments:windows,
      detached:!windows, stdio:['ignore','pipe','pipe'],
    });
    const half = 7 * 1024;
    let head = Buffer.alloc(0), tail = Buffer.alloc(0), bytes = 0;
    let settled = false, cleanup;
    const stop = () => cleanup ??= stopTree(child,env);
    const abort = () => finish('Command cancelled',true);
    const timer = setTimeout(()=>finish('Command timed out',true),timeoutMs);
    function receive(chunk) {
      if (settled) return;
      bytes += chunk.length;
      const n = Math.min(chunk.length,half-head.length);
      if (n) head = Buffer.concat([head,chunk.subarray(0,n)]);
      if (chunk.length > n) tail = Buffer.concat([tail,chunk.subarray(n)]).subarray(-half);
      if (bytes > 32*1024*1024) finish('Command exceeded the output limit',true);
    }
    function finish(status,failed) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort',abort);
      child.stdout.destroy();
      child.stderr.destroy();
      const result = bytes > half*2 ? head.toString()+'\n[output clipped]\n'+tail.toString()
        : Buffer.concat([head,tail]).toString();
      const label = command.length>1000 ? command.slice(0,1000)+'…' : command;
      const text = stripVTControlCharacters('$ '+label+'\n'+status+'\n'+result).trimEnd();
      stop().then(()=>{
        if (signal?.aborted) reject(signal.reason);
        else if (failed) reject(Error(text));
        else resolve(text);
      },reject);
    }
    signal?.addEventListener('abort',abort,{once:true});
    child.once('error',()=>finish('Could not start the system shell',true));
    child.once('exit',stop);
    child.once('close',(code,reason)=>finish(reason ? 'Terminated by '+reason : 'Exit '+code,code!==0));
    for (const stream of [child.stdout,child.stderr]) {
      stream.on('data',receive);
      stream.once('error',()=>finish('Could not read command output',true));
    }
  });
}

export const cargoCheck='cargo check --locked --offline --jobs 2 --message-format short';
export function codeCommands({cwd,signal,PATH=process.env.PATH || '',timeoutMs=TIMEOUT,combined=false}) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > TIMEOUT) throw Error('Invalid command timeout');
  if (typeof cwd!=='string' || !isAbsolute(cwd) || /[\0\r\n]/.test(cwd)) throw Error('Invalid project folder');
  const root = realpathSync(cwd);
  if (root===parse(root).root || !lstatSync(cwd).isDirectory()) throw Error('Choose a project folder');
  const identity = lstatSync(root, {bigint:true});
  const env = environment(root,PATH);
  return {
    tools:[commandTool],
    async call(name,args) {
      signal?.throwIfAborted();
      if (name!=='run_command') throw Error('Unknown command tool');
      const command = args?.command;
      if (typeof command!=='string' || !command.trim() || command.includes('\0') ||
        command.length > (windows ? 8000 : 16384) || Object.keys(args).length!==1) throw Error('Invalid shell command');
      const current = lstatSync(cwd, {bigint:true});
      if (!current.isDirectory() || current.dev!==identity.dev || current.ino!==identity.ino || realpathSync(cwd)!==root) throw Error('The project folder has moved');
      return run(command,{cwd:root,env,signal,timeoutMs:combined && command===cargoCheck ? 15*60_000 : timeoutMs});
    },
  };
}
