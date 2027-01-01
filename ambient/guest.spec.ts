import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { loginInContext } from "../e2e/fixtures";
import { createBotGroup } from "./actors";
import { ensureTroupe, type Troupe } from "./bots";
import { firstName, note } from "./diary";

// The step that runs this has seven minutes for all browser checks.
test.describe.configure({ retries: 0, timeout: 150_000 });
test.use({ actionTimeout: 30_000 });

const GROUP_NAME = "Convidado dos bots";
const SAVED = { timeout: 30_000 };

let troupe: Troupe;
let created: { groupId: string; complete: boolean } | null = null;

test.beforeAll(async () => {
  troupe = await ensureTroupe();
  mkdirSync("ambient-shots", { recursive: true });
});

// The sweep for closed bot groups refuses guests, so the walk removes the group it made. A hook still runs, with its
// own time, after the walk ran out of time.
test.afterEach(async () => {
  if (created === null) return;
  const { groupId, complete } = created;
  const { count, error } = await troupe.admin.from("groups").delete({ count: "exact" }).eq("id", groupId);
  if (error) throw new Error(`ambient: delete guest group ${groupId} failed: ${error.message}`);
  created = null;
  // Setting the group up can fail before or after it exists.
  if (count !== 1 && (complete || count !== 0)) throw new Error(`ambient: deleted ${count} guest groups, expected 1`);
});

/**
 * Carla splits two bills with a guest, takes their payment, gives some of it
 * back after lowering a bill, and sends the link. Elisa opens it and takes the
 * guest's place. The ledger is read after every step.
 */
