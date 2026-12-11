// The founder's account (core/account.mjs): wallet keys and addresses, the signed sign-in, linked sign-ins, and the
// Google / GitHub exchanges against stand-in servers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as A from '../core/account.mjs';

test('base58 round trips, leading zeros kept', () => {
  for (const hex of ['00', '0000ff', 'deadbeef', '00'.repeat(32), 'ff'.repeat(32)]) assert.equal(A.b58decode(A.b58encode(Buffer.from(hex, 'hex'))).toString('hex'), hex);
  assert.equal(A.b58encode(Buffer.alloc(32)), '1'.repeat(32));   // the all-zero key is the well-known 32 ones
  assert.throws(() => A.b58decode('0OIl'));
});

test('a wallet: a 32-byte seed gives a stable address, and its exported secret brings it back', () => {
  const w = A.newWallet(); assert.equal(w.seed.length, 32); assert.equal(w.publicKey.length, 32);
  assert.match(w.address, /^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
  const again = A.walletFromSecret(A.exportSecret(w)); assert.equal(again.address, w.address);
  assert.equal(A.walletFromSecret(A.b58encode(w.seed)).address, w.address);
  assert.equal(A.walletFromSecret(JSON.stringify([...w.seed, ...w.publicKey])).address, w.address);
  // RFC 8032 test vector 1: this seed has this public key
  const v = A.walletFromSeed(Buffer.from('9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60', 'hex'));
  assert.equal(v.publicKey.toString('hex'), 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a');
});

test('what is not a secret key is refused with a plain reason', () => {
  const w = A.newWallet();
  assert.throws(() => A.walletFromSecret(''), /paste/);
  assert.throws(() => A.walletFromSecret('hello world'), /not a wallet secret key/);
  assert.throws(() => A.walletFromSecret(A.b58encode(Buffer.alloc(20, 7))), /64 bytes/);
  const wrong = Buffer.concat([w.seed, A.newWallet().publicKey]);
  assert.throws(() => A.walletFromSecret(A.b58encode(wrong)), /does not match/);
});

test('sign in with a wallet is a signed challenge only that wallet can make', () => {
  const w = A.newWallet(), other = A.newWallet(); const p = A.signIn(w);
  assert.match(p.message, /does not move funds/); assert.ok(p.message.includes(w.address));
  assert.ok(A.verifyMessage(w.address, p.message, A.b58decode(p.signature)));
  assert.ok(!A.verifyMessage(other.address, p.message, A.b58decode(p.signature)));
  assert.ok(!A.verifyMessage(w.address, p.message + ' ', A.b58decode(p.signature)));
  assert.notEqual(A.signIn(w).message, p.message);   // a fresh nonce each time
});

test('the account record: made around a wallet, saved, linked, and shown without secrets', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sy-acct-'));
  try {
    const w = A.newWallet(); let a = A.newAccount({ wallet: w, name: 'Maya Chen' });
    assert.equal(a.id, w.address); assert.equal(a.methods.length, 1);
    a = A.linkMethod(a, { kind: 'google', sub: '1234', email: 'Maya@Example.com', emailVerified: true, name: 'Maya C' });
    assert.deepEqual(a.email, { address: 'maya@example.com', verified: true, via: 'google' });
    a = A.linkMethod(a, { kind: 'github', id: 99, login: 'maya', email: 'other@example.com' });
    assert.equal(a.email.address, 'maya@example.com');            // the first proven email stays
    assert.ok(A.matches(a, { kind: 'github', id: '99' })); assert.ok(!A.matches(a, { kind: 'google', sub: '5' }));
    A.writeAccount(dir, a); assert.deepEqual(A.readAccount(dir), a); assert.ok(A.hasAccount(dir));
    assert.ok(!JSON.stringify(A.publicView(a)).includes(A.exportSecret(w)));
    a = A.unlinkMethod(a, 'google'); assert.equal(a.email, null); assert.equal(a.methods.length, 2);
    assert.throws(() => A.unlinkMethod(a, 'wallet'), /cannot be unlinked/);
    a = A.setEmail(a, ' Me@Co.io '); assert.deepEqual(a.email, { address: 'me@co.io', verified: false, via: 'typed' });
    assert.throws(() => A.setEmail(a, 'nope'), /email/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Google: the code is exchanged with the PKCE verifier, and a token for another app is refused', async () => {
  const { verifier, challenge, state } = A.pkcePair(); assert.ok(verifier.length > 40 && challenge.length > 40 && state);
  const url = new URL(A.googleAuthUrl({ clientId: 'cid', redirect: 'http://127.0.0.1:5000', challenge, state }));
  assert.equal(url.searchParams.get('code_challenge'), challenge); assert.equal(url.searchParams.get('scope'), 'openid email profile');
  const token = (claims) => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`;
  let seen;
  const fetchOk = async (_u, o) => { seen = new URLSearchParams(o.body); return { ok: true, json: async () => ({ id_token: token({ iss: 'https://accounts.google.com', aud: 'cid', sub: '42', email: 'm@x.io', email_verified: true, name: 'M' }) }) }; };
  const who = await A.googleExchange({ fetch: fetchOk, clientId: 'cid', code: 'c', verifier, redirect: 'http://127.0.0.1:5000' });
  assert.deepEqual(who, { kind: 'google', sub: '42', email: 'm@x.io', emailVerified: true, name: 'M' }); assert.equal(seen.get('code_verifier'), verifier);
  const fetchBad = async () => ({ ok: true, json: async () => ({ id_token: token({ iss: 'https://accounts.google.com', aud: 'someone-else', sub: '42' }) }) });
  await assert.rejects(A.googleExchange({ fetch: fetchBad, clientId: 'cid', code: 'c', verifier, redirect: 'r' }), /not meant for Switchyard/);
});

test('GitHub: the device flow waits, then returns who signed in with their proven email', async () => {
  const calls = [];
  const fake = async (u, o = {}) => {
    calls.push(u);
    if (u.endsWith('/device/code')) return { ok: true, json: async () => ({ device_code: 'd', user_code: 'ABCD-1234', verification_uri: 'https://github.com/login/device', interval: 5, expires_in: 900 }) };
    if (u.endsWith('/access_token')) return { ok: true, json: async () => (calls.filter((c) => c.endsWith('/access_token')).length < 2 ? { error: 'authorization_pending' } : { access_token: 't' }) };
    if (u.endsWith('/user')) { assert.equal(o.headers.authorization, 'Bearer t'); return { ok: true, json: async () => ({ id: 7, login: 'maya', name: 'Maya' }) }; }
    if (u.endsWith('/user/emails')) return { ok: true, json: async () => ([{ email: 'x@y.io', primary: false, verified: true }, { email: 'm@y.io', primary: true, verified: true }]) };
    throw new Error(u);
  };
  const d = await A.githubDeviceStart({ fetch: fake, clientId: 'cid' }); assert.equal(d.userCode, 'ABCD-1234');
  assert.deepEqual(await A.githubDevicePoll({ fetch: fake, clientId: 'cid', deviceCode: d.deviceCode }), { pending: true });
  assert.deepEqual(await A.githubDevicePoll({ fetch: fake, clientId: 'cid', deviceCode: d.deviceCode }), { kind: 'github', id: '7', login: 'maya', name: 'Maya', email: 'm@y.io', emailVerified: true });
});

test('Firebase sign-in: the page carries the config and the state, and the token is checked with Firebase', async () => {
  assert.equal(A.cleanFirebase({ apiKey: 'k' }), null);
  const fb = A.cleanFirebase({ apiKey: 'KEY', authDomain: 'p.firebaseapp.com', projectId: 'p', providers: ['google', 'github', 'x'] });
  assert.deepEqual(fb.providers, ['google', 'github']);
  const page = A.firebasePage({ config: fb, provider: 'google', state: 'st<1', nonce: 'N0' });
  assert.ok(page.includes('nonce="N0"') && page.includes('"authDomain":"p.firebaseapp.com"') && page.includes('/done?s=st%3C1') && page.includes('GoogleAuthProvider()'));
  assert.ok(A.firebasePage({ config: fb, provider: 'github', state: 's', nonce: 'n' }).includes('Continue with GitHub'));
  const tok = 'x'.repeat(300); let asked;
  const user = { emailVerified: true, email: 'm@x.io', displayName: 'Maya', providerUserInfo: [{ providerId: 'google.com', rawId: '777', email: 'm@x.io', displayName: 'Maya C' }, { providerId: 'github.com', rawId: '42', screenName: 'maya', email: 'g@x.io' }] };
  const ok = async (u, o) => { asked = { u, body: JSON.parse(o.body) }; return { ok: true, json: async () => ({ users: [user] }) }; };
  assert.deepEqual(await A.firebaseIdentity({ fetch: ok, apiKey: 'KEY', idToken: tok, provider: 'google' }), { kind: 'google', sub: '777', email: 'm@x.io', emailVerified: true, name: 'Maya C' });
  assert.ok(asked.u.endsWith('accounts:lookup?key=KEY')); assert.equal(asked.body.idToken, tok);
  assert.deepEqual(await A.firebaseIdentity({ fetch: ok, apiKey: 'KEY', idToken: tok, provider: 'github' }), { kind: 'github', id: '42', login: 'maya', name: 'Maya', email: 'g@x.io', emailVerified: true });
  const pw = async () => ({ ok: true, json: async () => ({ users: [{ email: 'a@b.c', providerUserInfo: [{ providerId: 'password', rawId: 'a@b.c' }] }] }) });
  await assert.rejects(A.firebaseIdentity({ fetch: pw, apiKey: 'KEY', idToken: tok, provider: 'google' }), /not made with Google/);
  const bad = async () => ({ ok: false, status: 400, json: async () => ({ error: { message: 'INVALID_ID_TOKEN' } }) });
  await assert.rejects(A.firebaseIdentity({ fetch: bad, apiKey: 'KEY', idToken: tok, provider: 'google' }), /INVALID_ID_TOKEN/);
  await assert.rejects(A.firebaseIdentity({ fetch: ok, apiKey: 'KEY', idToken: 'short', provider: 'google' }), /identity/);
});
