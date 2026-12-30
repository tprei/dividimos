import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium, expect, test } from "@playwright/test";
import { loginInContext } from "../fixtures";
import { createSeedHelper } from "../seed-helper";

const APP_URL = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const CDP_PORT = 9233;
const VIEWPORT = {
  width: Number(process.env.BOMBADIL_WIDTH ?? 1024),
  height: Number(process.env.BOMBADIL_HEIGHT ?? 768),
};
const TIME_LIMIT = process.env.BOMBADIL_TIME_LIMIT ?? "5m";
const REPRODUCE_TRACE = process.env.BOMBADIL_REPRODUCE;
const BOMBADIL_BIN = path.resolve("node_modules/.bin/bombadil");
const SPEC_PATH = path.resolve("e2e/bombadil/spec.ts");

function runBombadil(args: string[]): Promise<number | null> {
  const { promise, resolve, reject } = Promise.withResolvers<number | null>();
  const child = spawn(BOMBADIL_BIN, args, { stdio: "inherit" });
  child.once("error", reject);
  child.once("exit", (code) => resolve(code));
  return promise;
}

async function cdpPageUrls(): Promise<string[]> {
  const response = await fetch(`http://localhost:${CDP_PORT}/json/list`);
  const targets: { type: string; url: string }[] = await response.json();
  return targets
    .filter((target) => target.type === "page")
    .map((target) => target.url);
}

function blockPopups() {
  window.open = () => null;
}

// Bombadil pauses the page in the debugger to read it. A pause during a page change makes Chromium refuse Web Locks
// callbacks, and auth-js waits for one before every request. Without the API it takes no lock, which one tab doesn't need.
function hideWebLocks() {
  Object.defineProperty(navigator, "locks", { value: undefined });
}

// Bombadil prints an error's message but not its cause, which is where RequestError keeps why the request failed.
function printErrorCauses() {
  const logError = console.error;
  console.error = (...args: unknown[]) => {
    const causes = args.flatMap((arg) => {
      if (!(arg instanceof Error) || arg.cause === undefined) return [];
      const { cause } = arg;
      return [`caused by: ${cause instanceof Error ? cause.message : JSON.stringify(cause)}`];
    });
    logError(...args, ...causes);
  };
}

test("Bombadil explores the seeded app", async () => {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!supabaseUrl) throw new Error("NEXT_PUBLIC_SUPABASE_URL is required");

  const helper = createSeedHelper();
  const browser = await chromium.launch({
    args: [`--remote-debugging-port=${CDP_PORT}`],
  });
  try {
    const me = await helper.createUser({ name: "Bombadil Tester" });
    const ana = await helper.createUser({ name: "Ana Souza" });
    const joao = await helper.createUser({ name: "João Pereira" });
    const group = await helper.createGroup(
      me.id,
      [ana.id, joao.id],
      "Churrasco",
    );
    await helper.createExpense(group.id, me.id, [me.id, ana.id, joao.id], {
      title: "Carne",
      totalCents: 18750,
    });
    await helper.createExpense(group.id, ana.id, [me.id, ana.id], {
      title: "Cerveja",
      totalCents: 4200,
    });
    await helper.createDmGroup(me, ana, { autoAcceptCounterparty: true });

    const context = await browser.newContext({
      baseURL: APP_URL,
      viewport: VIEWPORT,
      locale: "pt-BR",
      timezoneId: "America/Sao_Paulo",
      serviceWorkers: "block",
    });
    await context.addInitScript(blockPopups);
    await context.addInitScript(hideWebLocks);
    await context.addInitScript(printErrorCauses);
    // Chromium lets a page call localhost only if the page itself came from there, or with this permission. Bombadil serves
    // every page again to instrument it, so without the permission every call to the local Supabase is refused.
    await context.grantPermissions(["local-network-access"]);
    // Bombadil accepts JS dialogs itself. Without a listener Playwright dismisses them too, and the one that comes second throws.
    context.on("dialog", () => undefined);
    const page = await context.newPage();
    await loginInContext(context, page, me, {
      connection: { baseUrl: APP_URL, supabaseUrl },
    });
    await page.goto("/app");
    await expect(page).toHaveURL(/\/app/);
    expect(await cdpPageUrls()).toHaveLength(1);

    const outputDir = path.resolve(
      "test-results/bombadil",
      new Date().toISOString().replace(/[:.]/g, "-"),
    );
    mkdirSync(outputDir, { recursive: true });
    const exitCode = await runBombadil([
      "browser",
      "test-external",
      "--remote-debugger",
      `http://localhost:${CDP_PORT}`,
      "--allow-url",
      `${APP_URL}/*`,
      "--width",
      String(VIEWPORT.width),
      "--height",
      String(VIEWPORT.height),
      ...(REPRODUCE_TRACE
        ? ["--reproduce", REPRODUCE_TRACE]
        : ["--time-limit", TIME_LIMIT]),
      "--output-path",
      path.join(outputDir, "trace.bin"),
      `${APP_URL}/app`,
      SPEC_PATH,
    ]);
    expect(exitCode, "0 = no violation, 2 = property violation").toBe(0);
  } finally {
    await browser.close();
    await helper.cleanup();
  }
});
