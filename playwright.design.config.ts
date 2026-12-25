import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { defineConfig } from "@playwright/test";
import * as z from "zod/mini";

const DEV_SERVER_LOCK = ".next/dev/lock";
const DevServerLock = z.object({ pid: z.number(), appUrl: z.string() });

function isRunning(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

function runningDevServer(): string | undefined {
  if (!existsSync(DEV_SERVER_LOCK)) return undefined;
  const { pid, appUrl } = DevServerLock.parse(JSON.parse(readFileSync(DEV_SERVER_LOCK, "utf8")));
  return isRunning(pid) ? appUrl : undefined;
}

const running = runningDevServer();
const ownPort = 4000 + (createHash("sha256").update(process.cwd()).digest().readUInt16BE() % 1000);
const baseURL = process.env.DESIGN_BASE_URL ?? running ?? `http://localhost:${ownPort}`;

export default defineConfig({
  testDir: "./e2e/design",
  testMatch: process.env.PREVIEW === undefined ? /(examples|isolation|screens)\.spec\.ts$/ : /preview\.spec\.ts$/,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: "list",
  use: { baseURL, trace: "off", screenshot: "off", contextOptions: { reducedMotion: "reduce" } },
  webServer: process.env.DESIGN_BASE_URL
    ? undefined
    : {
        command: `npm run dev -- --port ${new URL(baseURL).port}`,
        url: `${baseURL}/design/frame`,
        reuseExistingServer: running !== undefined,
        timeout: 120_000,
        env: { NEXT_PUBLIC_SUPABASE_URL: "http://localhost:54321", NEXT_PUBLIC_SUPABASE_ANON_KEY: "design-anon-key" },
      },
});
