import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { build } from "esbuild";
import { aliases } from "./scripts/aliases";

// `npm run dev` in a plain browser has no Electron bridge: api.ts falls back to GET /fixture.json, which this
// dev-only middleware answers with core/store.mjs load() (or the file named by SWITCHYARD_FIXTURE). Read-only.
const fixture = (): Plugin => ({
  name: "switchyard-fixture",
  configureServer(server) {
    server.middlewares.use("/fixture.json", async (_req, res) => {
      res.setHeader("content-type", "application/json");
      try {
        const fs = await import("node:fs");
        if (process.env.SWITCHYARD_FIXTURE) { res.end(fs.readFileSync(process.env.SWITCHYARD_FIXTURE, "utf8")); return; }
        const store = await import(pathToFileURL(path.resolve(__dirname, "core/store.mjs")).href);
        res.end(JSON.stringify(await store.load()));
      } catch (e) { res.statusCode = 500; res.end(JSON.stringify({ error: String((e as Error).message || e) })); }
    });
  },
});


// Electron sandboxes the shell preload, so its imports must be bundled. The
// fundraising service runs in main and loads on demand for the active startup.
function desktop(): Plugin {
  return {
    name: "switchyard-desktop",
    apply: "build",
    async writeBundle() {
      const options = { bundle: true, platform: "node" as const, target: "node24", external: ["electron"] };
      await Promise.all([
        build({ ...options, format: "cjs", entryPoints: ["electron/preload.cjs"], outfile: "dist/preload.cjs" }),
        build({ ...options, format: "esm", packages: "external", entryPoints: ["electron/fundraising/embedded.ts"], outfile: "dist/fundraising.mjs" }),
      ]);
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), process.env.SWITCHYARD_LIVE !== "1" && fixture(), desktop()],
  resolve: { alias: aliases },
  base: "./",
  build: { outDir: "dist", sourcemap: false, chunkSizeWarningLimit: 2000 },
  server: { port: 5190 },
});
