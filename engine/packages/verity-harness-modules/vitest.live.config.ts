import { defineConfig } from "vitest/config";

export default defineConfig({
    test: {
        setupFiles: [
            "../../scripts/windowsSandboxTestSetup.ts",
            "../../scripts/isolateVerityTestEnvironment.ts",
            "../../scripts/exitOrphanedTestWorker.ts",
        ],
        include: ["tests/**/*.live.test.ts"],
    },
});
