// A user terminal has its own lifetime and grant. No shell, cwd, environment or
// command is accepted from an agent, the browser, or the renderer at startup.
const { userInfo } = require('node:os');
const { basename, isAbsolute, join } = require('node:path');

function shellOptions() {
  const windows = process.platform === 'win32';
  const shell = windows ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe')
    : userInfo().shell || '/bin/sh';
  if (!isAbsolute(shell)) throw Error('No login shell is available.');
  const args = windows ? ['/d'] : process.platform === 'darwin' ? ['-l', '-i'] : ['-i'];
  // GUI applications may have private provider, bridge and Electron variables.
  // Keep the ordinary login environment and let shell profiles supply custom settings.
  const keep = /^(?:PATH|HOME|USER|LOGNAME|LANG|LC_[A-Z_]+|TMPDIR|TMP|TEMP|TZ|SSH_AUTH_SOCK|DISPLAY|WAYLAND_DISPLAY|XDG_RUNTIME_DIR|SYSTEMROOT|WINDIR|COMSPEC|PATHEXT|USERPROFILE|USERNAME|APPDATA|LOCALAPPDATA|PROGRAMFILES(?:\(X86\))?|PROGRAMDATA|HOMEDRIVE|HOMEPATH)$/i;
  const env = Object.fromEntries(Object.entries(process.env).filter(([key])=>keep.test(key)));
  Object.assign(env, { TERM:'xterm-256color', COLORTERM:'truecolor', TERM_PROGRAM:'Switchyard' });
  if (!windows) env.SHELL = shell;
  return {shell,args,env};
}

function size({cols,rows}) {
  if (![cols,rows].every(n=>Number.isInteger(n) && n>0 && n<=1000)) throw Error('Invalid terminal size.');
  return {cols,rows};
}

exports.create = function create() {
  const sessions = new Set();
  function stop(s) {
    if (!sessions.delete(s)) return;
    if (s.pty) {
      // Resume a throttled reader so the exit notification can drain.
      s.pty.resume();
      s.pty.kill();
    }
  }
  function close(doc,projectId) {
    for (const s of sessions) {
      if (s.doc===doc && (projectId===undefined || s.projectId===projectId)) stop(s);
    }
  }
  async function invoke(doc,args,{getProject,current,confirm}) {
    const {sessionId,projectId,action} = args;
    if (typeof projectId!=='string' || !projectId || typeof sessionId!=='string' ||
        !/^[\da-f-]{36}$/.test(sessionId) || !current()) throw Error('Invalid terminal session.');
    const existing = [...sessions].find(s=>s.doc===doc && s.projectId===projectId);
    if (action!=='start') {
      if (!existing || existing.sessionId!==sessionId) {
        if (action==='close' || action==='ack') return;
        throw Error('The terminal is closed.');
      }
      if (action==='close') return stop(existing);
      const pty = existing.pty;
      if (!pty) throw Error('Start the terminal first.');
      if (action==='write' && typeof args.data==='string' && args.data.length<=65536) {
        pty.write(args.data);
      } else if (action==='resize') {
        const {cols,rows} = size(args);
        pty.resize(cols,rows);
      } else if (action==='ack' && Number.isInteger(args.count) && args.count>0 && args.count<=existing.pending) {
        const paused = existing.pending >= 128*1024;
        existing.pending -= args.count;
        if (paused && existing.pending < 128*1024) pty.resume();
      } else throw Error('Invalid terminal request.');
      return;
    }
    if (existing) throw Error('This project already has a terminal.');
    const dimensions = size(args);
    const session = {doc,sessionId,projectId,pending:0};
    sessions.add(session);
    function valid() {
      return sessions.has(session) && current() && !doc.win.isDestroyed();
    }
    function send(event) {
      try {
        if (valid()) return doc.win.webContents.send('switchyard:code:terminal', {sessionId,...event});
      } catch { /* The shell document closed or reloaded. */ }
      stop(session);
    }
    try {
      const project = await getProject();
      if (!valid() || await confirm(project)!==true) throw Error('Terminal launch canceled.');
      const checked = await getProject();
      if (!valid() || checked.id!==projectId || checked.path!==project.path) throw Error('The project changed.');
      const {shell,args:flags,env} = shellOptions();
      const pty = require('@lydell/node-pty').spawn(shell, flags, {
        ...dimensions, cwd:checked.path, env, name:'xterm-256color',
      });
      session.pty = pty;
      // Bound unconsumed output even when a command floods a hidden terminal.
      pty.onData(data=>{
        if (!sessions.has(session) || !data.length) return;
        session.pending += data.length;
        if (session.pending >= 128*1024) pty.pause();
        send({data});
      });
      pty.onExit(({exitCode})=>{
        session.pty = null;
        send({exitCode});
        sessions.delete(session);
      });
      return {shell:basename(shell)};
    } catch (error) {
      stop(session);
      throw error;
    }
  }
  return { invoke, close };
};
