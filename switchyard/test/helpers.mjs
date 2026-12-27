// Scratch switchyard homes for tests: a temp folder under switchyard/.tmp holding a copy of the demo company in
// test/fixtures/tidewater (an invented company: its roster and two company files) and a bin/switchyard that runs this
// checkout's CLI. Nothing outside switchyard/.tmp is written.
import { mkdtempSync, mkdirSync, cpSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { append, load } from '../core/store.mjs';
import { launcherText } from '../core/setup.mjs';

export const SWITCHYARD = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** The demo company every scratch home starts from. */
export const FIXTURE = join(SWITCHYARD, 'test', 'fixtures', 'tidewater');
/** The founder's id in the demo roster. */
export const FOUNDER = 'founder';

export function scratch() {
  mkdirSync(join(SWITCHYARD, '.tmp'), { recursive: true });
  const home = mkdtempSync(join(SWITCHYARD, '.tmp', 'test-'));
  cpSync(FIXTURE, home, { recursive: true });
  const bin = join(home, 'bin', 'switchyard');
  mkdirSync(dirname(bin));
  writeFileSync(bin, launcherText(home, { exe: process.execPath, script: join(SWITCHYARD, 'cli', 'switchyard.mjs'), asNode: false }));
  chmodSync(bin, 0o755);
  const stateDir = join(home, 'state');
  const opts = { home, stateDir };
  return {
    home, stateDir, opts, bin,
    put: (actor, type, data) => append({ actor, type, data }, opts).data,
    // A fresh log opens stopped (settings.autonomyPaused defaults to true): go() is the founder pressing Resume.
    go: () => append({ actor: FOUNDER, type: 'autonomy.resumed', data: { note: 'test: resumed' } }, opts).data,
    snap: () => load(opts),
    cleanup: () => rmSync(home, { recursive: true, force: true }),
  };
}

// Queue tests simulate launches. Keep their eligibility independent of the host
// disk while allowing explicit low-space cases to override the default.
export function scratchQueue() {
  const s = scratch();
  s.opts.diskFree = () => 300;
  return s;
}
