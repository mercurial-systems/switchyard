import { configDefaults, defineConfig } from "vitest/config";

// ponytail: the upstream cross-browser pixel suite (Playwright, three engines) is dropped; the
// renderer is built by workbench-embed, so this config only runs the plain unit tests in jsdom.
export default defineConfig({
    test: {
        environment: "jsdom",
        exclude: [...configDefaults.exclude, "eslint/**"],
    },
});
