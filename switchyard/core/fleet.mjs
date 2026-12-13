// `switchyard fleet` / `switchyard fleet-push`: an agent reaches its company's machines (servers, build boxes) through its
// switchyard tool, which runs outside the run sandbox: no ssh setup or keys inside the run. Any company opts in by putting
// two scripts in its folder: <home>/bin/fleet <machine> '<cmd>' (runs a command there; `fleet --list` prints the machine
// names) and, optionally, <home>/bin/fleet-push <machine> (run inside a repo: puts the checked-out branch on that machine).
// A command that touches a review category (core/review.mjs guardCommand, plus company/review-guards.txt) is refused with
// the way to put it in review. Every call is logged to <state>/fleet.jsonl (who, where, what, exit code).
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REVIEW_LABEL, companyGuards, guardCommand } from './review.mjs';
const TIMEOUT_MS = 27_000;     // the switchyard tool stops a call at 30 s: long jobs go detached (nohup … &)
const KEEP = 48 * 1024;        // the tool keeps 64 KiB a stream

const tail = (s) => (s.length > KEEP ? `[… ${s.length - KEEP} earlier bytes cut]\n${s.slice(-KEEP)}` : s);

function log(stateDir, row) {
  try { mkdirSync(stateDir, { recursive: true }); appendFileSync(join(stateDir, 'fleet.jsonl'), `${JSON.stringify({ ts: new Date().toISOString(), ...row })}\n`); } catch { /* the call still runs */ }
}

const NONE = 'fleet: this company has no machines set up for agents (the founder adds bin/fleet to the company folder). Use the web, the repos and the company drive.';
const readGuards = (home) => { try { return companyGuards(readFileSync(join(home, 'company', 'review-guards.txt'), 'utf8')); } catch { return []; } };

/** The machine names (bin/fleet --list), or [] when the company has none. */
export function fleetMachines({ home, spawn = spawnSync }) {
  const bin = join(home, 'bin', 'fleet');
  if (!existsSync(bin)) return [];
  const r = spawn(bin, ['--list'], { encoding: 'utf8', timeout: 5000 });
  return r.status === 0 ? String(r.stdout ?? '').split(/\s+/).filter(Boolean) : [];
}

/** Run one command on a company machine. Returns { code, stdout, stderr, refused?: category }. */
export function runFleet({ home, stateDir, actor, host, cmd, spawn = spawnSync }) {
  const bin = join(home, 'bin', 'fleet');
  if (!existsSync(bin)) return { code: 69, stdout: '', stderr: NONE };
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(String(host ?? ''))) {
    const names = fleetMachines({ home, spawn });
    return { code: 2, stdout: '', stderr: `fleet: name the machine: switchyard fleet <${names.join('|') || 'machine'}> '<command>'` };
  }
  if (!String(cmd ?? '').trim()) return { code: 2, stdout: '', stderr: `fleet: give the command to run, in quotes: switchyard fleet ${host} 'uptime'` };
  const refused = guardCommand(cmd, readGuards(home));
  if (refused) {
    log(stateDir, { actor, host, cmd, refused });
    return { code: 77, refused, stdout: '', stderr: `fleet: this touches ${REVIEW_LABEL[refused].toLowerCase()}, one of the four things only the founder approves. Put it in review and move on: switchyard review request --task <T-x> --review ${refused} --summary "<what and why>" --needs "<the exact command or change>"` };
  }
  const r = spawn(bin, [host, cmd], { encoding: 'utf8', timeout: TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024, env: process.env });
  const code = r.error?.code === 'ETIMEDOUT' || r.signal === 'SIGTERM' ? 124 : r.status ?? 1;
  log(stateDir, { actor, host, cmd, code });
  const stderr = code === 124 ? `${r.stderr ?? ''}\nfleet: stopped after ${TIMEOUT_MS / 1000} s. Run long work detached and read its log: \`nohup … > /tmp/job.log 2>&1 &\`, then read the log (the company's machine notes may name a job runner).` : r.stderr ?? String(r.error?.message ?? '');
  return { code, stdout: tail(r.stdout ?? ''), stderr: tail(stderr) };
}

/** Put a repo's checked-out task branch on a company machine (bin/fleet-push <machine>, run in the repo's work folder). */
export function runFleetPush({ home, stateDir, actor, host, repo, workRoot, spawn = spawnSync }) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(String(host ?? '')) || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(String(repo ?? ''))) return { code: 2, stdout: '', stderr: 'fleet-push: switchyard fleet-push <machine> <repo>' };
  const dir = join(workRoot, repo), bin = join(home, 'bin', 'fleet-push');
  if (!existsSync(bin)) return { code: 69, stdout: '', stderr: 'fleet-push: this company has not set up pushing branches to its machines (bin/fleet-push). Commit; the Switchyard pushes your branch to the repo when your run ends.' };
  if (!existsSync(join(dir, '.git'))) return { code: 2, stdout: '', stderr: `fleet-push: ${dir} is not checked out; name the repo on your task (switchyard task status <T-x> --repo ${repo})` };
  const r = spawn(bin, [host], { cwd: dir, encoding: 'utf8', timeout: TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024, env: process.env });
  const code = r.error?.code === 'ETIMEDOUT' ? 124 : r.status ?? 1;
  log(stateDir, { actor, host, cmd: `fleet-push ${repo}`, code });
  return { code, stdout: tail(r.stdout ?? ''), stderr: tail(r.stderr ?? String(r.error?.message ?? '')) };
}
