// The founder's account on this computer: the wallet in the key vault, sign-in, and the linked Google / GitHub sign-ins
// (core/account.mjs holds the rules). The wallet's secret never leaves this process except when the founder asks to see
// it for a backup. The vault is the operating system's own (Electron safeStorage: the macOS Keychain, Windows DPAPI,
// the Linux secret service); a smoke run uses a throwaway key file instead and never touches the real one.
// Google and GitHub sign in on their own pages in the founder's browser: this app only receives who signed in.
const { ipcMain, shell, app } = require("electron");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

// The account core is always the app's own copy (like setup): a Switchyard folder never carries its own.
exports.create = function create({ SMOKE, send }) {
  const DIR = path.join(app.getPath("userData"), "account");
  const handle = (ch, fn) => ipcMain.handle(ch, (_e, arg) => fn(arg ?? {}));
  let modp = null;
  const A = () => (modp ??= import(pathToFileURL(path.join(__dirname, "..", "core", "account.mjs")).href));

  // ---------------------------------------------------------------- the vault
  const vault = require("./vault.cjs").create({ dir: DIR, SMOKE });
  const vaultKind = vault.kind, seal = vault.seal, open = vault.open;
  async function saveWallet(w) { const a = await A(); fs.mkdirSync(DIR, { recursive: true }); const f = a.accountPaths(DIR).vault; const tmp = `${f}.tmp`; fs.writeFileSync(tmp, seal(JSON.stringify({ v: 1, seed: Buffer.from(w.seed).toString("base64") })), { mode: 0o600 }); fs.renameSync(tmp, f); }
  async function loadWallet() {
    const a = await A(); let raw;
    try { raw = fs.readFileSync(a.accountPaths(DIR).vault); } catch { throw new Error("there is no wallet on this computer yet"); }
    return a.walletFromSeed(Buffer.from(JSON.parse(open(raw)).seed, "base64"));
  }

  // ---------------------------------------------------------------- Google / GitHub app ids (not secrets of the founder)
  function oauth() {
    let f = {};
    for (const p of [path.join(__dirname, "oauth.json"), path.join(DIR, "oauth.json")]) { try { f = { ...f, ...JSON.parse(fs.readFileSync(p, "utf8")) }; } catch { /* none */ } }
    const s = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);
    return { googleId: s(process.env.SWITCHYARD_GOOGLE_CLIENT_ID) ?? s(f.googleClientId), googleSecret: s(process.env.SWITCHYARD_GOOGLE_CLIENT_SECRET) ?? s(f.googleClientSecret), githubId: s(process.env.SWITCHYARD_GITHUB_CLIENT_ID) ?? s(f.githubClientId), firebase: f.firebase ?? null };
  }
  /** How each sign-in works in this copy: false (not set up), "browser" (one step in the browser) or "code" (GitHub's short code). */
  async function ways() {
    const a = await A(); const o = oauth(); const fb = a.cleanFirebase(o.firebase);
    return { o, fb, google: o.googleId || fb?.providers.includes("google") ? "browser" : false, github: fb?.providers.includes("github") ? "browser" : o.githubId ? "code" : false };
  }

  async function state() {
    const a = await A(); const w = await ways();
    return { account: a.publicView(a.readAccount(DIR)), configured: { google: w.google, github: w.github }, vault: vaultKind(), skip: SMOKE && !process.env.SWITCHYARD_SMOKE_ACCOUNT, setupFile: path.join(DIR, "oauth.json") };
  }
  const changed = async () => { const s = await state(); send("switchyard:account:update", s); return s; };
  const noWrites = () => { if (SMOKE && !process.env.SWITCHYARD_SMOKE_ACCOUNT) throw new Error("smoke runs don't create accounts"); };

  /** After Google or GitHub says who signed in: link it to the signed-in account, sign back in to a signed-out one it is
   * linked to, or (no account here yet) make the wallet and the account around it. */
  async function arrive(m) {
    const a = await A(); let acct = a.readAccount(DIR); const now = new Date().toISOString();
    if (!acct) { const w = a.newWallet(); await saveWallet(w); acct = a.linkMethod(a.newAccount({ wallet: w, name: m.name || m.login || "", via: m.kind }), m); }
    else if (acct.signedIn) acct = a.linkMethod(acct, m);
    else if (a.matches(acct, m)) acct = { ...a.linkMethod(acct, m), signedIn: true, lastSignInAt: now };
    else throw new Error(`that ${m.kind === "google" ? "Google" : "GitHub"} account is not linked to the account on this computer. Sign in with the wallet, then link it.`);
    a.writeAccount(DIR, acct); return changed();
  }

  let pending = null;   // one browser sign-in at a time: { cancel }
  handle("switchyard:account:state", state);
  handle("switchyard:account:createWallet", async ({ name }) => {
    noWrites(); const a = await A(); if (a.readAccount(DIR)) throw new Error("this computer already has an account");
    const w = a.newWallet(); await saveWallet(w); a.writeAccount(DIR, a.newAccount({ wallet: w, name, via: "wallet" })); return changed();
  });
  handle("switchyard:account:importWallet", async ({ secret, name }) => {
    noWrites(); const a = await A(); if (a.readAccount(DIR)) throw new Error("this computer already has an account");
    const w = a.walletFromSecret(secret); await saveWallet(w); a.writeAccount(DIR, a.newAccount({ wallet: w, name, via: "import" })); return changed();
  });
  handle("switchyard:account:signIn", async () => {
    noWrites(); const a = await A(); const acct = a.readAccount(DIR); if (!acct) throw new Error("there is no account on this computer yet");
    const proof = a.signIn(await loadWallet()); if (proof.address !== acct.id) throw new Error("the wallet in the vault is not this account's wallet");
    a.writeAccount(DIR, { ...acct, signedIn: true, lastSignInAt: new Date().toISOString() }); return changed();
  });
  handle("switchyard:account:signOut", async () => { noWrites(); const a = await A(); const acct = a.readAccount(DIR); if (acct) a.writeAccount(DIR, { ...acct, signedIn: false }); return changed(); });
  handle("switchyard:account:rename", async ({ name }) => { noWrites(); const a = await A(); const acct = a.readAccount(DIR); if (!acct?.signedIn) throw new Error("sign in first"); a.writeAccount(DIR, { ...acct, name: String(name ?? "").trim().slice(0, 80) }); return changed(); });
  handle("switchyard:account:setEmail", async ({ email }) => { noWrites(); const a = await A(); const acct = a.readAccount(DIR); if (!acct?.signedIn) throw new Error("sign in first"); a.writeAccount(DIR, a.setEmail(acct, email)); return changed(); });
  handle("switchyard:account:unlink", async ({ kind }) => { noWrites(); const a = await A(); const acct = a.readAccount(DIR); if (!acct?.signedIn) throw new Error("sign in first"); a.writeAccount(DIR, a.unlinkMethod(acct, kind)); return changed(); });
  // The secret key, for a backup the founder asked for. Only while signed in.
  handle("switchyard:account:revealSecret", async () => { const a = await A(); const acct = a.readAccount(DIR); if (!acct?.signedIn) throw new Error("sign in first"); return a.exportSecret(await loadWallet()); });
  handle("switchyard:account:cancel", async () => { pending?.cancel(); pending = null; return true; });

  /** Sign in on a page this app serves on localhost, where Firebase's own script opens the provider's window. */
  async function firebaseSignIn(fb, provider) {
    const a = await A(); pending?.cancel();
    const st = crypto.randomBytes(18).toString("base64url");
    const who = await new Promise((resolve, reject) => {
      let origin = "";
      const server = http.createServer(async (req, res) => {
        const u = new URL(req.url, "http://localhost"); const okState = u.searchParams.get("s") === st;
        if (req.method === "GET" && u.pathname === "/" && okState) {
          const nonce = crypto.randomBytes(16).toString("base64");
          res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-frame-options": "DENY",
            "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}' https://www.gstatic.com https://apis.google.com; style-src 'unsafe-inline'; connect-src 'self' https://*.googleapis.com; frame-src https://${fb.authDomain}; base-uri 'none'; form-action 'none'` });
          res.end(a.firebasePage({ config: fb, provider, state: st, nonce })); return;
        }
        if (req.method === "POST" && u.pathname === "/done" && okState && req.headers.origin === origin) {
          let body = ""; req.setEncoding("utf8");
          for await (const chunk of req) { body += chunk; if (body.length > 20_000) { res.writeHead(413).end(); return; } }
          try {
            const m = await a.firebaseIdentity({ fetch, apiKey: fb.apiKey, idToken: JSON.parse(body).idToken, provider });
            res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true })); done(); resolve(m);
          } catch (e) { res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ ok: false, error: String(e.message ?? e) })); }
          return;
        }
        res.writeHead(404, { "content-type": "text/plain" }).end("Not found");
      });
      const timer = setTimeout(() => { done(); reject(new Error("the sign-in was not finished in time")); }, 5 * 60_000);
      const done = () => { clearTimeout(timer); setTimeout(() => server.close(), 500); server.closeIdleConnections?.(); if (pending?.server === server) pending = null; };
      pending = { server, cancel: () => { done(); reject(new Error("cancelled")); } };
      server.on("error", (e) => { done(); reject(e); });
      // "localhost", not 127.0.0.1: that is the name a Firebase project trusts for sign-in
      server.listen(0, "127.0.0.1", () => { origin = `http://localhost:${server.address().port}`; void shell.openExternal(`${origin}/?s=${st}`); });
    });
    const out = await arrive(who); try { app.focus({ steal: true }); } catch { /* the window is still there */ }
    return out;
  }
  handle("switchyard:account:github", async () => {
    noWrites(); const w = await ways(); if (w.github !== "browser") throw new Error("GitHub sign-in is not set up in this copy of Switchyard yet");
    return firebaseSignIn(w.fb, "github");
  });
  handle("switchyard:account:google", async () => {
    noWrites(); const a = await A(); const w = await ways(); const o = w.o;
    if (w.fb?.providers.includes("google")) return firebaseSignIn(w.fb, "google");
    if (!o.googleId) throw new Error("Google sign-in is not set up in this copy of Switchyard yet");
    pending?.cancel();
    const { verifier, challenge, state: st } = a.pkcePair();
    const code = await new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        const u = new URL(req.url, "http://127.0.0.1"); if (u.pathname !== "/") { res.writeHead(404).end(); return; }
        const ok = u.searchParams.get("state") === st && u.searchParams.get("code");
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<!doctype html><meta charset="utf-8"><title>Switchyard</title><body style="background:#000;color:#ece7dc;font:16px -apple-system,system-ui,sans-serif;display:grid;place-items:center;height:100vh;margin:0"><p>${ok ? "You're signed in. You can close this tab and go back to Switchyard." : "That sign-in did not complete. Go back to Switchyard and try again."}</p>`);
        done(); ok ? resolve({ code: ok, redirect }) : reject(new Error(u.searchParams.get("error") === "access_denied" ? "the sign-in was cancelled" : "Google did not complete the sign-in"));
      });
      let redirect = ""; const timer = setTimeout(() => { done(); reject(new Error("the sign-in was not finished in time")); }, 5 * 60_000);
      const done = () => { clearTimeout(timer); server.close(); if (pending?.server === server) pending = null; };
      pending = { server, cancel: () => { done(); reject(new Error("cancelled")); } };
      server.listen(0, "127.0.0.1", () => { redirect = `http://127.0.0.1:${server.address().port}`; void shell.openExternal(a.googleAuthUrl({ clientId: o.googleId, redirect, challenge, state: st })); });
      server.on("error", (e) => { done(); reject(e); });
    });
    return arrive(await a.googleExchange({ fetch, clientId: o.googleId, clientSecret: o.googleSecret, code: code.code, verifier, redirect: code.redirect }));
  });

  // GitHub: start returns the short code to type on github.com (the browser opens there); wait resolves when it is approved.
  let gh = null;
  handle("switchyard:account:githubStart", async () => {
    noWrites(); const a = await A(); const o = oauth(); if (!o.githubId) throw new Error("GitHub sign-in is not set up in this copy of Switchyard yet");
    pending?.cancel();
    const d = await a.githubDeviceStart({ fetch, clientId: o.githubId }); gh = { ...d, clientId: o.githubId, until: Date.now() + d.expiresIn * 1000, cancelled: false };
    pending = { cancel: () => { if (gh) gh.cancelled = true; } };
    void shell.openExternal(d.verifyUrl);
    return { userCode: d.userCode, verifyUrl: d.verifyUrl, expiresIn: d.expiresIn };
  });
  handle("switchyard:account:githubWait", async () => {
    const a = await A(); const run = gh; if (!run) throw new Error("start the GitHub sign-in first");
    let wait = run.interval * 1000;
    for (;;) {
      await new Promise((r) => setTimeout(r, wait));
      if (run.cancelled) throw new Error("cancelled");
      if (Date.now() > run.until) throw new Error("the code expired before it was entered");
      const r = await a.githubDevicePoll({ fetch, clientId: run.clientId, deviceCode: run.deviceCode });
      if (r.pending) { if (r.slower) wait += 5000; continue; }
      gh = null; pending = null; return arrive(r);
    }
  });
  return { state };
};
