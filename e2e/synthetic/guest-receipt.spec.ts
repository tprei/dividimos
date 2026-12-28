import { test, expect } from "../fixtures";
import type { Page } from "@playwright/test";

async function dropFirstSettlementAnswer(page: Page): Promise<void> {
  let dropped = false;
  await page.route("**/rest/v1/rpc/append_settlement", async (route) => {
    if (dropped) return route.continue();
    dropped = true;
    const response = await route.fetch();
    await response.body();
    return route.abort("connectionfailed");
  });
}

async function holdFirstSettlementAnswer(page: Page): Promise<() => void> {
  const released = Promise.withResolvers<void>();
  await page.route("**/rest/v1/rpc/append_settlement", async (route) => {
    const response = await route.fetch();
    await released.promise;
    await route.fulfill({ response });
  }, { times: 1 });
  return released.resolve;
}

async function receive(page: Page, amount: string): Promise<void> {
  await page.getByRole("button", { name: /^Recebi do convidado/ }).click();
  const sheet = page.getByTestId("group-payment-sheet");
  await sheet.getByRole("button", { name: /^Outro valor/ }).click();
  await sheet.getByRole("button", { name: /^Digitar outro valor/ }).click();
  await sheet.getByRole("textbox", { name: "Valor recebido" }).fill(amount);
  await sheet.getByRole("button", { name: "OK", exact: true }).click();
  await sheet.getByTestId("group-payment-confirm").click();
}

test.describe("Guest receipt", () => {
  test("closes the sheet once the ledger shows a receipt whose answer was lost, and records the next one", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Recebe" });
    const group = await seed.createGroup(alice.id, [], "Grupo Recebimento");
    await seed.createExpense(group.id, alice.id, [alice.id], {
      title: "Quadra",
      totalCents: 10000,
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "guest", guestId: null, displayName: "Nilo" },
      ],
    });
    await dropFirstSettlementAnswer(page);

    await loginAs(alice, { navigate: false });
    await page.goto(`/app/groups/${group.id}`);
    await page.waitForLoadState("networkidle");

    await receive(page, "30,00");
    await expect(page.getByText(/^Pagamento de R\$\s*30,00 registrado$/)).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId("group-payment-sheet")).toBeHidden();
    expect(await seed.settlementIds(group.id)).toHaveLength(1);

    await receive(page, "20,00");
    await expect(page.getByTestId("group-payment-sheet")).toBeHidden({ timeout: 15000 });
    await expect(page.getByRole("status").filter({ hasText: "Tudo acertado" })).toBeVisible({ timeout: 15000 });
    expect(await seed.settlementIds(group.id)).toHaveLength(2);
    expect(await seed.getBalances(alice.id, group.id)).toEqual([]);
  });

  test("announces a receipt left pending while the person opened Suporte, and records the next one", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Sai" });
    const group = await seed.createGroup(alice.id, [], "Grupo Pendente");
    await seed.createExpense(group.id, alice.id, [alice.id], {
      title: "Quadra",
      totalCents: 10000,
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "guest", guestId: null, displayName: "Nilo" },
      ],
    });
    const release = await holdFirstSettlementAnswer(page);
    const groupLink = page.getByRole("link", { name: /Grupo Pendente/ }).first();

    await loginAs(alice, { navigate: false });
    await page.goto("/app/groups");
    await page.waitForLoadState("networkidle");
    await groupLink.click();
    await receive(page, "20,00");
    await expect.poll(() => seed.settlementIds(group.id), { timeout: 15000 }).toHaveLength(1);

    await page.goBack();
    await page.getByRole("link", { name: "Perfil", exact: true }).click();
    await page.getByRole("link", { name: "Suporte" }).click();
    await page.waitForURL(/\/suporte/);
    await page.goBack();
    await expect(page.getByText(/^Pagamento de R\$\s*20,00 registrado$/)).toBeVisible({ timeout: 15000 });
    release();

    await page.getByRole("link", { name: "Grupos", exact: true }).click();
    await groupLink.click();
    await receive(page, "20,00");
    await expect(page.getByTestId("group-payment-sheet")).toBeHidden({ timeout: 15000 });
    expect(await seed.settlementIds(group.id)).toHaveLength(2);
    const guest = (await seed.getBalances(alice.id, group.id)).find(({ kind }) => kind === "guest");
    expect(guest?.netCents).toBe(-1000);
  });

  test("records what the guest owes now after a receipt that never arrived and a cheaper bill", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Corrige" });
    const group = await seed.createGroup(alice.id, [], "Grupo Corrigido");
    const court = await seed.createExpense(group.id, alice.id, [alice.id], {
      title: "Quadra",
      totalCents: 10000,
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "guest", guestId: null, displayName: "Nilo" },
      ],
    });
    await page.route("**/rest/v1/rpc/append_settlement", (route) => route.abort("connectionfailed"), { times: 1 });

    await loginAs(alice, { navigate: false });
    await page.goto(`/app/groups/${group.id}`);
    await page.waitForLoadState("networkidle");

    await page.getByRole("button", { name: /^Recebi do convidado/ }).click();
    const sheet = page.getByTestId("group-payment-sheet");
    await sheet.getByRole("button", { name: /^Registrar R\$\s*50,00$/ }).click();
    await expect(sheet.getByTestId("group-payment-error")).toBeVisible({ timeout: 15000 });
    await sheet.getByRole("button", { name: "Fechar diálogo" }).click();
    await expect(sheet).toBeHidden();
    expect(await seed.settlementIds(group.id)).toHaveLength(0);

    const { current } = await seed.getExpense(alice.id, court.id);
    await seed.editExpense(alice.id, {
      groupId: group.id,
      expenseId: court.id,
      expectedVersionNo: 1,
      header: { ...current, totalCents: 8000 },
      payload: { ...current.payload, shares: [4000, 4000], payers: [{ participantIndex: 0, amountCents: 8000 }] },
    });

    await page.getByRole("button", { name: /^Recebi do convidado: Nilo, R\$\s*40,00$/ }).click({ timeout: 15000 });
    await sheet.getByRole("button", { name: /^Registrar R\$\s*40,00$/ }).click();
    await expect(sheet).toBeHidden({ timeout: 15000 });
    expect(await seed.settlementIds(group.id)).toHaveLength(1);
    expect(await seed.getBalances(alice.id, group.id)).toEqual([]);
  });
});
