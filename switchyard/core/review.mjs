// Review: the only things that wait on a person.
//
// There are no blockers in the work loop. An agent clears whatever stands in its way itself: it finds another route,
// another tool, another host, asks a teammate, reads the docs, or decides. Four kinds of work, and only these, go to
// the founder for review, because they need a human hand on them:
//   payments   money: payment details, charges, transfers, moving funds or treasury
//   personal   personal information: the founder's own, or anyone's private data
//   keys       private keys and key operations: reading, using, printing or rotating a private key or secret
//   authority  authority and upgrades: upgrading production (a chain, a program or contract), changing who controls
//              something (an upgrade or admin authority, account or domain ownership), arming a timelock
// This holds for every company that runs Switchyard; a company adds its own patterns in company/review-guards.txt.
// A task with an open review item is "in review": its owner moves on to its next task and picks this one up again,
// on its own, the moment the founder approves. The record keeps the old event names (blocker.raised / blocker.resolved)
// and B- ids so older logs still read; only the meaning changed.

export const REVIEW = ['payments', 'personal', 'keys', 'authority'];
/** Older hard-line names that still mean a review category. destructive, humanAccess and outbound no longer do. */
const LEGACY = { funds: 'payments', secrets: 'keys' };
export const REVIEW_LABEL = { payments: 'Payments', personal: 'Personal info', keys: 'Private keys', authority: 'Authority & upgrades' };
export const REVIEW_WHAT = {
  payments: 'payment details, charges, transfers, moving funds or the protocol treasury',
  personal: "personal information: the founder's own, or anyone's private data",
  keys: 'private keys and key operations: reading, using, printing or rotating a private key or secret',
  authority: 'authority and upgrades: upgrading production (a chain, program or contract), changing who controls something (an upgrade or admin authority, account or domain ownership), arming a timelock',
};
/** A review category from what an agent typed (case and the older names forgiven), or null. */
export function reviewCategory(v) {
  if (v == null || v === '') return null;
  const k = String(v).trim().toLowerCase();
  if (REVIEW.includes(k)) return k;
  const legacy = LEGACY[k] ?? LEGACY[String(v).trim()];
  if (legacy) return legacy;
  if (['payment', 'money', 'funds', 'treasury'].includes(k)) return 'payments';
  if (['personal-info', 'pii', 'founder'].includes(k)) return 'personal';
  if (['key', 'private-keys', 'private-key', 'secret', 'secrets'].includes(k)) return 'keys';
  if (['upgrade', 'chain', 'chain-authority', 'timelock'].includes(k)) return 'authority';
  return null;
}
/** The review category an item (a blocker or a decision) carries, or null: then it is not the founder's. */
export const reviewOf = (item) => reviewCategory(item?.hardLine);

export const NOT_REVIEW = 'Only payments, personal information, private keys, and authority & upgrades go to the founder for review '
  + '(--review payments|personal|keys|authority). Everything else is yours to clear: find another route, another tool or '
  + 'host, read the docs, ask a teammate with `switchyard say`, or decide it and note why. Then keep going; if you truly '
  + 'cannot finish, deliver what you have with what is left named as next steps.';

/** What the owner is told when the Switchyard hands an item that is not a review item back to them, by kind. */
export function returnNote(b) {
  const how = {
    access: 'Your run reaches the open internet, and the company machines through `switchyard fleet <machine> \'<cmd>\'` (`switchyard fleet` lists them). If one route refuses you, take another.',
    resource: 'Find or make what you need: the company drive, the repos, the company machines, the web, or a teammate.',
    dependency: 'Do the part you can now, mock or stub the rest, or take the dependency on yourself; say who you need with `switchyard say`.',
    decision: 'Decide it within your role, write down why, and continue. Your executive can overrule later.',
    technical: 'Dig in: read the source and logs, try another approach, test it on a company machine. Note what you tried.',
  }[b.kind] ?? 'Clear it yourself and continue.';
  return `Not a review item (only payments, personal information, private keys, and authority & upgrades are), so it is yours to clear. ${how} Then keep going; if you truly cannot finish, deliver what you have with what is left named as next steps.`;
}

// ---------------------------------------------------------------- commands on company machines
// `switchyard fleet` runs a command on a company machine outside the run sandbox. These need the founder: they go to
// review. Generic for any company; a company adds its own in company/review-guards.txt (one per line:
// "<payments|personal|keys|authority> <regular expression>", # comments).
const GUARDS = [
  ['authority', /\bsolana\s+program\s+(deploy|upgrade|write-buffer|set-upgrade-authority|set-buffer-authority|close|extend)\b/i],
  ['authority', /\banchor\s+(deploy|upgrade)\b/i],
  ['authority', /\b(set-upgrade-authority|upgrade-authority|set-authority|transfer-authority|transferownership|renounceownership)\b/i],
  ['authority', /\bforge\s+script\b[^;&|]*--broadcast\b|\bhardhat\b[^;&|]*\bdeploy\b[^;&|]*--network\s+main/i],
  ['authority', /\btimelock\b/i],
  ['authority', /\b(reboot|shutdown|halt|poweroff)\b/i],
  ['authority', /\b(mkfs|wipefs)\b|\bdd\s+if=|\brm\s+-[a-z]*r[a-z]*f?\s+(\/|~)(\s|$)/i],
  ['keys', /(keypair[^\s]*\.json|\.pem\b|\bid_(rsa|ecdsa|ed25519)\b|\.key\b|(^|[\s/])\.env\b|solana-keygen|\.ssh\/|private[_-]?key|mnemonic|seed[_-]?phrase)/i],
  ['payments', /\b(solana|spl-token)\s+(transfer|pay)\b|\bcast\s+send\b[^;&|]*--value\b|\bstripe\s+(charges|payouts|transfers|refunds)\s+create\b/i],
];
/** company/review-guards.txt: the company's own patterns (lines "<category> <regex>"). */
export function companyGuards(text) {
  const out = [];
  for (const raw of String(text ?? '').split('\n')) {
    const line = raw.trim(); if (!line || line.startsWith('#')) continue;
    const m = /^(\S+)\s+(.+)$/.exec(line); const cat = m && reviewCategory(m[1]);
    if (!cat) continue;
    try { out.push([cat, new RegExp(m[2], 'i')]); } catch { /* a bad line is skipped */ }
  }
  return out;
}
/** The review category a machine command needs, or null when the agent may just run it. */
export function guardCommand(cmd, extra = []) {
  for (const [cat, re] of [...GUARDS, ...extra]) if (re.test(String(cmd ?? ''))) return cat;
  return null;
}
