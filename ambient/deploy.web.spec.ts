import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import * as z from "zod/mini";
import { loginInContext } from "../e2e/fixtures";
import { botExpense, createBotGroup } from "./actors";
import { ensureTroupe, type Troupe } from "./bots";
import { note } from "./diary";

// Opt-in, because it needs a deploy: start a run with "experimental", and merge something into main once the browser
// checks have begun. Without a deploy it skips itself.
test.skip(process.env.AMBIENT_EXPERIMENTAL !== "1", "set AMBIENT_EXPERIMENTAL=1 to run");
test.describe.configure({ retries: 0, timeout: 300_000 });
test.use({ actionTimeout: 30_000 });

const DEPLOY_WITHIN_MS = 170_000;
/** An app that stays in front asks for the live version when a group changes, at most once a minute. */
const ASKS_AGAIN_AFTER_MS = 62_000;
const SHOWN = { timeout: 30_000 };

const LiveVersion = z.object({ version: z.string() });

let troupe: Troupe;
let created: { groupId: string; complete: boolean } | null = null;

test.beforeAll(async () => {
  troupe = await ensureTroupe();
  mkdirSync("ambient-shots", { recursive: true });
});

test.afterEach(async () => {
  if (created === null) return;
  const { groupId, complete } = created;
  const { count, error } = await troupe.admin.from("groups").delete({ count: "exact" }).eq("id", groupId);
  if (error) throw new Error(`ambient: delete deploy group ${groupId} failed: ${error.message}`);
  created = null;
  if (count !== 1 && (complete || count !== 0)) throw new Error(`ambient: deleted ${count} deploy groups, expected 1`);
});

const loadedAt = (page: Page) => page.evaluate(() => performance.timeOrigin);
/** Next takes the deployment off the page as soon as it starts, so this notes it while the page is still loading. */
function noteVersion(): void {
  const look = new MutationObserver(() => {
    const version = document.documentElement?.dataset.dplId;
    if (!version) return;
    look.disconnect();
    performance.mark("version", { detail: version });
  });
  look.observe(document, { childList: true, subtree: true });
}
const runningVersion = (page: Page) =>
  page.evaluate(() => performance.getEntriesByName("version").map((entry) => "detail" in entry && entry.detail)[0]);

/** What a phone tells the app when the person goes away and comes back. */
async function comeBack(page: Page): Promise<void> {
  await page.evaluate(() => {
    for (const state of ["hidden", "visible"]) {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
      document.dispatchEvent(new Event("visibilitychange"));
    }
  });
}

test("[experimental] an open list loads a new deploy by itself, and an open bill and payment stay", async ({
  browser, request,
}) => {
  const liveVersion = async () => LiveVersion.parse(await (await request.get("/api/version")).json()).version;
  const before = await liveVersion();

  const [ana, bruno] = troupe.bots;
  const writer = await troupe.actorFor(ana.id);
  const groupId = crypto.randomUUID();
  const groupName = `Deploy dos bots ${groupId.slice(0, 4)}`;
  created = { groupId, complete: false };
  // Trips continue the newest group Ana made, so Bruno makes this one.
  await createBotGroup({ groupId, name: groupName, actors: [await troupe.actorFor(bruno.id), writer] });
  created.complete = true;
  const spend = (title: string) =>
    writer.createExpense(botExpense({ groupId, participants: [ana.id, bruno.id], title, totalCents: 4000 }));
  const { expenseId } = await spend("Pizza");

  const ctx = await browser.newContext({ baseURL: troupe.env.baseUrl });
  try {
    await ctx.addInitScript(noteVersion);
    const list = await ctx.newPage();
    await loginInContext(ctx, list, ana, { connection: troupe.env });
    const bill = await ctx.newPage();
    const payment = await ctx.newPage();

    await list.goto("/app/groups");
    const row = list.getByRole("link", { name: new RegExp(groupName) });
    await expect(row).toBeVisible(SHOWN);

    await bill.goto(`/app/bill/${expenseId}`);
    await bill.getByRole("button", { name: "Editar conta" }).click();
    await bill.getByRole("button", { name: /^Mudar Pizza/ }).click();
    const total = bill.getByRole("textbox", { name: "Valor total" });
    await total.fill("56,78");

    await payment.goto(`/app/groups/${groupId}/chat`);
    await payment.getByRole("button", { name: "Adicionar", exact: true }).click();
    await payment.getByRole("button", { name: "Registrar pagamento" }).click();
    await payment.getByRole("button", { name: /^Outro valor/ }).click();
    await payment.getByRole("button", { name: /^Digitar outro valor/ }).click();
    const amount = payment.getByTestId("group-payment-sheet").getByRole("textbox");
    await amount.fill("12,34");

    const openedAt = Date.now();
    const pages = [list, bill, payment];
    const [listLoaded, ...othersLoaded] = await Promise.all(pages.map(loadedAt));
    expect(await Promise.all(pages.map(runningVersion))).toEqual([before, before, before]);

    let live = before;
    while (live === before && Date.now() - openedAt < DEPLOY_WITHIN_MS) {
      await list.waitForTimeout(3000);
      live = await liveVersion();
    }
    test.skip(live === before, "nothing was deployed while this waited");

    await list.waitForTimeout(Math.max(0, openedAt + ASKS_AGAIN_AFTER_MS - Date.now()));
    expect(await loadedAt(list)).toBe(listLoaded);
    await spend("Gasolina");
    await expect(async () => expect(await loadedAt(list)).not.toBe(listLoaded)).toPass(SHOWN);
    await expect(row).toBeVisible(SHOWN);
    // The service worker may answer that reload with the page it saved, and then the next return brings the new one.
    if ((await runningVersion(list)) !== live) await comeBack(list);
    await expect(async () => expect(await runningVersion(list)).toBe(live)).toPass(SHOWN);
    await expect(row).toBeVisible(SHOWN);

    for (const page of [bill, payment]) {
      await Promise.all([page.waitForResponse(/\/api\/version$/), comeBack(page)]);
    }
    await list.waitForTimeout(3000);
    expect(await Promise.all([bill, payment].map(loadedAt))).toEqual(othersLoaded);
    await expect(total).toHaveValue("56,78");
    await expect(amount).toHaveValue("12,34");
    await bill.screenshot({ path: "ambient-shots/8-conta-aberta.png", animations: "disabled" });
    await payment.screenshot({ path: "ambient-shots/9-pagamento-aberto.png", animations: "disabled" });
    note("Versão nova: a lista aberta trocou sozinha, a conta e o pagamento abertos ficaram como estavam");
  } finally {
    await ctx.close();
  }
});
