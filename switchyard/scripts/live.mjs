// Keep the renderer and its origin alive only while the source desktop is open.
import { createServer } from "vite";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import path from "node:path";
import electron from "electron";

process.env.SWITCHYARD_LIVE = "1";
const host = "127.0.0.1";
const port = 5190;
const url = `http://${host}:${port}/`;
const nonce = randomBytes(24).toString("base64");
const server = await createServer({
  envFile: false,
  server: {
    host, port, strictPort: true, cors: false,
    fs: { allow: [process.cwd()], deny: [".env", ".env.*", "*.{crt,pem,key}", "**/.git/**", "**/oauth.json", "**/.tmp/**"] },
  },
  html: { cspNonce: nonce },
  plugins: [{
    name: "switchyard-live-csp",
    transformIndexHtml(html) {
      return html.replace("script-src 'self'", `script-src 'self' 'nonce-${nonce}'`)
        .replace("connect-src 'self'", `connect-src 'self' ws://${host}:${port}`);
    },
  }],
});
await server.listen();

const child = spawn(electron, ["."], {
  stdio: "inherit", env: { ...process.env, SWITCHYARD_DEV_URL: url },
});
child.once("close", async code => {
  await server.close();
  process.exitCode = code ?? 1;
});
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => child.kill(signal));
