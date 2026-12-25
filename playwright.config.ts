import { defineConfig, devices, type Project } from "@playwright/test";

const explorer: Project = {
  name: "explorer",
  testDir: "./e2e/explorer",
  testMatch: /explore\.spec\.ts$/,
  retries: 0,
  timeout: 25 * 60_000,
  use: {
    ...devices["Pixel 7"],
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
    permissions: ["clipboard-read", "clipboard-write"],
    serviceWorkers: "block",
    trace: "on",
    video: "off",
  },
};

const layoutMatrix: Project = {
  name: "layout-matrix",
  testDir: "./e2e/layout-matrix",
  testMatch: /matrix\.spec\.ts$/,
  retries: 0,
  timeout: 15 * 60_000,
  use: {
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
    permissions: ["clipboard-read", "clipboard-write"],
    reducedMotion: "reduce",
    serviceWorkers: "block",
    trace: "off",
    video: "off",
    screenshot: "off",
  },
};

/**
 * Playwright E2E configuration for Dividimos user story validation.
 *
 * Run locally with: npx playwright test --ui
 * Run headed: npx playwright test --headed
 * Run specific flow: npx playwright test e2e/synthetic/bill-draft.spec.ts
 */
export default defineConfig({
  testDir: "./e2e",
  globalSetup: process.env.LAYOUT_MATRIX === "1" ? "./e2e/layout-matrix/global-setup.ts" : undefined,
  fullyParallel: false, // Run tests sequentially to avoid DB conflicts
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  // Worker pool for the whole run: in CI it is shared by every project, so
  // this (plus any per-project caps below) bounds total concurrency.
  workers: process.env.CI ? 3 : 1,
  reporter: "html",
  use: {
    baseURL: process.env.E2E_BASE_URL || "http://localhost:3000",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    // In CI the first retry records video next to its trace, so passing
    // attempts skip the recording cost. Locally there are no retries, so a
    // failure keeps its own video.
    video: process.env.CI ? "on-first-retry" : "retain-on-failure",
  },
  projects: [
    // Synthetic tests — self-contained, each test seeds its own data via SeedHelper.
    // JWT-based auth (no GoTrue sign-in) eliminates magic-link races, so these
    // can safely run in parallel within each CI shard.
    {
      name: "synthetic",
      // The app's service worker answers /api/** and /app/** from cache, which
      // makes page.route mocks fire or not depending on the engine. Blocking
      // it keeps every project's interception identical.
      use: { ...devices["Desktop Chrome"], serviceWorkers: "block" },
      testDir: "./e2e/synthetic",
      fullyParallel: true,
    },
    // Same synthetic suite on mobile browser engines. iPhone 13 runs WebKit and
    // Pixel 5 runs mobile Chromium, so viewport, touch, and engine differences
    // are exercised on every synthetic journey. These are Playwright device
    // profiles, not a claim of emulating specific handset hardware. WebKit
    // draws in software here, so a journey takes two to three times as long.
    {
      name: "synthetic-ios",
      timeout: 60_000,
      use: { ...devices["iPhone 13"], serviceWorkers: "block" },
      testDir: "./e2e/synthetic",
      fullyParallel: true,
    },
    {
      name: "synthetic-android",
      use: { ...devices["Pixel 5"], serviceWorkers: "block" },
      testDir: "./e2e/synthetic",
      fullyParallel: true,
    },
    // No retries: a probabilistic crypto failure must stay red, not pass on a second attempt.
    {
      name: "webkit-crypto",
      use: { ...devices["Desktop Safari"] },
      testDir: "./e2e/webkit-crypto",
      retries: 0,
    },
    ...(process.env.EXPLORER === "1" ? [explorer] : []),
    ...(process.env.LAYOUT_MATRIX === "1" ? [layoutMatrix] : []),
  ],
  // Run local dev server before tests
  webServer: process.env.CI
    ? undefined
    : {
        command: "npm run dev",
        url: "http://localhost:3000",
        reuseExistingServer: !process.env.CI,
        timeout: 120 * 1000,
      },
});
