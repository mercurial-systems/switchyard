/**
 * The model rule, enforced here and in the engine config, never by a setting:
 * - Fable is never used. The best model any run may use is Opus 5.5.
 * - Any run that touches code uses Opus 5.5. Never Sonnet for code, and never a fallback: if Opus 5.5 is not
 *   available the run is refused.
 * - Sonnet 5.5 may be used for work that is not coding (writing in a department the roster marks as not code,
 *   inbox triage, read-only notes).
 * - A second Claude sign-in is optional: $SWITCHYARD_CLAUDE_2_DIR names its Claude config folder. With two, the engine
 *   pools them as one round-robin provider (claude_pool) and moves on when one runs dry.
 */
import { existsSync } from 'node:fs';

export const CODING_MODEL = 'anthropic/opus-5-5';
export const LIGHT_MODEL = 'anthropic/sonnet-5-5';
/** The only Claude models any Switchyard run, session or subagent may use. */
export const CLAUDE_ALLOWED = Object.freeze([CODING_MODEL, LIGHT_MODEL]);
/** Subagents may be asked to edit code, so they only get Opus 5.5. */
export const CLAUDE_SUBAGENT_ALLOWED = Object.freeze([CODING_MODEL]);
/** Whether a roster department's work is code. The roster says so: a department with `code: false` (marketing, sales,
 * finance and the like) is not; any other department is. A task that names repos is coding in every department. */
export const isCodeDepartment = (department) => department?.code !== false;
export const POOL_ID = 'claude_pool';

export const isFable = (m) => /fable/i.test(String(m ?? ''));

/** "opus" / "opus-5-5" / "claude-opus-5-5" / "anthropic/opus-5-5" -> "anthropic/opus-5-5"; other text is returned as given. */
export function claudeModelId(want) {
  const w = String(want ?? '').trim().toLowerCase();
  if (!w) return null;
  if (w === 'opus') return CODING_MODEL;
  if (w === 'sonnet') return LIGHT_MODEL;
  const bare = w.replace(/^anthropic\//, '').replace(/^claude-/, '');
  return `anthropic/${bare}`;
}

/** The claude CLI's name for an engine model id: "anthropic/opus-5-5" -> "claude-opus-5-5". */
export const cliModelName = (id) => `claude-${String(id).replace(/^anthropic\//, '')}`;

/**
 * Whether a run touches code. Conservative on purpose: a task that names a repo counts as coding in any department,
 * and in a code department so does anything that may write files, any review and any task. `department` is the
 * agent's roster department (its `code` flag decides; a department the caller cannot name counts as code).
 */
export function isCodingRun({ department = null, task = null, review = null, access = null }) {
  if ((task?.repos ?? []).length) return true;
  if (!isCodeDepartment(department)) return false;
  return access === 'workspace_write' || Boolean(review) || Boolean(task);
}

/** Why a model setting breaks the rule, or null. */
export function modelSettingProblem(value) {
  if (value == null) return null;
  if (isFable(value)) return `Fable models are never used in Switchyard; the best allowed model is Opus 5.5`;
  const v = String(value);
  if (v.startsWith('codex-cli/') || v.startsWith('gpt-')) return null;   // Codex names are checked on their own side
  const id = claudeModelId(v);
  return CLAUDE_ALLOWED.includes(id) ? null : `"${value}" is not allowed: Switchyard uses Opus 5.5 (all coding) or Sonnet 5.5 (non-coding work) only`;
}

/** The Claude sign-ins on this computer: the main one, plus a second when $SWITCHYARD_CLAUDE_2_DIR names its config folder
 * (unset or "off": the main one alone). The main one keeps Claude Code's default folder (no config_dir), so its
 * keychain entry stays the one the person signed in with. */
export function claudeAccounts(env = process.env) {
  const two = env.SWITCHYARD_CLAUDE_2_DIR;
  const list = [{ id: 'claude', name: 'Claude (main)', configDir: null }];
  if (two && two !== 'off' && existsSync(two)) list.push({ id: 'claude_two', name: 'Claude 2', configDir: two });
  return list;
}

/** The engine TOML for both accounts and the pool over them. */
export function claudeProvidersToml(accounts = claudeAccounts(), q = JSON.stringify) {
  const arr = (xs) => `[${xs.map(q).join(', ')}]`;
  const lines = [];
  for (const a of accounts) {
    lines.push(`[providers.${a.id}]`, 'type = "claude"', `name = ${q(a.name)}`, 'enabled = true',
      ...(a.configDir ? [`config_dir = ${q(a.configDir)}`] : []),
      `include_models = ${arr(CLAUDE_ALLOWED)}`, `include_subagent_models = ${arr(CLAUDE_SUBAGENT_ALLOWED)}`, '');
  }
  if (accounts.length > 1) {
    lines.push(`[providers.${POOL_ID}]`, 'type = "smart"', `name = ${q('Claude (both sign-ins)')}`, 'enabled = true', 'strategy = "round_robin"',
      `providers = ${arr(accounts.map((a) => a.id))}`,
      `include_models = ${arr(CLAUDE_ALLOWED)}`, `include_subagent_models = ${arr(CLAUDE_SUBAGENT_ALLOWED)}`, '');
  }
  return lines.join('\n');
}

/** Round-robin account for the claude-cli fallback runtime: { CLAUDE_CONFIG_DIR } or {} for the main account. */
let turn = 0;
export function nextCliAccountEnv(accounts = claudeAccounts()) {
  const a = accounts[turn++ % accounts.length];
  return a?.configDir ? { CLAUDE_CONFIG_DIR: a.configDir } : {};
}
