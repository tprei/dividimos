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

// Bombadil pauses the page in the debugger to read it, and Chromium can then refuse a Web Locks callback. auth-js waits
// for that lock to read the session, so the refusal reaches the app as a failed request. Without the API it takes no lock.
function hideWebLocks() {
  Object.defineProperty(navigator, "locks", { value: undefined });
}

// TEMPORARY: prints why requests fail. Remove before review.
function explainFailures() {
  const doc = Math.random().toString(36).slice(2, 6);
  let left = 0;
  const say = (...parts: unknown[]) => console.debug("[diag]", doc, Math.round(performance.now()), `left=${left}`, ...parts.map(String));
  say("open", location.pathname);
  window.addEventListener("pagehide", (event) => { left += 1; say("pagehide", `persisted=${event.persisted}`); });
  window.addEventListener("pageshow", (event) => say("pageshow", `persisted=${event.persisted}`));
  const realFetch = window.fetch;
  window.fetch = function (this: unknown, ...args: Parameters<typeof fetch>) {
    const target = args[0];
    const url = new URL(target instanceof Request ? target.url : String(target), location.href);
    const signal = args[1]?.signal ?? (target instanceof Request ? target.signal : undefined);
    const started = performance.now();
    const leftAtStart = left;
    const answer = realFetch.apply(window, args);
    answer.then(
      (response) => { if (response.status >= 400) say("status", response.status, url.pathname, `after=${Math.round(performance.now() - started)}`); },
      (error: Error) => say("fetch-rejected", url.pathname, `after=${Math.round(performance.now() - started)}`, `aborted=${signal?.aborted}`, `leftAtStart=${leftAtStart}`, error?.name, error?.message),
    );
    return answer;
  };
  const realError = console.error;
  console.error = (...args: unknown[]) => {
    realError.apply(console, args);
    const last = args.at(-1);
    const cause = last instanceof Error ? (last.cause as { message?: string; details?: string } | undefined) : undefined;
    say("console.error", String(args[0]).slice(0, 60), "| cause:", cause?.message, "| details:", String(cause?.details).replaceAll("\n", " ").slice(0, 400));
  };
  const realAbort = AbortController.prototype.abort;
  AbortController.prototype.abort = function (reason?: unknown) {
    say("abort", String(new Error().stack).split("\n").slice(2, 5).join(" ").replaceAll(/https?:\/\/[^/]+\/_next\/static\/chunks\//g, "").slice(0, 160));
    realAbort.call(this, reason);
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
    await context.addInitScript(explainFailures);
    context.on("console", (message) => { if (message.text().startsWith("[diag]")) console.log(message.text()); });
    context.on("requestfailed", (request) => {
      if (request.url().includes(":54321/")) console.log("[net]", request.method(), new URL(request.url()).pathname, request.failure()?.errorText);
    });
    context.on("page", (opened) => opened.on("framenavigated", (frame) => { if (frame === opened.mainFrame()) console.log("[nav]", new URL(frame.url()).pathname); }));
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
