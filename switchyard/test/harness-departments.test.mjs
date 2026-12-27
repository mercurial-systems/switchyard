import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { departmentRooms } from '../src/lib/harness-departments.ts';

const roster = JSON.parse(readFileSync(new URL('./fixtures/tidewater/org/roster.json', import.meta.url)));
const harbor = 'harriet-stone', charts = 'corinne-vale';
const turn = (id, agentId, sessionId, state) => ({ id, agentId, sessionId, live: state && { state } });
const ids = xs => xs.map(x => x.id);

test('Harness follows the reporting line and keeps the full team in its own department', () => {
  const teams = departmentRooms(roster, [], [], new Set());
  assert.deepEqual(ids(teams), ids(roster.departments));
  const [first, second] = teams;
  assert.deepEqual(ids(first.leads), ['harriet-stone', 'tobias-keane']);
  assert.deepEqual(first.agents.slice(0, 2), first.leads);
  assert.deepEqual(ids(second.leads), [charts]);
  assert.equal(second.agents[0].id, charts);
  assert.ok(teams.every(team => team.agents.every(a => a.department === team.id)));
  assert.deepEqual(ids(teams.flatMap(t => t.agents)).sort(), ids(roster.agents).sort());
});

test('Harness groups open sessions, prioritises questions and keeps unrelated runs separate', () => {
  const turns = [
    turn('queued', harbor, null, 'queued'),
    turn('active', harbor, 'a', 'running'),
    turn('question', harbor, 'q', 'running'),
    turn('prior', harbor, 'q'),
    turn('ended', harbor, 'z'),
    turn('cli1', harbor, null),
    turn('cli2', harbor, null),
    turn('other', charts, 'b', 'running'),
    { ...turn('request', charts, null), saved: { status: 'requested' } },
  ];
  const [first, second] = departmentRooms(roster, [], turns, new Set(['q', 'z']));
  assert.deepEqual(ids(first.open), ['question', 'active', 'queued']);
  assert.equal(first.needsYou, 1);
  assert.deepEqual(ids(first.history), ['ended', 'cli1', 'cli2']);
  assert.deepEqual(ids(second.open), ['other', 'request']);
  assert.equal(second.needsYou, 0);
});

test('Harness keeps former agents’ transcripts reachable without mixing teams', () => {
  const tasks = [{ id: 'T-1', department: 'charts' }];
  const turns = [
    { ...turn('cross', harbor, 'a'), taskId: 'T-1' },
    { ...turn('departed', 'former', 'b'), taskId: 'T-1' },
    turn('unknown', 'former', 'c'),
  ];
  const teams = departmentRooms(roster, tasks, turns, new Set());
  assert.deepEqual(ids(teams[0].history), ['cross']);
  assert.deepEqual(ids(teams[1].history), ['departed']);
  assert.deepEqual(ids(teams.at(-1).history), ['unknown']);
});
