// Model sources: what the company's agents run on. Switchyard is not a model router and sells no model access: every
// source here is the founder's own. Three kinds:
//   builtin  Claude (the founder's own Claude Code sign-in) and Codex (their ChatGPT sign-in): always in the engine.
//   agent    another vendor's own agent program, signed in by the founder, driven over the Agent Client Protocol:
//            Switchyard starts the program and talks to it; it never reads or copies that program's sign-in.
//   key      a model API the founder has a key for (or a model running on their own machine), in the OpenAI style.
// The engine reads its config when it starts, so a change here applies at the next engine start.

export const BUILTIN = ['claude', 'codex'];
const RESERVED = new Set([...BUILTIN, 'bedrock', 'verity', 'claude_code', 'codex_cli', 'claude_two', 'claude_pool', 'smart', 'router', 'acp']);
export const PROVIDER_RE = /^[a-z][a-z0-9_]{1,30}$/;
/** A provider setting names Claude, Codex, or a model source the founder added (checked against the engine at run time). */
export const validProvider = (v) => typeof v === 'string' && PROVIDER_RE.test(v);

const agent = (id, name, command, args, signIn, plan, extra = {}) => ({ id, name, kind: 'agent', command, args, signIn, plan, ...extra });
const key = (id, name, baseUrl, where, plan, extra = {}) => ({ id, name, kind: 'key', baseUrl, where, plan, ...extra });
export const SOURCES = [
  { id: 'claude', name: 'Claude', kind: 'builtin', command: 'claude', signIn: 'claude auth login', plan: 'Your Claude plan (Pro, Max, Team or Enterprise), through your own Claude Code sign-in.', install: 'claude.com/claude-code' },
  { id: 'codex', name: 'ChatGPT (Codex)', kind: 'builtin', command: 'codex', signIn: 'codex login', plan: 'Your ChatGPT plan, through your own Codex sign-in.', install: 'developers.openai.com/codex' },
  agent('grok', 'Grok', 'grok', ['agent', 'stdio'], 'grok login', 'Your SuperGrok or X Premium plan, through the Grok CLI.', { install: 'x.ai/cli' }),
  agent('kimi', 'Kimi Code', 'kimi', ['acp'], 'kimi login', 'Your Kimi Code plan, through the Kimi CLI.', { install: 'kimi.com/code' }),
  agent('gemini', 'Gemini', 'gemini', ['--acp'], 'gemini', 'Your Google AI plan, through the Gemini CLI.', { install: 'github.com/google-gemini/gemini-cli' }),
  agent('qwen', 'Qwen Code', 'qwen', ['--acp'], 'qwen', 'Your Qwen plan, through Qwen Code.', { install: 'github.com/QwenLM/qwen-code' }),
  agent('opencode', 'OpenCode', 'opencode', null, 'opencode auth login', 'Whatever you signed OpenCode in to.', { harness: 'opencode', install: 'opencode.ai' }),
  agent('goose', 'Goose', 'goose', ['acp'], 'goose configure', 'Whatever you set Goose up with.', { install: 'block.github.io/goose' }),
  agent('copilot', 'GitHub Copilot', 'copilot', ['--acp'], 'copilot', 'Your GitHub Copilot plan, through the Copilot CLI.', { install: 'github.com/github/copilot-cli' }),
  key('deepseek', 'DeepSeek', 'https://api.deepseek.com/v1', 'platform.deepseek.com → API keys', 'Billed by DeepSeek for what you use.', { reasoning: 'reasoning_content' }),
  key('minimax', 'MiniMax', 'https://api.minimax.io/v1', 'platform.minimax.io → API keys', 'Your MiniMax plan or usage key.'),
  key('zai', 'GLM (Z.ai)', 'https://api.z.ai/api/paas/v4', 'z.ai → API keys', 'A Z.ai usage key. The GLM Coding Plan is meant for the coding tools Z.ai lists; check its terms before using that plan here.', { reasoning: 'reasoning_content' }),
  key('moonshot', 'Kimi (Moonshot API)', 'https://api.moonshot.ai/v1', 'platform.moonshot.ai → API keys', 'Billed by Moonshot for what you use.', { reasoning: 'reasoning_content' }),
  key('xai', 'Grok (xAI API)', 'https://api.x.ai/v1', 'console.x.ai → API keys', 'Billed by xAI for what you use.'),
  key('local', 'A model on your own machine', 'http://localhost:11434/v1', null, 'Free: it runs on your hardware (Ollama, LM Studio, llama.cpp and the like).', { keyless: true, editable: true }),
];
export const sourceEntry = (id) => SOURCES.find((s) => s.id === id) ?? null;
export const keyEnv = (id) => `SWITCHYARD_MODEL_KEY_${String(id).toUpperCase()}`;

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|[a-z0-9-]+\.local)$/i;
/** An API base: https anywhere, plain http only for this machine or the founder's own network. No sign-in in the address. */
export function cleanBase(text) {
  let u; try { u = new URL(String(text ?? '').trim()); } catch { throw new Error('that is not a web address'); }
  if (u.username || u.password) throw new Error('the address must not carry a sign-in');
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && LOCAL_HOST.test(u.hostname))) throw new Error('use an https address (plain http only works for this machine or your own network)');
  u.hash = ''; u.search = '';
  return u.toString().replace(/\/+$/, '');
}
const cleanModel = (m) => { m = String(m ?? '').trim(); if (!m || m.length > 120 || /[\s"\\\u0000-\u001f]/.test(m)) throw new Error(`"${m.slice(0, 40)}" is not a model name`); return m; };

/**
 * What the founder turned on, checked: from the catalogue ({ id }) with what that kind needs, or their own
 * ({ id, name, baseUrl } for an API, { id, name, command } for an agent program).
 */
export function cleanSource(input) {
  const base = sourceEntry(input?.id);
  if (base?.kind === 'builtin') throw new Error(`${base.name} is always on; sign in with "${base.signIn}"`);
  const id = String(input?.id ?? '').trim();
  if (!PROVIDER_RE.test(id) || (RESERVED.has(id) && !base)) throw new Error('an id is 2 to 31 lowercase letters, digits or _ and not a name the engine already uses');
  const name = String(base?.name ?? input?.name ?? '').replace(/[\u0000-\u001f"\\]/g, '').trim().slice(0, 60) || id;
  const kind = base?.kind ?? (input?.command ? 'agent' : 'key');
  if (kind === 'agent') {
    const command = String(input?.path ?? base?.command ?? input?.command ?? '').trim();
    if (!command || /[\u0000-\u001f"]/.test(command)) throw new Error('the program to start is missing');
    const args = base ? base.args : (Array.isArray(input?.args) ? input.args.map(String) : []);
    if (args && args.some((a) => /[\u0000-\u001f]/.test(a))) throw new Error('an argument has a line break in it');
    return { id, name, kind, command, args, ...(base?.harness ? { harness: base.harness } : {}) };
  }
  const baseUrl = cleanBase(base && !base.editable ? base.baseUrl : (input?.baseUrl ?? base?.baseUrl));
  const models = [...new Set((Array.isArray(input?.models) ? input.models : String(input?.models ?? '').split(/[\s,]+/)).filter(Boolean).map(cleanModel))].slice(0, 24);
  if (!models.length) throw new Error('name at least one model (Find models lists what the key can use)');
  const reasoning = ['reasoning', 'reasoning_content'].includes(input?.reasoning ?? base?.reasoning) ? (input?.reasoning ?? base.reasoning) : null;
  return { id, name, kind, baseUrl, models, ...(reasoning ? { reasoning } : {}), ...(base?.keyless || input?.keyless ? { keyless: true } : {}) };
}

const q = (s) => JSON.stringify(String(s));
/** The engine config for the sources that are on (appended to the machine config). */
export function sourcesToml(list) {
  const out = [];
  for (const s of list) {
    if (s.kind === 'agent') {
      out.push(`# ${s.name}: the founder's own program and sign-in.`, `[harnesses.${s.id}]`);
      if (s.harness !== s.id) out.push('type = "acp"', `name = ${q(s.name)}`);
      out.push(`command = ${q(s.command)}`); if (s.args && s.harness !== s.id) out.push(`args = [${s.args.map(q).join(', ')}]`);
    } else {
      out.push(`# ${s.name}: the founder's own key, held in the key vault and handed to the engine at start.`, `[providers.${s.id}]`, 'type = "openai_compatible"', `name = ${q(s.name)}`, 'enabled = true',
        `base_url = ${q(s.baseUrl)}`, `api_key_env = ${q(keyEnv(s.id))}`, `models = [${s.models.map(q).join(', ')}]`);
      if (s.reasoning) out.push(`reasoning_field = ${q(s.reasoning)}`);
    }
    out.push('');
  }
  return out.join('\n');
}
/** The keys the engine is started with (a model on the founder's own machine needs none; the engine still wants a value). */
export function sourcesEnv(list, keys = {}) {
  const env = {};
  for (const s of list) if (s.kind === 'key') env[keyEnv(s.id)] = keys[s.id] || (s.keyless ? 'none' : '');
  return env;
}
/** The sources that can run now: on, and (for a key) with its key saved. */
export const usable = (list, keys = {}) => list.filter((s) => s.kind !== 'key' || s.keyless || keys[s.id]);

/** The models a key can use: GET <base>/models in the OpenAI style. */
export async function listModels({ fetch, baseUrl, key = null, timeoutMs = 8000 }) {
  const r = await fetch(`${cleanBase(baseUrl)}/models`, { headers: { accept: 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) }, signal: AbortSignal.timeout(timeoutMs) });
  if (r.status === 401 || r.status === 403) throw new Error('the key was not accepted');
  if (!r.ok) throw new Error(`the address answered ${r.status}`);
  const j = await r.json().catch(() => null);
  const rows = Array.isArray(j?.data) ? j.data : Array.isArray(j?.models) ? j.models : Array.isArray(j) ? j : null;
  if (!rows) throw new Error('the address did not answer with a list of models');
  return [...new Set(rows.map((m) => (typeof m === 'string' ? m : m?.id ?? m?.name ?? m?.model)).filter((m) => typeof m === 'string' && m && m.length <= 120))].slice(0, 200);
}

/** The catalogue as the page shows it. */
export const sourcesView = () => SOURCES.map((s) => ({ id: s.id, name: s.name, kind: s.kind, command: s.command ?? null, signIn: s.signIn ?? null, plan: s.plan, install: s.install ?? null, baseUrl: s.baseUrl ?? null, where: s.where ?? null, keyless: Boolean(s.keyless), editable: Boolean(s.editable) }));
