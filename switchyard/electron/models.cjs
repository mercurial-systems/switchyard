// Models in the desktop app (core/models.mjs holds the catalogue and the rules): which of the founder's own model
// sources are on, their keys in this computer's key vault, and the engine config that follows from them. The engine
// reads its config when it starts, so a change is saved first and applied by restarting the engine (Apply).
const { ipcMain, app } = require("electron");
const { execFile } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { which } = require("./userpath.cjs");

exports.create = function create({ SMOKE, send, hx, busy }) {
  const DIR = path.join(app.getPath("userData"), "models");
  const FILE = path.join(DIR, "models.json");
  const handle = (ch, fn) => ipcMain.handle(`switchyard:models:${ch}`, (_e, arg) => fn(arg ?? {}));
  let modp = null;
  const M = () => (modp ??= import(pathToFileURL(path.join(__dirname, "..", "core", "models.mjs")).href));
  const vault = require("./vault.cjs").create({ dir: DIR, SMOKE });
  const keysFile = vault.file("keys.bin");
  const keys = () => { try { return keysFile.read() ?? {}; } catch { return {}; } };
  const read = () => { try { const j = JSON.parse(fs.readFileSync(FILE, "utf8")); return j && typeof j.sources === "object" ? j : { sources: {} }; } catch { return { sources: {} }; } };
  const write = (st) => { fs.mkdirSync(DIR, { recursive: true, mode: 0o700 }); fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(st, null, 2), { mode: 0o600 }); fs.renameSync(`${FILE}.tmp`, FILE); };
  const noWrites = () => { if (SMOKE && !process.env.SWITCHYARD_SMOKE_ACCOUNT) throw new Error("smoke runs don't change model sources"); };
  const mark = (toml, env) => crypto.createHash("sha256").update(toml).update(JSON.stringify(Object.keys(env).sort().map((k) => [k, crypto.createHash("sha256").update(env[k]).digest("hex")]))).digest("hex");
  let applied = null;   // the mark of what the running engine was started with

  /** The engine config and environment for the sources that can run now. Called by the engine host at every start. */
  async function extra() {
    const m = await M(); const list = m.usable(Object.values(read().sources), keys());
    const extraToml = m.sourcesToml(list), extraEnv = m.sourcesEnv(list, keys());
    applied = mark(extraToml, extraEnv);
    return { extraToml, extraEnv };
  }
  async function pending() { const m = await M(); const list = m.usable(Object.values(read().sources), keys()); return mark(m.sourcesToml(list), m.sourcesEnv(list, keys())) !== applied; }

  const version = (bin) => new Promise((ok) => execFile(bin, ["--version"], { timeout: 4000 }, (e, out) => ok(e ? null : String(out).trim().split("\n")[0].slice(0, 60))));
  async function state() {
    const m = await M(); const st = read(); const ks = keys();
    const hstatus = hx().status(); const cfg = await hx().engineConfig();
    const sources = await Promise.all(m.sourcesView().map(async (s) => {
      const on = s.kind === "builtin" ? true : Boolean(st.sources[s.id]); const saved = st.sources[s.id] ?? null;
      const bin = s.command ? await which(s.command) : null;
      const p = cfg?.providers?.[s.id] ?? null;
      const models = (p?.models ?? []).filter((x) => x.enabled).map((x) => x.id);
      return { ...s, on, installed: s.kind === "key" ? true : Boolean(bin), path: bin, version: bin && s.kind !== "key" ? await version(bin) : null,
        hasKey: Boolean(ks[s.id]), baseUrl: saved?.baseUrl ?? s.baseUrl, models: saved?.models ?? [], inEngine: Boolean(p) && p.enabled !== false, engineModels: models };
    }));
    // the founder's own sources (not in the catalogue)
    for (const c of Object.values(st.sources)) if (!sources.some((s) => s.id === c.id)) {
      const p = cfg?.providers?.[c.id] ?? null;
      sources.push({ id: c.id, name: c.name, kind: c.kind, custom: true, command: c.command ?? null, signIn: null, plan: "Your own.", install: null, baseUrl: c.baseUrl ?? null, where: null, keyless: Boolean(c.keyless), editable: true,
        on: true, installed: c.kind === "key" ? true : Boolean(await which(c.command)), path: c.command ?? null, version: null, hasKey: Boolean(ks[c.id]), models: c.models ?? [], inEngine: Boolean(p), engineModels: (p?.models ?? []).filter((x) => x.enabled).map((x) => x.id) });
    }
    return { sources, engine: hstatus.state, pending: await pending(), busy: busy(), vault: vault.kind(), readOnly: SMOKE && !process.env.SWITCHYARD_SMOKE_ACCOUNT };
  }
  const changed = async () => { const s = await state(); send("switchyard:models:update", s); return s; };

  handle("state", state);
  handle("scan", changed);
  /** Turn a source on (or change it): { id, models?, baseUrl?, key?, name?, command?, args? }. */
  handle("enable", async (input) => {
    noWrites(); const m = await M();
    const base = m.sourceEntry(input.id);
    let fields = { ...input };
    if ((base?.kind ?? (input.command ? "agent" : "key")) === "agent") {
      const bin = await which(base?.command ?? String(input.command ?? ""));
      if (!bin) throw new Error(`${base?.name ?? input.name ?? "that program"} is not installed on this computer${base?.install ? ` (${base.install})` : ""}`);
      fields.path = bin;
    }
    const src = m.cleanSource(fields);
    const key = String(input.key ?? "").trim();
    if (src.kind === "key" && !src.keyless && !key && !keys()[src.id]) throw new Error("paste the key");
    if (key) keysFile.write({ ...keys(), [src.id]: key });
    const st = read(); st.sources[src.id] = src; write(st);
    return changed();
  });
  handle("disable", async ({ id }) => {
    noWrites(); const st = read(); delete st.sources[id]; write(st);
    const ks = keys(); if (ks[id]) { delete ks[id]; keysFile.write(ks); }
    return changed();
  });
  /** The models a key can use at an address ({ id } for a saved source, or { baseUrl, key }). The key is never sent back. */
  handle("findModels", async ({ id = null, baseUrl = null, key = null }) => {
    const m = await M(); const base = id ? m.sourceEntry(id) : null; const saved = id ? read().sources[id] : null;
    const url = base && !base.editable ? base.baseUrl : (baseUrl ?? saved?.baseUrl ?? base?.baseUrl);
    return m.listModels({ fetch, baseUrl: url, key: String(key ?? "").trim() || keys()[id] || null });
  });
  /** Restart the engine so it reads the sources that are on. Refused while agents are working. */
  handle("apply", async () => {
    noWrites();
    if (busy()) throw new Error("agents are working right now; apply when they finish, or press Stop first");
    await hx().reboot();
    for (let i = 0; i < 80 && hx().status().state === "starting"; i++) await new Promise((z) => setTimeout(z, 500));
    // each agent program is asked for its models just after the engine starts: give them a moment, then report
    setTimeout(() => void changed().catch(() => {}), 12_000); setTimeout(() => void changed().catch(() => {}), 40_000);
    return changed();
  });
  return { extra, state };
};
