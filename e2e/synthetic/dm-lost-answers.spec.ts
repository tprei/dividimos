import { test, expect } from "../fixtures";
import type { Page } from "@playwright/test";

async function loseNextAnswer(page: Page, rpc: "append_expense_version" | "append_settlement"): Promise<void> {
  await page.route(`**/rest/v1/rpc/${rpc}`, async (route) => {
    const response = await route.fetch();
    await response.body();
    await route.abort("connectionfailed");
  }, { times: 1 });
}

async function add(page: Page, item: string): Promise<void> {
  await page.getByRole("button", { name: "Adicionar", exact: true }).click();
  await page.getByRole("button", { name: item, exact: true }).click();
}

test.describe("DM forms whose answer was lost", () => {
  test("a split, a charge and an AI bill say they were saved once the ledger shows them", async ({
    page,
    seed,
    loginAs,
  }) => {
    const olivia = await seed.createUser({ name: "Olívia Perdida" });
    const icaro = await seed.createUser({ name: "Ícaro Perdido" });
    const dm = await seed.createDmGroup(olivia, icaro);
    await page.route("**/api/chat/parse", (route) => route.fulfill({ json: {
      title: "Uber", amountCents: 2790, expenseType: "single_amount", splitType: "equal", items: [], participants: [],
      payerHandle: "SELF", merchantName: null, confidence: "high",
    } }));
    await loginAs(olivia, { navigate: false });
    await page.goto(`/app/conversations/${icaro.id}`);
    await page.waitForLoadState("networkidle");
    const cards = page.getByTestId("event-expense-card");

    await loseNextAnswer(page, "append_expense_version");
    await add(page, "Dividir conta");
    const split = page.getByTestId("quick-split-sheet");
    await split.getByRole("textbox", { name: "Nome da conta" }).fill("Açaí");
    await split.getByRole("textbox", { name: "Valor total" }).fill("61,35");
    await split.getByTestId("quick-split-confirm").click();
    await expect(split).toBeHidden({ timeout: 15000 });
    await expect(cards).toHaveCount(1);

    await loseNextAnswer(page, "append_expense_version");
    await add(page, "Nova cobrança");
    const charge = page.getByTestId("quick-charge-sheet");
    await charge.getByTestId("quick-charge-amount").fill("14,90");
    await charge.getByTestId("quick-charge-confirm").click();
    await expect(charge).toBeHidden({ timeout: 15000 });
    await expect(cards).toHaveCount(2);

    await loseNextAnswer(page, "append_expense_version");
    await add(page, "Conta com IA");
    await page.getByTestId("chat-input").fill("uber 27,90 eu paguei");
    await page.keyboard.press("Enter");
    await page.getByTestId("draft-confirm-button").click();
    await expect(page.getByTestId("chat-draft-card")).toBeHidden({ timeout: 15000 });
    await expect(page.getByRole("textbox", { name: "Mensagem", exact: true })).toBeVisible();
    await expect(cards).toHaveCount(3);

    expect(await seed.expenseIds(dm.id)).toHaveLength(3);
    // 30,67 of the açaí, the whole charge and half of the ride.
    await expect(page.getByRole("button", { name: /^Cobrar R\$\s*59,52$/ })).toBeVisible();
  });

  test("half a debt closes the Pix dialog once the ledger shows it, and the other half is recorded too", async ({
    page,
    seed,
    loginAs,
  }) => {
    const icaro = await seed.createUser({ name: "Ícaro Metade" });
    const olivia = await seed.createUser({ name: "Olívia Metade", pixKey: "olivia.metade@example.com" });
    const dm = await seed.createDmGroup(icaro, olivia);
    await seed.createExpense(dm.id, olivia.id, [icaro.id, olivia.id], { title: "Pousada", totalCents: 11904 });
    await loginAs(icaro, { navigate: false });
    await page.goto(`/app/conversations/${olivia.id}`);
    await page.waitForLoadState("networkidle");

    await loseNextAnswer(page, "append_settlement");
    await page.getByRole("button", { name: /^Pagar R\$\s*59,52$/ }).click();
    const dialog = page.getByRole("dialog", { name: "Pagar Olívia Metade" });
    await dialog.getByRole("button", { name: /^Metade R\$\s*29,76$/ }).click();
    await dialog.getByRole("button", { name: "Já paguei de outro jeito" }).click();
    await expect(page.getByText(/^Pagamento de R\$\s*29,76 pra Olívia registrado$/)).toBeVisible({ timeout: 15000 });
    await expect(dialog).toBeHidden();
    await expect(page.getByText(/Não deu para falar com o servidor/)).toHaveCount(0);
    expect(await seed.settlementIds(dm.id)).toHaveLength(1);

    await page.getByRole("button", { name: /^Pagar R\$\s*29,76$/ }).click();
    await dialog.getByRole("button", { name: "Já paguei de outro jeito" }).click();
    await expect(page.getByRole("dialog", { name: "Pagamento registrado" })).toBeVisible({ timeout: 15000 });
    expect(await seed.settlementIds(dm.id)).toHaveLength(2);
    expect(await seed.getBalances(icaro.id, dm.id)).toEqual([]);
  });
});