test("a guest goes from a new bill to a bot's account", async ({ browser }) => {
  const [, , carla, diego, elisa] = troupe.bots;
  const actors = await Promise.all([carla, diego].map(({ id }) => troupe.actorFor(id)));
  const groupId = crypto.randomUUID();
  created = { groupId, complete: false };
  await createBotGroup({ groupId, name: GROUP_NAME, actors });
  created.complete = true;
  const host = await browser.newContext({ baseURL: troupe.env.baseUrl });
  const claimer = await browser.newContext({ baseURL: troupe.env.baseUrl });
  const balances = async () => {
    await actors[0].sync(groupId);
    return Object.fromEntries(actors[0].projection(groupId).balances.map(({ kind, participantId, netCents }) =>
      [kind === "guest" ? "guest" : firstName(troupe.bots, participantId), netCents]));
  };

  try {
    const page = await host.newPage();
    await page.addInitScript(() => {
      navigator.clipboard.writeText = async (text) => {
        window.__copiedText = text;
      };
    });
    await loginInContext(host, page, carla, { connection: troupe.env });

    const bill = await test.step("adds a guest to a new bill", async () => {
      await page.goto(`/app/bill/new?groupId=${groupId}&title=Churrasco&amount=9000`);
      await page.getByRole("button", { name: new RegExp(`^Com ${GROUP_NAME}`) }).click();
      await page.getByRole("button", { name: "Novo convidado" }).click();
      await page.getByRole("textbox", { name: "Novo convidado" }).fill("Visita");
      await page.getByRole("button", { name: "Adicionar", exact: true }).click();
      await page.getByRole("button", { name: "Continuar com 2 pessoas" }).click();
      await page.getByRole("button", { name: "Salvar conta" }).click();
      await expect(page.getByRole("heading", { name: "Conta salva" })).toBeVisible(SAVED);
      expect(await balances()).toEqual({ Carla: 6000, Diego: -3000, guest: -3000 });
      const { data, error } = await troupe.admin.from("ledger_expense_versions").select("expense_id")
        .eq("group_id", groupId).single();
      if (error) throw new Error(`ambient: find the guest's first bill failed: ${error.message}`);
      return data.expense_id;
    });

    await test.step("splits a second bill with the same guest from the chat", async () => {
      await page.goto(`/app/groups/${groupId}/chat`);
      await page.getByRole("button", { name: "Adicionar", exact: true }).click();
      await page.getByRole("button", { name: "Dividir conta", exact: true }).click();
      const sheet = page.getByTestId("quick-split-sheet");
      await sheet.getByRole("textbox", { name: "Nome da conta" }).fill("Gelo");
      await sheet.getByRole("textbox", { name: "Valor total" }).fill("15,00");
      await expect(sheet.getByRole("list", { name: "Quem consumiu" }).getByRole("button", { name: /Visita/ }))
        .toHaveAttribute("aria-pressed", "true");
      await sheet.getByTestId("quick-split-confirm").click();
      await expect(page.getByTestId("event-expense-card").filter({ hasText: "Gelo" })).toBeVisible(SAVED);
      await expect.poll(balances, SAVED).toEqual({ Carla: 7000, Diego: -3500, guest: -3500 });
    });

    await test.step("records that the guest paid everything", async () => {
      await page.goto(`/app/groups/${groupId}`);
      await page.getByRole("button", { name: /^Recebi do convidado/ }).click();
      const sheet = page.getByTestId("group-payment-sheet");
      await sheet.getByTestId("group-payment-confirm").click();
      await expect(sheet).toBeHidden(SAVED);
      await expect.poll(balances, SAVED).toEqual({ Carla: 3500, Diego: -3500 });
    });

    await test.step("lowers a paid bill and gives the difference back", async () => {
      await page.goto(`/app/bill/${bill}`);
      await page.getByRole("button", { name: "Editar conta" }).click();
      await page.getByRole("button", { name: /^Mudar Churrasco/ }).click();
      await page.getByRole("textbox", { name: "Valor total" }).fill("60,00");
      await page.getByRole("button", { name: "OK", exact: true }).click();
      await page.getByRole("button", { name: "Salvar alterações" }).click();
      const dialog = page.getByRole("alertdialog");
      await expect(dialog).toContainText(
        /Visita já pagou\s*R\$\s35,00.*Você devolve\s*R\$\s10,00.*Pagamento fica em\s*R\$\s25,00/,
      );
      await page.screenshot({ path: "ambient-shots/6-troco.png", animations: "disabled" });
      await dialog.getByRole("button", { name: "Salvar" }).click();
      await expect(page).toHaveURL(new RegExp(`/app/bill/${bill}$`), SAVED);
      expect(await balances()).toEqual({ Carla: 2500, Diego: -2500 });
    });

    const link = await test.step("copies the guest's link", async () => {
      await page.getByRole("button", { name: "Convidar Visita" }).click();
      await page.getByRole("button", { name: /Gerar link/ }).click();
      await page.getByRole("button", { name: "Copiar link" }).click();
      await page.waitForFunction(() => window.__copiedText !== undefined);
      const { pathname, hash } = new URL((await page.evaluate(() => window.__copiedText)) ?? "");
      return `${pathname}${hash}`;
    });

    await test.step("claims every bill of the guest at once", async () => {
      const claim = await claimer.newPage();
      await loginInContext(claimer, claim, elisa, { connection: troupe.env });
      await claim.goto(link);
      const accept = claim.getByRole("button", { name: "Confirmar minha parte" });
      await expect(accept).toBeVisible(SAVED);
      await claim.screenshot({ path: "ambient-shots/7-link.png", animations: "disabled" });
      await accept.click();
      await claim.waitForURL(/\/app\//, SAVED);
      await claim.goto(`/app/groups/${groupId}`);
      await expect(claim.getByRole("heading", { name: GROUP_NAME })).toBeVisible(SAVED);
      const reader = await troupe.actorFor(elisa.id);
      const state = await reader.sync(groupId);
      expect([...state.guestClaims.values()]).toEqual([elisa.id]);
      expect(reader.projection(groupId).balances).toEqual(actors[0].projection(groupId).balances);
      expect(await balances()).toEqual({ Carla: 2500, Diego: -2500 });
    });
    note("Convidado: duas contas, um pagamento, um troco e o link, até virar a conta da Elisa");
  } finally {
    await Promise.all([host.close(), claimer.close()]);
  }
});
