// The knowledge base on demand: an agent's charter, its department's docs and the company docs, read through the
// switchyard CLI (switchyard kb toc | kb read <doc> [--section ...] [--page N]) instead of resent in every prompt.
// Read-only. Every path resolves inside the Switchyard home; names never carry a path.
import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { locate, loadRoster } from './store.mjs';
import { founderOf } from './setup.mjs';

/** Doc names -> where they live. base: role (the agent's role folder), dept (its department folder), home (the
 * Switchyard home). path: one file, or a list where the first that exists wins. company/<name> is added at run time
 * for every company/*.md and company/knowledge/*.md not named here. */
export const KB_DOCS = {
  agent: { base: 'role', path: 'AGENT.md', what: 'how you work (read first)' },
  soul: { base: 'role', path: 'SOUL.md', what: 'character and judgment' },
  role: { base: 'role', path: 'ROLE.md', what: 'your mandate, duties, decision rights' },
  knowledgebase: { base: 'role', path: 'KNOWLEDGEBASE.md', what: 'what your role knows' },
  resources: { base: 'role', path: 'RESOURCES.md', what: 'repos, hosts, tools' },
  context: { base: 'role', path: 'memory/CONTEXT.md', what: 'your notes from earlier runs' },
  worklog: { base: 'role', path: 'memory/WORKLOG.md', what: 'your dated work log' },
  ceo: { base: 'home', path: ['ceo/CEO.md', 'founder/FOUNDER.md'], what: "The founder's charter" },
  rules: { base: 'home', path: 'company/RULES.md', what: 'company rules (override any task)' },
  'rules-core': { base: 'home', path: 'company/RULES-CORE.md', what: 'the short form of the rules' },
  company: { base: 'home', path: 'company/COMPANY.md', what: 'the company, products, people' },
  glossary: { base: 'home', path: 'company/GLOSSARY.md', what: 'terms' },
  department: { base: 'dept', path: 'DEPARTMENT.md', what: 'department charter' },
  facts: { base: 'dept', path: ['FACTS.md', 'CLAUDE.md'], what: 'department facts' },
};

const PAGE_CHARS = 6000;
const NAME = /^[a-z0-9][a-z0-9._-]{0,80}$/i;
const fail = (msg) => { throw new Error(msg); };

/** Where an agent's docs live: { home, roleDir, deptDir } (absolute). agent = a roster id, or the founder's id (or none) for the founder. */
function places({ home, agent }) {
  home = realpathSync(locate({ home }).home);
  const roster = loadRoster(home);
  const founder = founderOf(roster);
  const a = agent === founder || !agent ? null : roster.agents.find((x) => x.id === agent) ?? fail(`unknown agent "${agent}"`);
  const dept = a ? roster.departments.find((d) => d.id === a.department) : roster.departments.find((d) => d.executive === founder);
  return { home, roleDir: join(home, a ? a.dir : roster.ceo?.dir ?? 'ceo'), deptDir: dept ? join(home, dept.dir) : null };
}

/** A real file inside home, or null: a symlink or .. that leaves home is never read (nor listed). */
function inside(home, p) {
  let real;
  try { real = realpathSync(p); } catch { return null; }
  if (real !== home && !real.startsWith(home + sep)) return null;
  try { return statSync(real).isFile() ? real : null; } catch { return null; }
}

/** Every doc this agent can read: [{ name, path (absolute), rel, what }], only those that exist. */
function catalog(where) {
  const { home, roleDir, deptDir } = where;
  const base = { role: roleDir, dept: deptDir, home };
  const out = [], seen = new Set();
  for (const [name, d] of Object.entries(KB_DOCS)) {
    if (!base[d.base]) continue;
    for (const rel of [d.path].flat()) {
      const p = inside(home, join(base[d.base], rel));
      if (p) { out.push({ name, path: p, rel: p.slice(home.length + 1), what: d.what }); seen.add(p); break; }
    }
  }
  for (const dir of ['company', 'company/knowledge']) {
    let files = [];
    try { files = readdirSync(join(home, dir)).filter((f) => f.endsWith('.md')).sort(); } catch { /* none */ }
    for (const f of files) {
      const p = inside(home, join(home, dir, f));
      if (p && !seen.has(p)) { out.push({ name: `company/${f.slice(0, -3)}`, path: p, rel: p.slice(home.length + 1), what: dir === 'company' ? 'company doc' : 'company knowledge' }); seen.add(p); }
    }
  }
  return out;
}

