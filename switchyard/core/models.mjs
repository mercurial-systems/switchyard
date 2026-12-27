// Community provider configuration.

export const BUILTIN = ['claude', 'codex'];
const RESERVED = new Set([...BUILTIN, 'bedrock', 'verity', 'claude_code', 'codex_cli', 'claude_two', 'claude_pool', 'smart', 'router', 'acp']);
export const PROVIDER_RE = /^[a-z][a-z0-9_]{1,30}$/;
/** A provider setting names Claude, Codex, or a model source the founder added (checked against the engine at run time). */
export const validProvider = (v) => typeof v === 'string' && PROVIDER_RE.test(v);

const agent = (id, name, command, args, signIn, plan, extra = {}) => ({ id, name, kind: 'agent', command, args, signIn, plan, ...extra });
export const SOURCES = [
  { id: 'claude', name: 'Claude', kind: 'builtin', command: 'claude', signIn: 'claude auth login', plan: 'Your Claude plan (Pro, Max, Team or Enterprise), through your own Claude Code sign-in.', install: 'claude.com/claude-code' },
  { id: 'codex', name: 'ChatGPT (Codex)', kind: 'builtin', command: 'codex', signIn: 'codex login', plan: 'Your ChatGPT plan, through your own Codex sign-in.', install: 'developers.openai.com/codex' },
  agent('devin', 'Devin', 'devin', ['acp'], 'devin', 'Your installed Devin CLI.', { install: 'docs.devin.ai/cli' }),
  agent('grok', 'Grok', 'grok', ['agent', 'stdio'], 'grok login', 'Your SuperGrok or X Premium plan, through the Grok CLI.', { install: 'x.ai/cli' }),
  agent('gemini', 'Gemini', 'gemini', ['--acp'], 'gemini', 'Your Google AI plan, through the Gemini CLI.', { install: 'github.com/google-gemini/gemini-cli' }),
];
export const sourceEntry = (id) => SOURCES.find((s) => s.id === id) ?? null;

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|[a-z0-9-]+\.local)$/i;
/** An API base: https anywhere, plain http only for this machine or the founder's own network. No sign-in in the address. */
export function cleanBase(text) {
  let u; try { u = new URL(String(text ?? '').trim()); } catch { throw new Error('that is not a web address'); }
  if (u.username || u.password) throw new Error('the address must not carry a sign-in');
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && LOCAL_HOST.test(u.hostname))) throw new Error('use an https address (plain http only works for this machine or your own network)');
  u.hash = ''; u.search = '';
  return u.toString().replace(/\/+$/, '');
}
export function cleanSource(input) {
  const base = sourceEntry(input?.id);
  if (!base || base.kind !== 'agent') throw Error('Choose an installed community agent.');
  const id = String(input?.id ?? '').trim();
  if (!PROVIDER_RE.test(id) || (RESERVED.has(id) && !base)) throw new Error('an id is 2 to 31 lowercase letters, digits or _ and not a name the engine already uses');
  const name = String(base?.name ?? input?.name ?? '').replace(/[\u0000-\u001f"\\]/g, '').trim().slice(0, 60) || id;
  const kind = base?.kind ?? (input?.command ? 'agent' : 'key');

    const command = String(input?.path ?? base?.command ?? input?.command ?? '').trim();
    if (!command || /[\u0000-\u001f"]/.test(command)) throw new Error('the program to start is missing');
    const args = base ? base.args : (Array.isArray(input?.args) ? input.args.map(String) : []);
    if (args && args.some((a) => /[\u0000-\u001f]/.test(a))) throw new Error('an argument has a line break in it');
    return { id, name, kind, command, args };
}

// Never revive keys or extra providers from an imported profile.
export const usable = list => list.filter(s=>s && sourceEntry(s.id)?.kind===s.kind && (s.kind==='agent'||(s.kind==='builtin'&&s.managed)));
/** The catalogue as the page shows it. */
export const sourcesView = () => SOURCES.map((s) => ({ id: s.id, name: s.name, kind: s.kind, command: s.command ?? null, signIn: s.signIn ?? null, plan: s.plan, install: s.install ?? null, baseUrl: s.baseUrl ?? null, where: s.where ?? null, keyless: Boolean(s.keyless), editable: Boolean(s.editable) }));
