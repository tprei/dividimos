import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type Page } from "@playwright/test";

const attempt = () => {
  const info = test.info();
  const name = info.titlePath.slice(1).join(" ").normalize("NFD").replace(/[^A-Za-z0-9]+/g, "-").toLowerCase();
  const folder = join(process.env.OUT ?? "test-results", "steps", name, String(info.repeatEachIndex));
  mkdirSync(folder, { recursive: true });
  return folder;
};

export async function look(page: Page, name: string): Promise<void> {
  const folder = attempt();
  await page.screenshot({ path: join(folder, `${name}.png`) });
  writeFileSync(join(folder, `${name}.txt`), `${page.url()}\n\n${await page.locator("body").ariaSnapshot()}\n`);
}

export async function proof(page: Page, promise: string, check: () => Promise<void>): Promise<void> {
  const error = await check().then(
    () => null,
    (reason: unknown) => (reason instanceof Error ? reason : new Error(String(reason))),
  );
  await look(page, "proof");
  const verdict = { promise, held: error === null, message: error?.message ?? null };
  writeFileSync(join(attempt(), "proof.json"), JSON.stringify(verdict));
  if (error) throw error;
}
