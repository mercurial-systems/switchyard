import { defineConfig } from "vitest/config";
import { aliases } from "./scripts/aliases";

export default defineConfig({
  resolve: { alias: aliases },
  test: {
    include: ["test/**/*.test.ts", "electron/**/*.test.ts", "src/**/*.test.{ts,tsx}"],
    environment: "node",
    testTimeout: 30_000,
  },
});
