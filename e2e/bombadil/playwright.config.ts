import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: "run.spec.ts",
  outputDir: "../../test-results/playwright-bombadil",
  timeout: 15 * 60_000,
  workers: 1,
  retries: 0,
  reporter: "list",
});
