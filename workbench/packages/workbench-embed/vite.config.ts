import babel from "@rolldown/plugin-babel";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

// The Harness renderer the Switchyard hosts: a static bundle served from `workbench://app/`
// (any origin works; every URL is relative), talking only to that same origin.
export default defineConfig({
    base: "./",
    define: {
        // The engine is built from source and reports its honest 0.0.0; the wire protocol
        // gate still applies.
        __VERITY_HARNESS_ALLOW_SOURCE_AGENT__: "true",
    },
    plugins: [tailwindcss(), react(), babel({ presets: [reactCompilerPreset()] })],
    build: {
        outDir: "dist-embed",
        emptyOutDir: true,
        sourcemap: false,
    },
});
