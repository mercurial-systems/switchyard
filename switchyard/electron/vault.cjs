// This computer's key vault, for small secrets (the wallet's key, connection keys and approvals, provider keys).
// The operating system keeps the key (Electron safeStorage: the macOS Keychain, Windows DPAPI, the Linux secret
// service). A smoke run uses a throwaway key file in its own scratch profile instead and never touches the real one.
const { safeStorage } = require("electron");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

exports.create = function create({ dir, SMOKE }) {
  const testKey = () => { const f = path.join(dir, "vault.test-key"); if (!fs.existsSync(f)) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(f, crypto.randomBytes(32), { mode: 0o600 }); } return fs.readFileSync(f); };
  const kind = () => (SMOKE ? "test" : safeStorage.isEncryptionAvailable() ? "system" : "none");
  function seal(text) {
    if (kind() === "system") return Buffer.concat([Buffer.from("S1"), safeStorage.encryptString(text)]);
    if (kind() === "none") throw new Error("this computer has no key vault available, so a secret cannot be kept safely here");
    const iv = crypto.randomBytes(12); const c = crypto.createCipheriv("aes-256-gcm", testKey(), iv); const body = Buffer.concat([c.update(text, "utf8"), c.final()]);
    return Buffer.concat([Buffer.from("T1"), iv, c.getAuthTag(), body]);
  }
  function open(buf) {
    const tag = buf.subarray(0, 2).toString();
    if (tag === "S1") { if (kind() !== "system") throw new Error("the key vault of this computer is not available"); return safeStorage.decryptString(buf.subarray(2)); }
    if (tag !== "T1" || !SMOKE) throw new Error("the vault file is not readable here");
    const d = crypto.createDecipheriv("aes-256-gcm", testKey(), buf.subarray(2, 14)); d.setAuthTag(buf.subarray(14, 30));
    return Buffer.concat([d.update(buf.subarray(30)), d.final()]).toString("utf8");
  }
  /** A sealed JSON file: read() gives the object ({} when there is none), write(obj) replaces it. */
  const file = (name) => {
    const f = path.join(dir, name);
    return {
      path: f,
      read: () => { let raw; try { raw = fs.readFileSync(f); } catch (error) { if(error.code==="ENOENT")return {}; throw error; } return JSON.parse(open(raw)); },
      write: (obj) => { fs.mkdirSync(dir, { recursive: true }); const tmp = `${f}.tmp`; fs.writeFileSync(tmp, seal(JSON.stringify(obj)), { mode: 0o600 }); fs.renameSync(tmp, f); },
    };
  };
  return { kind, seal, open, file };
};
