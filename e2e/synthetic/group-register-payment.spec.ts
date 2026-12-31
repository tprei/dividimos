import { test, expect, type SyntheticFixtures } from "../fixtures";
import type { Page } from "@playwright/test";
import * as z from "zod/mini";

async function paymentId(seed: SyntheticFixtures["seed"], groupId: string): Promise<string> {
  await expect.poll(async () => seed.settlementIds(groupId)).toHaveLength(1);
  const ids = await seed.settlementIds(groupId);
  if (ids.length !== 1) throw new Error("No recorded payment");
  return ids[0];
}

const appendBody = z.object({ p_operation_id: z.string() });

async function dropFirstSettlementAnswer(
  page: Page,
  { recorded, beforeRecorded }: { recorded: boolean; beforeRecorded?: () => Promise<void> },
): Promise<string[]> {
  const sent: string[] = [];
  let dropped = false;
  await page.route("**/rest/v1/rpc/append_settlement", async (route) => {
    const body = appendBody.safeParse(route.request().postDataJSON());
    if (body.success) sent.push(body.data.p_operation_id);
    if (dropped) return route.continue();
    dropped = true;
    if (recorded) {
      if (beforeRecorded !== undefined) await beforeRecorded();
      const response = await route.fetch();
      await response.body();
    }
    return route.abort("connectionfailed");
  });
  return sent;
}

function shownDebt(page: Page, amount: string) {
  return page.getByTestId("group-payment-sheet").getByRole("button", { name: new RegExp(`^Tudo R\\$\\s*${amount}$`) });
}

async function typeAmount(page: Page, amount: string): Promise<void> {
  const sheet = page.getByTestId("group-payment-sheet");
  await sheet.getByRole("button", { name: /^Outro valor/ }).click();
  await sheet.getByRole("button", { name: /^Digitar outro valor/ }).click();
  await sheet.getByRole("textbox", { name: "Valor do pagamento" }).fill(amount);
}

async function openPayment(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Adicionar", exact: true }).click();
  await page.getByRole("button", { name: "Registrar pagamento" }).click();
}

async function registerPayment(page: Page, amount: string, debt?: string): Promise<void> {
  await openPayment(page);
  if (debt !== undefined) await expect(shownDebt(page, debt)).toBeVisible({ timeout: 15000 });
  await typeAmount(page, amount);
  await page.getByTestId("group-payment-confirm").click();
}

