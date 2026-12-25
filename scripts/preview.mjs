import { spawnSync } from "node:child_process";

const { status } = spawnSync("npx", ["playwright", "test", "--config", "playwright.design.config.ts"], {
  stdio: "inherit",
  env: { ...process.env, PREVIEW: process.argv.slice(2).join(" ") },
});
process.exit(status ?? 1);
