import { test, expect } from "../fixtures";

test.describe("Expense Lifecycle", () => {
  test("active expense settles once the debtor records the payment", async ({
    page,
    seed,
    loginAs,
    newSession,
  }) => {
    const alice = await seed.createUser({ name: "Alice Lifecycle" });
    const bob = await seed.createUser({ name: "Bob Lifecycle" });
    const group = await seed.createGroup(alice.id, [bob.id], "Lifecycle Test");

    const expense = await seed.createExpense(group.id, alice.id, [alice.id, bob.id], {
      title: "Lifecycle Dinner",
      totalCents: 10000,
      expenseType: "single_amount",
    });

    // Alice views the active expense
    await loginAs(alice);
    await page.goto(`/app/bill/${expense.id}`);
    await page.waitForLoadState("networkidle");

    await expect(page.getByText("Lifecycle Dinner")).toBeVisible();
    const total = page.getByText("Total da conta", { exact: true }).locator("..");
    await expect(total).toContainText("R$ 100,00");

    // Bob views the same expense in a separate context
    const { context: bobContext, page: bobPage } = await newSession(bob);

    await bobPage.goto(`/app/bill/${expense.id}`);
    await bobPage.waitForLoadState("networkidle");

    await expect(bobPage.getByText("Lifecycle Dinner")).toBeVisible();
    await expect(bobPage.getByText("Total da conta", { exact: true }).locator("..")).toContainText("R$ 100,00");

    // Bob sees the bill and his debt on the group page
    await bobPage.goto(`/app/groups/${group.id}`);
    await bobPage.waitForLoadState("networkidle");

    await expect(bobPage.getByText("Lifecycle Test")).toBeVisible();

    await bobPage.getByRole("radio", { name: "Contas" }).click();
    await expect(bobPage.getByText("Lifecycle Dinner")).toBeVisible();

    await bobPage.getByRole("radio", { name: "Saldos" }).click();
    const payButton = bobPage.getByRole("region", { name: "Seu saldo" }).getByRole("button", { name: /^Pagar/ });
    await expect(payButton).toBeVisible({ timeout: 10000 });
    await expect(payButton).toHaveAccessibleName(/R\$\s*50,00/);

    // Bob records the payment
    const operationId = crypto.randomUUID();
    const { settlementId } = await seed.recordPayment(bob.id, {
      operationId, settlementId: operationId, groupId: group.id, fromKind: "user",
      fromId: bob.id, toUserId: alice.id, amountCents: 5000, allowOverpay: false,
    });
    expect(await seed.settlementIds(group.id)).toEqual([settlementId]);
    expect(await seed.getSettlement(alice.id, group.id, settlementId)).toMatchObject({ voided: false });

    // The group page reflects zero balances
    await page.goto(`/app/groups/${group.id}`);
    await page.waitForLoadState("networkidle");

    await expect(page.getByRole("status").filter({ hasText: "Tudo acertado" })).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole("region", { name: "Saldo de cada um" })).toHaveCount(0);

    await bobContext.close();
  });

  test("wizard holds the draft locally until submit creates one active expense", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Draft" });
    const bob = await seed.createUser({ name: "Bob Draft" });
    const group = await seed.createGroup(alice.id, [bob.id]);

    await loginAs(alice);
    await page.goto(`/app/bill/new?groupId=${group.id}&title=Draft Test&amount=8000`);
    await page.waitForLoadState("networkidle");

    // Walking the steps persists nothing until the final save.
    await expect(page.getByText(bob.name)).toBeVisible({ timeout: 5000 });
    await page.getByRole("button", { name: "Continuar", exact: true }).click();
    await page.getByRole("button", { name: "Continuar", exact: true }).click();

    expect(await seed.expenseIds(group.id)).toHaveLength(0);

    await page.getByRole("button", { name: "Salvar conta" }).click();

    await expect(page).toHaveURL(/\/app\/bill\/[0-9a-f-]{8,}/i, { timeout: 15000 });

    await expect
      .poll(
        async () => (await seed.expenseIds(group.id)).length,
        { timeout: 10000 },
      )
      .toBe(1);

    const expenseIds = await seed.expenseIds(group.id);
    expect(expenseIds).toHaveLength(1);
    const expenseId = expenseIds[0];
    if (typeof expenseId !== "string") throw new Error("No saved expense");
    const { expense } = await seed.getExpense(alice.id, expenseId);
    expect(expense).toMatchObject({ status: "active", currentVersionNo: 1 });
  });
});
