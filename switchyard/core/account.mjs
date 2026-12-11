// The founder's own account on this computer (electron/account.cjs keeps it; views/SignIn.tsx and views/Account.tsx
// show it). Node built-ins only. An account is a wallet: an ed25519 key made here (or brought in), whose address is the
// account id (base58, the format Solana-style chains use). Google and GitHub are extra ways to sign
// in that are linked to it; an email can be added so the founder is reachable and can get back in. Nothing here talks
// to a Switchyard server: sign-in with a wallet is a signed challenge checked on this machine, and the same signed
// challenge is what an account service will verify when there is one.
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign as edSign, verify as edVerify } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ------------------------------------------------------------------ base58 (the address alphabet)
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function b58encode(bytes) {
  const src = Uint8Array.from(bytes); let zeros = 0; while (zeros < src.length && src[zeros] === 0) zeros++;
  const digits = [];
  for (const byte of src) {
    let carry = byte;
    for (let i = 0; i < digits.length; i++) { carry += digits[i] << 8; digits[i] = carry % 58; carry = (carry / 58) | 0; }
    while (carry) { digits.push(carry % 58); carry = (carry / 58) | 0; }
  }
  return '1'.repeat(zeros) + digits.reverse().map((d) => B58[d]).join('');
}
export function b58decode(text) {
  const s = String(text ?? '').trim(); if (!s || /[^1-9A-HJ-NP-Za-km-z]/.test(s)) throw new Error('not a base58 text');
  let zeros = 0; while (zeros < s.length && s[zeros] === '1') zeros++;
  const bytes = [];
  for (const ch of s) {
    let carry = B58.indexOf(ch);
    for (let i = 0; i < bytes.length; i++) { carry += bytes[i] * 58; bytes[i] = carry & 0xff; carry >>= 8; }
    while (carry) { bytes.push(carry & 0xff); carry >>= 8; }
  }
  return Buffer.from([...new Array(zeros).fill(0), ...bytes.reverse()]);
}

// ------------------------------------------------------------------ the wallet (ed25519)
const PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex'), SPKI = Buffer.from('302a300506032b6570032100', 'hex');
const privateOf = (seed) => createPrivateKey({ key: Buffer.concat([PKCS8, Buffer.from(seed)]), format: 'der', type: 'pkcs8' });
const publicOf = (pub) => createPublicKey({ key: Buffer.concat([SPKI, Buffer.from(pub)]), format: 'der', type: 'spki' });
const rawPublic = (seed) => Buffer.from(createPublicKey(privateOf(seed)).export({ format: 'jwk' }).x, 'base64url');

/** { seed, publicKey, address }: seed is the 32 secret bytes; the address is the public key in base58. */
export function walletFromSeed(seed) {
  const s = Buffer.from(seed); if (s.length !== 32) throw new Error('a wallet seed is 32 bytes');
  const publicKey = rawPublic(s); return { seed: s, publicKey, address: b58encode(publicKey) };
}
export function newWallet() {
  const { privateKey } = generateKeyPairSync('ed25519');
  return walletFromSeed(Buffer.from(privateKey.export({ format: 'jwk' }).d, 'base64url'));
}
/** A wallet from what a person pastes: a base58 secret key (64 bytes: seed then public key, the usual export), a base58
 * 32-byte seed, or the JSON list of 64 numbers a keygen file holds. Throws a plain reason. */
export function walletFromSecret(text) {
  const t = String(text ?? '').trim(); if (!t) throw new Error('paste your wallet\'s secret key');
  let bytes;
  if (t.startsWith('[')) {
    let list; try { list = JSON.parse(t); } catch { throw new Error('that list of numbers is not complete'); }
    if (!Array.isArray(list) || list.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) throw new Error('a key file is a list of numbers from 0 to 255');
    bytes = Buffer.from(list);
  } else {
    try { bytes = b58decode(t); } catch { throw new Error('that is not a wallet secret key (it should be base58 text, or the list of numbers from a key file)'); }
  }
  if (bytes.length === 32) return walletFromSeed(bytes);
  if (bytes.length !== 64) throw new Error(`a secret key is 64 bytes; this is ${bytes.length}${bytes.length === 32 ? '' : ' (an address is not a secret key)'}`);
  const w = walletFromSeed(bytes.subarray(0, 32));
  if (!w.publicKey.equals(bytes.subarray(32))) throw new Error('that secret key does not match its own public key');
  return w;
}
/** The secret key as wallets export it: base58 of seed + public key. */
export const exportSecret = (w) => b58encode(Buffer.concat([Buffer.from(w.seed), Buffer.from(w.publicKey)]));
export const signMessage = (seed, message) => edSign(null, Buffer.from(message), privateOf(seed));
export function verifyMessage(address, message, signature) {
  try { const pub = b58decode(address); return pub.length === 32 && edVerify(null, Buffer.from(message), publicOf(pub), Buffer.from(signature)); } catch { return false; }
}
export const shortAddress = (a) => (a && a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a ?? '');

