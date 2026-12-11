// The cast assignment (src/lib/characters.ts, run here by Node's type stripping): deterministic per agent, for any
// company; a department's people share a colour; every character draws as a small, safe SVG.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accessoryFor, characterFor, colorOf, setCastOrder, svgFor, MOOD_OF, PALETTE, SHAPES, FRAMES } from '../src/lib/characters.ts';

const a = { id: 'cormac-hale', title: 'Verification & Probe Engineer', department: 'buoys', level: 'employee' };

test('the same agent always gets the same character', () => {
  assert.deepEqual(characterFor(a), characterFor({ ...a }));
  assert.notDeepEqual(characterFor(a), characterFor({ ...a, id: 'someone-else' }));
});

test('colour by department (roster order), shape by agent, tier by level, accessory by title', () => {
  setCastOrder(['product', 'growth', 'buoys']);
  assert.deepEqual(colorOf('product'), PALETTE[0]); assert.deepEqual(colorOf('buoys'), PALETTE[2]);
  const c = characterFor(a), mate = characterFor({ ...a, id: 'teammate' }), other = characterFor({ ...a, department: 'growth' });
  assert.equal(c.color, mate.color); assert.notEqual(c.color, other.color);
  assert.ok(SHAPES[c.form] && c.d === SHAPES[c.form].d); assert.equal(c.render, `${c.form}.${PALETTE[2][0]}`);
  assert.equal(c.accessory, 'glasses');
  assert.equal(accessoryFor('Platform SRE'), 'antenna');
  assert.equal(accessoryFor('Tides Support Responder'), 'headset');
  assert.equal(accessoryFor('Office Manager'), 'none');
  const exec = characterFor({ ...a, level: 'executive' });
  assert.equal(exec.tier, 'executive'); assert.equal(exec.accessory, 'none');
  // a department the roster does not list still gets a stable colour
  assert.deepEqual(colorOf('somewhere-new'), colorOf('somewhere-new'));
  setCastOrder([]);
});

test('every presence has a mood; every shape is used; every frame is a small safe SVG', () => {
  for (const p of ['working', 'in_review', 'blocked', 'idle', 'off']) assert.ok(MOOD_OF[p]);
  const seen = new Set();
  const BAD = /<\s*(script|foreignObject|image|use|a|style)\b|\bon\w+\s*=|href|url\(/i;
  for (let i = 0; i < 400; i++) {
    const c = characterFor({ id: `agent-${i}`, title: 'Analyst', department: `dept-${i % 9}`, level: i % 11 === 0 ? 'executive' : 'employee' });
    seen.add(c.form);
    assert.ok(c.breathe >= 3.4 && c.breathe <= 5.0 && c.blink >= 3.2 && c.blink <= 7.2 && c.sway >= 6 && c.sway <= 11);
    for (const f of FRAMES) {
      const svg = svgFor(c, f);
      assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 100 100">[^]{20,3000}<\/svg>$/);
      assert.ok(!BAD.test(svg));
    }
  }
  assert.equal(seen.size, Object.keys(SHAPES).length);
});
