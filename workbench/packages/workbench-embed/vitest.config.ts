import { defineConfig } from "vitest/config";

// The adapter tests are plain logic and run in Node.
export default defineConfig({ test: { environment: "node" } });
