import { resolve } from "node:path";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { "@shared": resolve("src/shared") } },
  test: {
    globals: true,
    environment: "node",
    environmentMatchGlobs: [["src/renderer/**", "jsdom"]],
    setupFiles: ["src/test-setup.ts"],
    testTimeout: 10_000,
  },
});
