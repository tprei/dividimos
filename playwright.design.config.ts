import { defineConfig } from "@playwright/test";

const PORT = 3217;
const baseURL = process.env.DESIGN_BASE_URL ?? `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./e2e/design",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: "list",
  use: { baseURL, trace: "off", screenshot: "off", contextOptions: { reducedMotion: "reduce" } },
  webServer: process.env.DESIGN_BASE_URL
    ? undefined
    : {
        command: `npm run dev -- --port ${PORT}`,
        url: `http://localhost:${PORT}/design/frame`,
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
      },
});
