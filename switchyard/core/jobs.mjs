// Hire for a job, not a task. A job is a role with a mission, goals for its first month and the things it keeps an eye on.
// Hiring one adds the person to the org chart (core/setup.mjs hireAgent), writes the mission and goals into their ROLE.md
// (the prompt's role card reads them), records each goal, gives them an onboarding task (learn the company, write a plan for
// the month) and puts them on rounds (core/rounds.mjs) so they look for work by themselves. Node built-ins only.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { hireAgent, readRoster } from './setup.mjs';

/** The job library: ten roles most young companies need and few can staff. */
export const JOBS = [
  { id: 'compute', title: 'Compute Lead', depts: ['engineering', 'platform', 'infra', 'data-ai', 'tools'], words: ['engineer', 'platform', 'infra', 'tool'],
    mission: 'Keep every server, GPU and cloud service earning what it costs.',
    goals: ['Map every machine, service and bill the company pays for', 'Flag anything idle or oversized, with what it costs each month', 'Shut down waste once its owner signs off', 'Set up a check that catches new waste within a day'],
    watches: ['cloud bills', 'deploy logs', 'usage dashboards'], pitch: 'Cuts spend on idle servers and GPUs.' },
  { id: 'market-research', title: 'Market Researcher', depts: ['growth', 'marketing', 'sales', 'outreach'], words: ['growth', 'market', 'sales', 'outreach'],
    mission: 'Know what competitors are doing before customers tell us.',
    goals: ['List the five closest competitors and how each one prices', 'Track their launches, price changes and hiring', 'Send the founder a short brief every week', 'Flag a competitor price cut the same day'],
    watches: ['competitor websites', 'industry news', 'social posts'], pitch: 'Flags competitor price cuts before you lose deals.' },
  { id: 'customer-success', title: 'Customer Success Lead', depts: ['success', 'support', 'customers', 'harbor'], words: ['success', 'support', 'customer', 'client'],
    mission: 'Keep every customer answered, unblocked and growing.',
    goals: ['Learn the product and every account', 'Answer setup questions before customers get stuck', 'Get customer bugs fixed together with engineering', 'Flag at-risk accounts before renewal'],
    watches: ['support inbox', 'shared customer channels', 'account health', 'product usage'], pitch: 'Flags at-risk accounts before they churn.' },
  { id: 'recruiting', title: 'Recruiter', depts: ['operations', 'people', 'talent'], words: ['people', 'operation', 'talent', 'hiring'],
    mission: 'Close great candidates before competitors do.',
    goals: ['Write each open role with its hiring manager', 'Bring a shortlist for every open role each week', 'Answer every candidate within a day', 'Book interviews without the back-and-forth'],
    watches: ['applications', 'interview calendar', 'candidate email'], pitch: 'Closes top candidates before competitors do.' },
  { id: 'procurement', title: 'Procurement Lead', depts: ['operations', 'finance'], words: ['finance', 'operation'],
    mission: 'Never pay for something nobody uses.',
    goals: ['List every subscription, seat and contract', 'Find the seats and tools nobody uses', 'Warn the owner 30 days before any renewal', 'Cancel or renegotiate with the owner\'s sign-off'],
    watches: ['invoices', 'card statements', 'renewal dates'], pitch: 'Catches renewals before you pay for unused seats.' },
  { id: 'product', title: 'Product Lead', depts: ['product', 'charts'], words: ['product', 'design'],
    mission: 'Ship what customers need, from request to launch.',
    goals: ['Turn customer requests into clear tickets', 'Keep the roadmap in order of what matters most', 'Write the spec and the launch note for each feature', 'Unblock engineering the same day'],
    watches: ['feature requests', 'issue tracker', 'customer feedback'], pitch: 'Takes features from ticket to launch.' },
  { id: 'ai-search', title: 'AI Search Lead', depts: ['growth', 'marketing', 'outreach'], words: ['growth', 'market', 'content'],
    mission: 'Be the answer when people ask an AI assistant about our space.',
    goals: ['Check what AI assistants say about us and our competitors', 'Write comparison and how-to pages that answer real questions', 'Fix wrong or stale facts about the product', 'Report what changed every week'],
    watches: ['AI assistant answers', 'search traffic', 'competitor pages'], pitch: 'Ships comparison pages before AI recommends a competitor.' },
  { id: 'devrel', title: 'Developer Relations Lead', depts: ['devrel', 'engineering', 'tools'], words: ['developer', 'engineer', 'docs'],
    mission: 'Docs that are right the day the code ships.',
    goals: ['Read every merged change and update the docs it affects', 'Write one example or guide each week', 'Answer developer questions in public channels', 'Flag confusing APIs to engineering'],
    watches: ['merged pull requests', 'docs site', 'developer forum'], pitch: 'Updates docs as code ships.' },
  { id: 'ai-spend', title: 'AI Spend Lead', depts: ['data-ai', 'engineering', 'tools'], words: ['ai', 'data', 'engineer'],
    mission: 'The same results for a smaller model bill.',
    goals: ['Measure what each workflow spends on AI models', 'Test cheaper models against the current ones', 'Switch only where quality holds', 'Report the savings every week'],
    watches: ['model usage', 'token bills', 'evaluation results'], pitch: 'Tests cheaper models before token bills balloon.' },
  { id: 'finance', title: 'Finance Lead', depts: ['operations', 'finance'], words: ['finance', 'operation', 'account'],
    mission: 'Cash in on time, cash out on purpose.',
    goals: ['Know every open invoice and who owes it', 'Chase overdue invoices politely and on schedule', 'Close the books each month', 'Warn the founder when the runway changes'],
    watches: ['invoices', 'bank feed', 'failed payments'], pitch: 'Chases overdue invoices before cash runs short.' },
];

