// The founder's own PATH. An app started from the Dock gets a bare one, so programs they installed (npx, uvx, another
// vendor's agent CLI) are looked up on the PATH of their login shell, asked once.
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

let pathp = null;
const userPath = () => (pathp ??= new Promise((ok) => {
  const h = os.homedir();
  const base = [process.env.PATH, "/opt/homebrew/bin", "/usr/local/bin", path.join(h, ".local", "bin"), path.join(h, ".bun", "bin"), path.join(h, ".cargo", "bin"), path.join(h, ".opencode", "bin")].filter(Boolean).join(path.delimiter);
  if (process.platform === "win32") return ok(base);
  execFile(process.env.SHELL || "/bin/zsh", ["-ilc", 'printf "__P__%s__P__" "$PATH"'], { timeout: 6000, env: { ...process.env, TERM: "dumb" } }, (_e, out) => { const m = /__P__(.*)__P__/s.exec(String(out ?? "")); ok(m ? `${m[1]}${path.delimiter}${base}` : base); });
}));
/** The full path of a program on the founder's PATH, or null. */
async function which(cmd) {
  if (path.isAbsolute(cmd)) { try { fs.accessSync(cmd, fs.constants.X_OK); return cmd; } catch { return null; } }
  // A stale global npm CLI can overwrite the desktop account's model cache
  // with a smaller catalogue. Keep discovery, sign-in and sends on one CLI.
  // Absolute paths (including verified managed installs) retain precedence.
  if (cmd === "codex" && process.platform === "darwin" && !process.env.SWITCHYARD_SMOKE) {
    for (const app of ["ChatGPT", "Codex"]) {
      const resources = "/Applications/" + app + ".app/Contents/Resources";
      for (const bin of ["codex-cli/CodexCLI.app/Contents/MacOS/codex", "codex"]) {
        const candidate = path.join(resources, bin);
        try {
          fs.accessSync(candidate, fs.constants.X_OK);
          if (fs.statSync(candidate).isFile()) return candidate;
        } catch { /* Try the next desktop layout, then PATH. */ }
      }
    }
  }
  // Windows names programs with an extension (claude.exe, npx.cmd); elsewhere the bare name is the file.
  const names = process.platform === "win32" && !path.extname(cmd) ? [`${cmd}.exe`, `${cmd}.cmd`, cmd] : [cmd];
  for (const d of (await userPath()).split(path.delimiter)) for (const n of names) { const p = path.join(d, n); try { fs.accessSync(p, fs.constants.X_OK); if (fs.statSync(p).isFile()) return p; } catch { /* not here */ } }
  return null;
}
module.exports = { userPath, which };
