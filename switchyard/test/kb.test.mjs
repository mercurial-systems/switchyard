// The knowledge base on demand (core/kb.mjs) and its CLI (switchyard kb ...), on a scratch home with small docs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, symlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { scratch } from './helpers.mjs';
import { KB_DOCS, kbToc, kbRead } from '../core/kb.mjs';

const s = scratch();
after(() => s.cleanup());
const put = (rel, text) => { mkdirSync(join(s.home, rel, '..'), { recursive: true }); writeFileSync(join(s.home, rel), text); };
const role = 'departments/charts/executive';   // corinne-vale's role folder in the roster
put(`${role}/AGENT.md`, '# Agent\n\n## Identity\nYou are Corinne.\n\n## Your files\nROLE.md and friends.\n');
put(`${role}/ROLE.md`, '# Role\n\n## 1. Mandate\nRun Charts.\n\n## 2. Responsibilities\nMany.\n\n### 2.1 Releases\nShip safely.\n\n### 2.2 Docs\nKeep docs true.\n\n## 3. Decision rights\nSome.\n');
put(`${role}/memory/CONTEXT.md`, '## Now\nWorking on funding.\n');
put('departments/charts/DEPARTMENT.md', '# Charts\n\n## 1. Mission\nA venue.\n\n## 2. Scope\n' + 'Long scope line about markets and keepers.\n'.repeat(400));
put('departments/charts/CLAUDE.md', '# Charts facts\n\n## Facts you must never get wrong\nThe program id is X.\n');
put('company/RULES.md', '# Rules\n\n## A. Production and code\nDo not break live.\n\n## B. Secrets\nNever print one.\n');
put('company/knowledge/DIGEST.md', '# Digest\n\n## 1. Chain\nUp.\n');
writeFileSync(join(s.home, 'outside.md'), 'not a doc');
symlinkSync('/etc/hostname', join(s.home, 'company/knowledge/escape.md'));

const sy = (agent, ...args) => {
  const env = { ...process.env, SWITCHYARD_HOME: s.home, SWITCHYARD_STATE_DIR: s.stateDir };
  delete env.SWITCHYARD_AGENT_ID;
  if (agent) env.SWITCHYARD_AGENT_ID = agent;
  return spawnSync(s.bin, args, { env, encoding: 'utf8' });
};

test('kb: the doc names cover charter, department and company docs', () => {
  for (const k of ['agent', 'soul', 'role', 'knowledgebase', 'resources', 'context', 'worklog', 'rules', 'rules-core', 'department', 'facts', 'glossary', 'company']) assert.ok(KB_DOCS[k], k);
});

test('kb: toc lists the docs that exist with sizes and headings', () => {
  const toc = kbToc({ home: s.home, agent: 'corinne-vale' });
  assert.match(toc, /^agent\s+\d+ chars .*\(departments\/charts\/executive\/AGENT\.md\)\n {4}Identity · Your files/m);
  assert.match(toc, /^role .*\n {4}1\. Mandate · 2\. Responsibilities · 3\. Decision rights$/m, '## headings when there are three or more');
  assert.match(toc, /^department\s+1[67]\.\dk chars/m);
  assert.match(toc, /^facts .*departments\/charts\/CLAUDE\.md/m, 'department CLAUDE.md when there is no FACTS.md');
  assert.match(toc, /^rules .*company\/RULES\.md/m);
  assert.match(toc, /^company\/DIGEST .*company\/knowledge\/DIGEST\.md/m);
  assert.ok(!/soul|knowledgebase|escape/.test(toc), 'missing docs and links out of the home are not listed');
  assert.match(toc, /switchyard kb read <doc>/);
});

test('kb: read a doc, a section by number or words, and pages', () => {
  const r = kbRead({ home: s.home, agent: 'corinne-vale', doc: 'AGENT' });
  assert.equal(r.pages, 1);
  assert.match(r.text, /^\[agent — departments\/charts\/executive\/AGENT\.md — page 1\/1, \d+ chars\]\n# Agent/);
  assert.match(r.text, /\[End of doc\. Other sections and docs: switchyard kb toc\]$/);
  const sec = kbRead({ home: s.home, agent: 'corinne-vale', doc: 'role', section: '2' }).text;
  assert.ok(sec.includes('## 2. Responsibilities') && sec.includes('2.2 Docs') && !sec.includes('Decision rights') && !sec.includes('Mandate'), 'a ## section runs to the next ##');
  const sub = kbRead({ home: s.home, agent: 'corinne-vale', doc: 'role', section: '2.1' }).text;
  assert.ok(sub.includes('Ship safely') && !sub.includes('Keep docs true'), 'a ### section runs to the next ### or ##');
  assert.match(kbRead({ home: s.home, agent: 'corinne-vale', doc: 'role', section: 'DECISION rights' }).text, /## 3\. Decision rights\nSome\./);
  assert.match(kbRead({ home: s.home, agent: 'corinne-vale', doc: 'rules', section: 'B' }).text, /## B\. Secrets\nNever print one\./);
  assert.throws(() => kbRead({ home: s.home, agent: 'corinne-vale', doc: 'role', section: 'payroll' }), /no section "payroll" in role\. Sections: 1\. Mandate/);
  const p1 = kbRead({ home: s.home, agent: 'corinne-vale', doc: 'department' });
  assert.equal(p1.pages, 3);
  assert.ok(p1.text.length < 6200);
  assert.match(p1.text, /\[Next: switchyard kb read department --page 2\. Other sections and docs: switchyard kb toc\]$/);
  const p3 = kbRead({ home: s.home, agent: 'corinne-vale', doc: 'department', page: 3 });
  assert.match(p3.text, /page 3\/3/);
  assert.match(p3.text, /End of doc\./);
  assert.match(kbRead({ home: s.home, agent: 'corinne-vale', doc: 'department', section: 'scope', page: 2 }).text, /Next: switchyard kb read department --section "scope" --page 3\./);
  assert.throws(() => kbRead({ home: s.home, agent: 'corinne-vale', doc: 'department', page: 9 }), /has 3 page\(s\)/);
});

test('kb: names with paths, files outside the home and links out are refused', () => {
  for (const bad of ['../../outside.txt', 'company/../../outside', '/outside.txt', ['company', 'knowledge', 'DIGEST'].join('/'), '..', 'outside']) {
    assert.throws(() => kbRead({ home: s.home, agent: 'corinne-vale', doc: bad }), /refused|no doc/, bad);
  }
  assert.throws(() => kbRead({ home: s.home, agent: 'corinne-vale', doc: 'company/escape' }), /no doc "company\/escape"/);
  assert.throws(() => kbToc({ home: s.home, agent: 'mallory' }), /unknown agent "mallory"/);
});

test('kb: the CLI', () => {
  const toc = sy('corinne-vale', 'kb');
  assert.equal(toc.status, 0);
  assert.match(toc.stdout, /^Knowledge base/);
  assert.equal(sy('corinne-vale', 'kb', 'toc').stdout, toc.stdout);
  const r = sy('corinne-vale', 'kb', 'read', 'role', '--section', '1');
  assert.match(r.stdout, /## 1\. Mandate\nRun Charts\./);
  const p = sy('corinne-vale', 'kb', 'read', 'department', '--page', '2');
  assert.match(p.stdout, /page 2\/3/);
  const bad = sy('corinne-vale', 'kb', 'read', '../../etc/' + 'passwd');
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /^switchyard: refused/);
  assert.match(sy('corinne-vale', 'kb', 'read').stderr, /doc name/);
  assert.match(sy(null, 'kb').stdout, /rules/, 'The founder has the company docs');
});
