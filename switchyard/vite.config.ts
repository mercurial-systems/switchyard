import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { defineConfig, type Plugin } from "vite";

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


export default defineConfig({
  plugins: [react(), tailwindcss(), fixture()],
  // "@/" is beUI's import root (src/beui), kept so the vendored components need no edits.
  resolve: { alias: { "@/": `${path.resolve(__dirname, "src/beui")}/` } },
  base: "./",
  build: { outDir: "dist", sourcemap: false, chunkSizeWarningLimit: 2000 },
  server: { port: 5190 },
});