/** The text a wallet signs to sign in: says what it is for, to whom, and can be used once. */
export function challengeText({ address, nonce = randomBytes(16).toString('hex'), issuedAt = new Date().toISOString(), app = 'Switchyard' }) {
  return `${app} wants you to sign in with your wallet.\n\nAddress: ${address}\nNonce: ${nonce}\nIssued: ${issuedAt}\n\nSigning this does not move funds or approve a transaction.`;
}
/** Sign in with the wallet: a fresh challenge, signed and checked. { message, signature (base58) } is the proof. */
export function signIn(wallet) {
  const message = challengeText({ address: wallet.address }); const sig = signMessage(wallet.seed, message);
  if (!verifyMessage(wallet.address, message, sig)) throw new Error('the wallet could not prove it owns this address');
  return { address: wallet.address, message, signature: b58encode(sig) };
}

// ------------------------------------------------------------------ the account record
const EMAIL = /^[^\s@<>"']{1,64}@[^\s@<>"']{1,190}\.[a-z0-9-]{2,24}$/i;
export const cleanEmail = (e) => { const t = String(e ?? '').trim().toLowerCase(); if (!EMAIL.test(t)) throw new Error('that does not look like an email address'); return t; };
const clip = (s, n) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
export const accountPaths = (dir) => ({ dir, file: join(dir, 'account.json'), vault: join(dir, 'vault.bin') });
export function readAccount(dir) {
  try { const a = JSON.parse(readFileSync(accountPaths(dir).file, 'utf8')); return a && a.version === 1 && typeof a.id === 'string' ? a : null; } catch { return null; }
}
export function writeAccount(dir, account) {
  const p = accountPaths(dir); mkdirSync(dir, { recursive: true });
  const tmp = `${p.file}.${process.pid}.tmp`; writeFileSync(tmp, JSON.stringify(account, null, 1), { mode: 0o600 }); renameSync(tmp, p.file);
  return account;
}
export const hasAccount = (dir) => existsSync(accountPaths(dir).file);

/** A new account around a wallet. `via` says how the founder arrived: 'wallet' (made here), 'import', 'google', 'github'. */
export function newAccount({ wallet, name = '', via = 'wallet', now = new Date().toISOString() }) {
  return { version: 1, id: wallet.address, name: clip(name, 80), createdAt: now, signedIn: true, lastSignInAt: now,
    wallet: { address: wallet.address, origin: via === 'import' ? 'imported' : 'made here' }, email: null,
    methods: [{ kind: 'wallet', address: wallet.address, addedAt: now }] };
}
/** Link (or refresh) a way to sign in. One Google account and one GitHub account per Switchyard account. */
export function linkMethod(account, m, now = new Date().toISOString()) {
  if (m.kind !== 'google' && m.kind !== 'github') throw new Error('only Google and GitHub can be linked');
  const key = m.kind === 'google' ? clip(m.sub, 64) : String(m.id); if (!key) throw new Error('that sign-in did not say who it is');
  const entry = m.kind === 'google'
    ? { kind: 'google', sub: key, email: m.email ? cleanEmail(m.email) : null, name: clip(m.name, 80), addedAt: now }
    : { kind: 'github', id: key, login: clip(m.login, 60), email: m.email ? cleanEmail(m.email) : null, name: clip(m.name, 80), addedAt: now };
  const methods = [...account.methods.filter((x) => x.kind !== m.kind), entry];
  const next = { ...account, methods, name: account.name || entry.name || entry.login || '' };
  // a sign-in that vouches for an email fills the account's email when it has none
  if (!next.email && entry.email && m.emailVerified !== false) next.email = { address: entry.email, verified: true, via: m.kind };
  return next;
}
export function unlinkMethod(account, kind) {
  if (kind === 'wallet') throw new Error('the wallet is the account: it cannot be unlinked');
  const email = account.email?.via === kind ? null : account.email;
  return { ...account, methods: account.methods.filter((x) => x.kind !== kind), email };
}
/** An email the founder typed is kept as theirs but not as proven: only a linked sign-in or an account service proves one. */
export function setEmail(account, email) { return { ...account, email: email ? { address: cleanEmail(email), verified: false, via: 'typed' } : null }; }
export const matches = (account, m) => account.methods.some((x) => x.kind === m.kind && (m.kind === 'google' ? x.sub === String(m.sub) : m.kind === 'github' ? x.id === String(m.id) : x.address === m.address));
/** What the app may show: never the secret. */
export function publicView(account) {
  if (!account) return null;
  const { id, name, createdAt, signedIn, lastSignInAt, wallet, email, methods } = account;
  return { id, name, createdAt, signedIn, lastSignInAt, wallet, email, short: shortAddress(id), methods: methods.map((m) => ({ ...m })) };
}

// ------------------------------------------------------------------ Google and GitHub (their own sign-in pages, in the browser)
export function pkcePair() {
  const verifier = randomBytes(48).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url'), state: randomBytes(16).toString('base64url') };
}
export function googleAuthUrl({ clientId, redirect, challenge, state }) {
  const q = new URLSearchParams({ client_id: clientId, redirect_uri: redirect, response_type: 'code', scope: 'openid email profile', code_challenge: challenge, code_challenge_method: 'S256', state, prompt: 'select_account' });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}
/** The claims of an id token we received straight from the issuer over TLS (so its signature is not re-checked here). */
export function idTokenClaims(idToken) {
  const part = String(idToken ?? '').split('.')[1]; if (!part) throw new Error('the sign-in did not return an identity');
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
}
const form = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v != null)).toString();
export async function googleExchange({ fetch, clientId, clientSecret = null, code, verifier, redirect }) {
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form({ client_id: clientId, client_secret: clientSecret, code, code_verifier: verifier, redirect_uri: redirect, grant_type: 'authorization_code' }) });
  const j = await r.json().catch(() => ({})); if (!r.ok || !j.id_token) throw new Error(`Google did not complete the sign-in (${j.error_description || j.error || r.status})`);
  const c = idTokenClaims(j.id_token);
  if (c.aud !== clientId || !/^(https:\/\/)?accounts\.google\.com$/.test(String(c.iss))) throw new Error('that Google sign-in was not meant for Switchyard');
  return { kind: 'google', sub: String(c.sub), email: c.email ?? null, emailVerified: c.email_verified === true, name: c.name ?? '' };
}
/** GitHub's device flow: the founder types a short code on github.com; no secret is kept in the app. */
export async function githubDeviceStart({ fetch, clientId }) {
  const r = await fetch('https://github.com/login/device/code', { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body: form({ client_id: clientId, scope: 'read:user user:email' }) });
  const j = await r.json().catch(() => ({})); if (!r.ok || !j.device_code) throw new Error(`GitHub did not start the sign-in (${j.error_description || j.error || r.status})`);
  return { deviceCode: j.device_code, userCode: j.user_code, verifyUrl: j.verification_uri, interval: Math.max(5, Number(j.interval) || 5), expiresIn: Number(j.expires_in) || 900 };
}
/** One poll: { pending: true, slower? } until the founder approves, then the GitHub identity. */
export async function githubDevicePoll({ fetch, clientId, deviceCode }) {
  const r = await fetch('https://github.com/login/oauth/access_token', { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body: form({ client_id: clientId, device_code: deviceCode, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' }) });
  const j = await r.json().catch(() => ({}));
  if (j.error === 'authorization_pending') return { pending: true };
  if (j.error === 'slow_down') return { pending: true, slower: true };
  if (!j.access_token) throw new Error(j.error === 'access_denied' ? 'the sign-in was cancelled on GitHub' : j.error === 'expired_token' ? 'the code expired before it was entered' : `GitHub did not complete the sign-in (${j.error_description || j.error || r.status})`);
  const api = (path) => fetch(`https://api.github.com${path}`, { headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${j.access_token}`, 'user-agent': 'switchyard-desktop' } }).then((x) => (x.ok ? x.json() : null), () => null);
  const u = await api('/user'); if (!u?.id) throw new Error('GitHub did not say who signed in');
  const mails = (await api('/user/emails')) ?? []; const primary = Array.isArray(mails) ? mails.find((m) => m.primary && m.verified) ?? mails.find((m) => m.verified) : null;
  return { kind: 'github', id: String(u.id), login: u.login ?? '', name: u.name ?? '', email: primary?.email ?? null, emailVerified: Boolean(primary) };
}

// ------------------------------------------------------------------ Google / GitHub through a Firebase project
// Where the app is given a Firebase web config (electron/oauth.json "firebase"), the founder signs in on a small page
// this app serves on localhost: Firebase's own script opens Google's (or GitHub's) sign-in window, and the page hands
// back a Firebase identity token. The token is then checked with Firebase itself before anything is believed.
const FIREBASE_JS = '12.7.0';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export function cleanFirebase(f) {
  if (!f || typeof f !== 'object') return null;
  const s = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const apiKey = s(f.apiKey), authDomain = s(f.authDomain);
  if (!apiKey || !authDomain || !/^[a-z0-9.-]+$/i.test(authDomain)) return null;
  const providers = (Array.isArray(f.providers) ? f.providers : ['google']).filter((p) => p === 'google' || p === 'github');
  return { apiKey, authDomain, projectId: s(f.projectId), appId: s(f.appId), providers };
}
/** The sign-in page served on localhost. `nonce` guards its one script; `state` ties the answer to this attempt. */
export function firebasePage({ config, provider, state, nonce }) {
  const label = provider === 'github' ? 'GitHub' : 'Google';
  const cfg = JSON.stringify({ apiKey: config.apiKey, authDomain: config.authDomain, ...(config.projectId ? { projectId: config.projectId } : {}), ...(config.appId ? { appId: config.appId } : {}) }).replace(/</g, '\\u003c');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sign in to Switchyard</title><meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body{height:100%;margin:0}body{background:#000;color:#edece8;font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;display:grid;place-items:center}
main{width:min(420px,calc(100% - 48px));display:flex;flex-direction:column;gap:16px}h1{margin:0;font:400 34px/1.1 "Iowan Old Style",Palatino,Georgia,serif;letter-spacing:-.02em}
p{margin:0;color:#8a8984;font-size:15px}button{margin-top:8px;padding:13px 18px;border:0;border-radius:12px;background:#ece7dc;color:#121212;font:500 15.5px/1 inherit;cursor:pointer}
button:disabled{opacity:.45;cursor:default}.err{color:#f0a596}.ok{color:#a9dc9a}</style></head>
<body><main><h1>Sign in to Switchyard</h1><p id="msg">${esc(label)} opens in a small window. Switchyard never sees your ${esc(label)} password.</p><button id="go" disabled>Continue with ${esc(label)}</button></main>
<script type="module" nonce="${esc(nonce)}">
import { initializeApp } from "https://www.gstatic.com/firebasejs/${FIREBASE_JS}/firebase-app.js";
import { getAuth, signInWithPopup, GoogleAuthProvider, GithubAuthProvider, inMemoryPersistence, setPersistence } from "https://www.gstatic.com/firebasejs/${FIREBASE_JS}/firebase-auth.js";
const msg = document.getElementById("msg"), go = document.getElementById("go");
const say = (t, c) => { msg.textContent = t; msg.className = c || ""; };
const auth = getAuth(initializeApp(${cfg}));
await setPersistence(auth, inMemoryPersistence);
const provider = ${provider === 'github' ? 'new GithubAuthProvider()' : 'new GoogleAuthProvider()'};
${provider === 'github' ? 'provider.addScope("user:email");' : 'provider.setCustomParameters({ prompt: "select_account" });'}
go.disabled = false;
go.addEventListener("click", async () => {
  go.disabled = true; say("Waiting for ${esc(label)}…");
  try {
    const r = await signInWithPopup(auth, provider);
    const idToken = await r.user.getIdToken();
    const res = await fetch("/done?s=${encodeURIComponent(state)}", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ idToken }) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j.ok) throw new Error(j.error || "Switchyard did not accept the sign-in");
    go.remove(); say("You're signed in. You can close this tab and go back to Switchyard.", "ok");
  } catch (e) {
    const c = e && e.code || "";
    say(c === "auth/popup-closed-by-user" || c === "auth/cancelled-popup-request" ? "The sign-in window was closed. Try again when you're ready." : c === "auth/popup-blocked" ? "Your browser blocked the sign-in window. Allow pop-ups for this page and try again." : c === "auth/account-exists-with-different-credential" ? "That email already signs in another way. Use that way instead." : (e && e.message) || "That did not work. Try again.", "err");
    go.disabled = false;
  }
});
</script></body></html>`;
}
/** Check a Firebase identity token with Firebase and return who signed in, in the shape linkMethod takes. */
export async function firebaseIdentity({ fetch, apiKey, idToken, provider }) {
  if (typeof idToken !== 'string' || idToken.length < 100 || idToken.length > 8192) throw new Error('the sign-in did not return an identity');
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ idToken }) });
  const b = await r.json().catch(() => ({})); const u = b?.users?.[0];
  if (!r.ok || !u) throw new Error(`the sign-in could not be checked (${b?.error?.message || r.status})`);
  const pid = provider === 'github' ? 'github.com' : 'google.com';
  const info = (u.providerUserInfo ?? []).find((p) => p.providerId === pid);
  if (!info?.rawId) throw new Error(`that sign-in was not made with ${provider === 'github' ? 'GitHub' : 'Google'}`);
  const email = info.email ?? u.email ?? null;
  // Google vouches for its own addresses; for GitHub, Firebase's emailVerified says whether the address was proven
  const emailVerified = Boolean(email) && (provider === 'google' ? true : u.emailVerified === true);
  return provider === 'github'
    ? { kind: 'github', id: String(info.rawId), login: info.screenName ?? '', name: info.displayName ?? u.displayName ?? '', email, emailVerified }
    : { kind: 'google', sub: String(info.rawId), email, emailVerified, name: info.displayName ?? u.displayName ?? '' };
}