test.describe("Group register payment", () => {
  test("records a payment from group chat without a bill and moves the balance", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Paga" });
    const bob = await seed.createUser({ name: "Bob Recebe" });
    const group = await seed.createGroup(alice.id, [bob.id], "Grupo Pagamento");
    await seed.createExpense(group.id, bob.id, [alice.id, bob.id], {
      title: "Churrasco",
      totalCents: 10000,
      expenseType: "single_amount",
    });

    await loginAs(alice, { navigate: false });
    await page.goto(`/app/groups/${group.id}/chat`);
    await page.waitForLoadState("networkidle");

    await openPayment(page);
    await typeAmount(page, "30,00");
    await page.getByTestId("group-payment-confirm").click();

    await expect(page.getByText(/Você pagou/)).toBeVisible({ timeout: 15000 });

    const id = await paymentId(seed, group.id);
    expect(await seed.getSettlement(alice.id, group.id, id)).toEqual({
      id, fromKind: "user", fromId: alice.id, toUserId: bob.id, amountCents: 3000, voided: false,
    });

    await page.goto(`/app/groups/${group.id}`);
    await page.waitForLoadState("networkidle");
    await page.getByRole("radio", { name: "Saldos" }).click();
    await expect(page.getByRole("region", { name: "Seu saldo" }).getByRole("button", { name: /^Pagar/ })).toHaveAccessibleName(/R\$\s*20,00/);
  });

  test("settles with the counterparty picked from the avatars, not the preselected one", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Escolhe" });
    const bob = await seed.createUser({ name: "Bob Primeiro" });
    const carol = await seed.createUser({ name: "Carol Segunda" });
    const group = await seed.createGroup(alice.id, [bob.id, carol.id], "Grupo Escolha");
    // Alice owes both, so whichever one she picks has a debt to clear and the
    // amount never has to be typed past a cap of zero.
    await seed.createExpense(group.id, bob.id, [alice.id, bob.id], {
      title: "Churrasco",
      totalCents: 10000,
      expenseType: "single_amount",
    });
    await seed.createExpense(group.id, carol.id, [alice.id, carol.id], {
      title: "Uber",
      totalCents: 6000,
      expenseType: "single_amount",
    });

    await loginAs(alice, { navigate: false });
    await page.goto(`/app/groups/${group.id}/chat`);
    await page.waitForLoadState("networkidle");

    await openPayment(page);

    // The form opens on the largest open balance (Bob, R$ 50); the test picks
    // the other member so a picker that ignores the tap cannot pass.
    const people = page.getByRole("radiogroup", { name: "Com quem?" });
    await expect(people.getByRole("radio", { name: bob.name })).toBeChecked();
    await people.getByRole("radio", { name: carol.name }).click();
    await expect(people.getByRole("radio", { name: carol.name })).toBeChecked();
    await expect(page.getByRole("radio", { name: "Você pagou" })).toBeChecked();

    // Everything she owes Carol is already chosen, so registering it takes one tap.
    await page.getByTestId("group-payment-confirm").click();

    const id = await paymentId(seed, group.id);
    expect(await seed.getSettlement(alice.id, group.id, id)).toEqual({
      id, fromKind: "user", fromId: alice.id, toUserId: carol.id, amountCents: 3000, voided: false,
    });
  });

  test("does not offer the same Pix again after whoever received it recorded it", async ({ seed, newSession }) => {
    const ana = await seed.createUser({ name: "Ana Paga" });
    const bia = await seed.createUser({ name: "Bia Recebe" });
    const caio = await seed.createUser({ name: "Caio Espera" });
    const group = await seed.createGroup(ana.id, [bia.id, caio.id], "Grupo Pix");
    for (const friend of [bia, caio]) {
      await seed.createExpense(group.id, friend.id, [ana.id, friend.id], {
        title: `Conta de ${friend.name}`, totalCents: 10000, expenseType: "single_amount",
      });
    }

    const { page: biasPhone } = await newSession(bia);
    await biasPhone.goto(`/app/groups/${group.id}/chat`);
    await biasPhone.waitForLoadState("networkidle");
    await openPayment(biasPhone);
    const received = biasPhone.getByTestId("group-payment-sheet");
    await expect(received.getByRole("radio", { name: "Ana pagou" })).toBeChecked();
    await expect(shownDebt(biasPhone, "50,00")).toBeVisible();
    await biasPhone.getByTestId("group-payment-confirm").click();
    const id = await paymentId(seed, group.id);

    const { page } = await newSession(ana);
    await page.goto(`/app/groups/${group.id}/chat`);
    await page.waitForLoadState("networkidle");
    await openPayment(page);
    const people = page.getByRole("radiogroup", { name: "Com quem?" });
    await expect(people.getByRole("radio", { name: caio.name })).toBeChecked();
    await people.getByRole("radio", { name: bia.name }).click();
    const sheet = page.getByTestId("group-payment-sheet");
    await expect(sheet.getByRole("textbox", { name: "Valor do pagamento" })).toHaveValue("");
    await expect(sheet).toContainText(/O máximo é R\$\s50,00/);
    await expect(sheet.getByTestId("group-payment-confirm")).toBeDisabled();
    expect(await seed.settlementIds(group.id)).toEqual([id]);
  });

  test("sends a payment redone after a reload under the same operation id", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Refaz" });
    const bob = await seed.createUser({ name: "Bob Refaz" });
    const group = await seed.createGroup(alice.id, [bob.id], "Grupo Refazer");
    await seed.createExpense(group.id, bob.id, [alice.id, bob.id], {
      title: "Churrasco",
      totalCents: 10000,
      expenseType: "single_amount",
    });
    const sent = await dropFirstSettlementAnswer(page, { recorded: false });

    await loginAs(alice, { navigate: false });
    await page.goto(`/app/groups/${group.id}/chat`);
    await page.waitForLoadState("networkidle");

    await registerPayment(page, "20,00");
    await expect(page.getByText(/Não deu para falar com o servidor/)).toBeVisible();

    await page.reload();
    await page.waitForLoadState("networkidle");
    await registerPayment(page, "20,00");

    await expect(page.getByText("Pagamento registrado")).toBeVisible({ timeout: 15000 });
    expect(sent).toHaveLength(2);
    expect(sent[1]).toBe(sent[0]);
    expect(await seed.settlementIds(group.id)).toEqual([sent[0]]);
  });

  test("starts a new operation id once the ledger shows a payment whose answer was lost", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Confirma" });
    const bob = await seed.createUser({ name: "Bob Confirma" });
    const group = await seed.createGroup(alice.id, [bob.id], "Grupo Confirma");
    await seed.createExpense(group.id, bob.id, [alice.id, bob.id], {
      title: "Churrasco",
      totalCents: 10000,
      expenseType: "single_amount",
    });
    // The write reads the ledger first, so reads are cut once it is sent and before it is stored: the page cannot see it land.
    const sent = await dropFirstSettlementAnswer(page, {
      recorded: true,
      beforeRecorded: async () => {
        await page.route("**/rest/v1/rpc/get_ledger_since", (route) => route.abort("connectionfailed"));
        await page.route("**/rest/v1/rpc/get_ledger_portfolio_since", (route) => route.abort("connectionfailed"));
      },
    });

    await loginAs(alice, { navigate: false });
    await page.goto(`/app/groups/${group.id}/chat`);
    await page.waitForLoadState("networkidle");

    const answerLost = page.waitForEvent("requestfailed", (request) => request.url().includes("/rpc/append_settlement"));
    await registerPayment(page, "20,00");
    await answerLost;
    expect(await seed.settlementIds(group.id)).toEqual([sent[0]]);

    await page.unroute("**/rest/v1/rpc/get_ledger_since");
    await page.unroute("**/rest/v1/rpc/get_ledger_portfolio_since");
    await page.reload();
    await page.waitForLoadState("networkidle");

    await registerPayment(page, "20,00", "30,00");
    await expect(page.getByText("Pagamento registrado")).toBeVisible({ timeout: 15000 });
    expect(sent).toHaveLength(2);
    expect(sent[1]).not.toBe(sent[0]);
    expect(await seed.settlementIds(group.id)).toHaveLength(2);
  });

  test("confirms a payment whose answer was lost without recording it twice", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Insiste" });
    const bob = await seed.createUser({ name: "Bob Insiste" });
    const group = await seed.createGroup(alice.id, [bob.id], "Grupo Insiste");
    await seed.createExpense(group.id, bob.id, [alice.id, bob.id], {
      title: "Churrasco",
      totalCents: 10000,
      expenseType: "single_amount",
    });
    const tappedAgain = Promise.withResolvers<void>();
    const sent = await dropFirstSettlementAnswer(page, {
      recorded: true,
      beforeRecorded: () => page.route("**/rest/v1/rpc/get_ledger_since", async (route) => {
        await tappedAgain.promise;
        await route.continue();
      }),
    });

    await loginAs(alice, { navigate: false });
    await page.goto(`/app/groups/${group.id}/chat`);
    await page.waitForLoadState("networkidle");

    await registerPayment(page, "20,00");
    await expect(page.getByText(/Não deu para falar com o servidor/)).toBeVisible();
    await page.getByTestId("group-payment-confirm").click();
    tappedAgain.resolve();

    await expect(page.getByText("Pagamento registrado", { exact: true })).toBeVisible({ timeout: 15000 });
    expect(sent).toHaveLength(2);
    expect(sent[1]).toBe(sent[0]);
    expect(await seed.settlementIds(group.id)).toEqual([sent[0]]);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });

  test("closes the sheet once the ledger shows a payment whose answer was lost, and records the rest", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Repete" });
    const bob = await seed.createUser({ name: "Bob Repete" });
    const group = await seed.createGroup(alice.id, [bob.id], "Grupo Repete");
    await seed.createExpense(group.id, bob.id, [alice.id, bob.id], {
      title: "Churrasco",
      totalCents: 10000,
      expenseType: "single_amount",
    });
    const sent = await dropFirstSettlementAnswer(page, { recorded: true });

    await loginAs(alice, { navigate: false });
    await page.goto(`/app/groups/${group.id}/chat`);
    await page.waitForLoadState("networkidle");

    await registerPayment(page, "20,00");
    await expect(page.getByText(/^Pagamento de R\$\s*20,00 pra Bob registrado$/)).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId("group-payment-sheet")).toBeHidden();
    expect(sent).toHaveLength(1);
    expect(await seed.settlementIds(group.id)).toEqual(sent);

    await openPayment(page);
    await expect(shownDebt(page, "30,00")).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("group-payment-confirm").click();
    await expect(page.getByText("Pagamento registrado", { exact: true })).toBeVisible({ timeout: 15000 });
    expect(sent).toHaveLength(2);
    expect((await seed.settlementIds(group.id)).sort()).toEqual([...new Set(sent)].sort());
    expect(await seed.getBalances(alice.id, group.id)).toEqual([]);
  });
});