export const jobOf = (id) => JOBS.find((j) => j.id === id) ?? null;

/** The department a job best fits in this company: a matching id, else a name with one of its words, else the first. */
export function suggestDepartment(roster, job) {
  const ds = roster.departments ?? [];
  for (const id of job.depts ?? []) { const d = ds.find((x) => x.id === id); if (d) return d.id; }
  for (const w of job.words ?? []) { const d = ds.find((x) => `${x.name} ${x.mission ?? ''}`.toLowerCase().includes(w)); if (d) return d.id; }
  return ds[0]?.id ?? null;
}

/** The job library for this company: each job with the department it would join. */
export function jobsFor(roster) {
  return JOBS.map((j) => ({ id: j.id, title: j.title, mission: j.mission, goals: j.goals, watches: j.watches, pitch: j.pitch, department: suggestDepartment(roster, j) }));
}

const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const listOf = (v, n, each) => [...new Set((Array.isArray(v) ? v : String(v ?? '').split('\n')).map((x) => clip(x, each)).filter(Boolean))].slice(0, n);

/** The ROLE.md sections a job adds: Mission (the role card's mission), First month goals and What you watch. */
export function jobSections({ mission, goals, watches }) {
  return ['', '## Mission', '', mission, '', '## First month goals', '', ...goals.map((g) => `- ${g}`), '', '## What you watch', '', ...watches.map((w) => `- ${w}`),
    '', 'You were hired for a job, not a task: work on what matters most for this mission, not only what you are handed. On your rounds, propose what you find (`switchyard propose`).', ''].join('\n');
}

/**
 * Hire someone for a job. spec: { job (an id from JOBS) | title, mission, goals[], watches[], department, name, every }.
 * append(type, data) writes to the record as the hirer (store.append bound to an actor). Returns { agent, boss, department, goals, task }.
 */
export function hireForJob(home, spec = {}, { by = null, append } = {}) {
  if (typeof append !== 'function') throw new Error('hireForJob needs append');
  const base = spec.job ? jobOf(spec.job) ?? (() => { throw new Error(`no job "${spec.job}" in the library`); })() : null;
  const title = clip(spec.title || base?.title, 60); if (!title) throw new Error('a job needs a title');
  const mission = clip(spec.mission || base?.mission, 300); if (!mission) throw new Error('a job needs a mission: one sentence on what it is for');
  const goals = listOf(spec.goals ?? base?.goals, 6, 200); if (!goals.length) throw new Error('give the job at least one goal for its first month');
  const watches = listOf(spec.watches ?? base?.watches, 12, 120);
  const roster = readRoster(home);
  const department = spec.department || (base ? suggestDepartment(roster, base) : null);
  if (!department) throw new Error('say which department the hire joins');
  const r = hireAgent(home, { title, focus: mission, department, name: spec.name, level: 'employee', source: base ? `job:${base.id}` : 'job' }, { by });
  const a = r.agent;
  try { appendFileSync(join(home, a.dir, 'ROLE.md'), jobSections({ mission, goals, watches })); } catch { /* the role folder is written by hireAgent */ }
  try {
    const ctx = join(home, a.dir, 'memory', 'CONTEXT.md');
    writeFileSync(ctx, `${readFileSync(ctx, 'utf8').trimEnd()}\n\nHired for a job: ${mission} Start with the onboarding task, then work on your first month goals.\n`);
  } catch { /* no context file */ }
  const made = [];
  for (const g of goals) made.push(append('goal.created', { title: g, outcome: g, level: 'project', departments: [a.department], ownerId: a.id, source: 'hire' }).data.id);
  const task = append('task.created', {
    title: `Get to know the company and plan your first month as ${title}`, department: a.department, ownerId: a.id, priority: 'P1',
    outcome: `A one-page plan for the first month: what you learned about the company, what you will do first for "${mission}" and what you need.`,
    doneCriteria: ['Read the company files, your department\'s files and the open work', `A plan in your role folder covering each first-month goal (${goals.length})`, 'Anything you need (access, connections, people) asked for with a decision request or blocker'],
  }).data.id;
  const every = spec.every ?? 'day';
  append('round.set', { agentId: a.id, every, watches });
  return { ...r, goals: made, task, every };
}
