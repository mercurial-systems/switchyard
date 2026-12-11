// A signed-out Claude is told apart from a failed question, and a retry really moves to the other sign-in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildTurn, signedOut } from '../core/assistant.mjs';
import { createWorkspace, draftOrg } from '../core/setup.mjs';
import { load, locate } from '../core/store.mjs';

test('signed-out errors are recognised', () => {
  assert.ok(signedOut('Failed to authenticate: OAuth session expired and could not be refreshed'));
  assert.ok(signedOut('Failed to authenticate: this login reached its time limit and cannot be renewed. Run `claude auth login`'));
  assert.ok(!signedOut('claude exited with 1')); assert.ok(!signedOut('You have hit your usage limit'));
});

test('with no conversation yet, a retry avoids the sign-in that just failed', () => {
  const home = mkdtempSync(join(tmpdir(), 'sy-signin-'));
  try {
    createWorkspace(home, draftOrg({ founder: 'Maya Chen', company: 'Loomwork', what: 'Hand-woven rugs sold online', industry: 'ecommerce', stage: 'launched', tools: [], goal: 'Ship the first order' }), {});
    const accounts = [{ id: 'claude', name: 'Claude (main)', configDir: null }, { id: 'claude_two', name: 'Claude 2', configDir: '/tmp/two' }];
    const loc = locate({ home }); const base = { home, stateDir: loc.stateDir, snap: load(loc), message: 'hi', claudeBin: '/bin/claude', accounts };
    assert.equal(buildTurn(base).session.accountId, 'claude');
    assert.equal(buildTurn({ ...base, switchAccount: true, avoid: 'claude' }).session.accountId, 'claude_two');
    assert.equal(buildTurn({ ...base, switchAccount: true, avoid: 'claude_two' }).session.accountId, 'claude');
  } finally { rmSync(home, { recursive: true, force: true }); }
});