/** Headings: [{ level 2|3, title, line }]. Fenced code is skipped. */
function headings(text) {
  const hs = [];
  let fence = false;
  text.split('\n').forEach((l, i) => {
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    const m = !fence && /^(#{2,3})\s+(.+?)\s*#*\s*$/.exec(l);
    if (m) hs.push({ level: m[1].length, title: m[2], line: i });
  });
  return hs;
}

/** Pages of at most pageChars, cut at a line end when one is in the last half of the window. */
function paginate(text, pageChars = PAGE_CHARS) {
  const pages = [];
  let i = 0;
  while (i < text.length) {
    let j = Math.min(i + pageChars, text.length);
    if (j < text.length) { const nl = text.lastIndexOf('\n', j); if (nl > i + pageChars / 2) j = nl + 1; }
    pages.push(text.slice(i, j));
    i = j;
  }
  return pages.length ? pages : [''];
}

const kChars = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

/** The table of contents: each doc with its size and headings (## ones; ### when a doc has fewer than three ##). */
export function kbToc({ home, agent }) {
  const where = places({ home, agent });
  const rows = catalog(where).map((d) => {
    const text = readFileSync(d.path, 'utf8');
    let hs = headings(text);
    if (hs.filter((h) => h.level === 2).length >= 3) hs = hs.filter((h) => h.level === 2);
    const heads = hs.map((h) => h.title.replace(/[*`]/g, '').slice(0, 48)).join(' · ');
    return `${d.name.padEnd(14)} ${kChars(text.length).padStart(5)} chars  ${d.what} (${d.rel})${heads ? `\n    ${heads}` : ''}`;
  });
  return [
    'Knowledge base (read only what the work needs):',
    ...rows,
    'Read: switchyard kb read <doc> [--section "<heading number or words>"] [--page N]  (pages of 6,000 chars)',
  ].join('\n');
}

/** One doc, one section of it, or one page: { text, page, pages }. The text always says how to get more. */
export function kbRead({ home, agent, doc, section, page = 1, pageChars = PAGE_CHARS }) {
  const where = places({ home, agent });
  const name = String(doc ?? '').trim().toLowerCase().replace(/\.md$/, '');
  if (!name) fail('name a doc: switchyard kb toc lists them');
  const [head, rest, ...more] = name.split('/');
  if (more.length || !NAME.test(head) || (rest !== undefined && !NAME.test(rest)) || name.includes('..')) fail(`refused: "${doc}" is not a doc name (switchyard kb toc lists them)`);
  const docs = catalog(where);
  const d = docs.find((x) => x.name.toLowerCase() === name) ?? fail(`no doc "${doc}" for you. Docs: ${docs.map((x) => x.name).join(', ')}`);
  const text = readFileSync(d.path, 'utf8');
  let body = text, label = d.name;
  if (section != null && String(section).trim()) {
    const lines = text.split('\n');
    const hs = headings(text);
    const want = String(section).trim().toLowerCase().replace(/^§\s*/, '');
    const num = /^([a-z]|\d+)(\.\d+)*\.?$/.test(want) ? want.replace(/\.$/, '') : null; // "3", "3.2", "A", "§4"
    const words = want.split(/\s+/).filter(Boolean);
    const hits = hs.filter((h) => {
      const t = h.title.toLowerCase().replace(/[*`]/g, '');
      if (num) return new RegExp(`^(§\\s*)?${num.replace(/\./g, '\\.')}(\\.(?!\\d)|\\s|:|$)`).test(t);
      return words.every((w) => t.includes(w));
    });
    if (!hits.length) fail(`no section "${section}" in ${d.name}. Sections: ${hs.map((h) => h.title).join(' · ') || 'none'}`);
    const h = hits[0];
    const end = hs.find((x) => x.line > h.line && x.level <= h.level)?.line ?? lines.length;
    body = lines.slice(h.line, end).join('\n').trimEnd() + '\n';
    label = `${d.name} § ${h.title}`;
    if (hits.length > 1) label += ` (also matches: ${hits.slice(1, 4).map((x) => x.title).join(' · ')})`;
  }
  const pages = paginate(body, pageChars);
  const n = Math.trunc(Number(page));
  if (!(n >= 1 && n <= pages.length)) fail(`${d.name} has ${pages.length} page(s); --page ${page} is out of range`);
  const sec = section ? ` --section "${section}"` : '';
  const next = n < pages.length ? `Next: switchyard kb read ${d.name}${sec} --page ${n + 1}.` : 'End of ' + (section ? 'section' : 'doc') + '.';
  const top = `[${label} — ${d.rel} — page ${n}/${pages.length}, ${body.length} chars]`;
  return { text: `${top}\n${pages[n - 1].trimEnd()}\n[${next} Other sections and docs: switchyard kb toc]`, page: n, pages: pages.length };
}
