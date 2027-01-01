import { savedExpenseIds } from "../database-reads";
import { test, expect } from "../fixtures";

test.describe("DM first expense", () => {
  test("wizard creates expense and its event appears in thread", async ({
    page,
    seed,
    loginAs,
  }) => {
    const { users: [alice, bob], dm } = await seed.createDmOf("Alice DM Expense", "Bob DM Expense");

    await loginAs(alice, { at: `/app/conversations/${bob.id}` });

    await expect(page.getByText(bob.name).first()).toBeVisible();

    // The chat-edit URL answers every question, so it lands on the last screen.
    await page.goto(`/app/bill/new?groupId=${dm.id}&title=Uber&amount=2500`);
    await expect(page.getByRole("button", { name: /^Com.*Bob/ })).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Salvar conta" }).click();

    // Wait for navigation away from /new — the page only leaves /app/bill/new
    // after the expense save completes.
    await expect(page).toHaveURL(/\/app\/bill\/[0-9a-f-]{8,}/i, {
      timeout: 15000,
    });

    // Poll the DB for the expense — the save is async and may lag
    // slightly behind the navigation.
    const [expenseId] = await savedExpenseIds(seed, dm.id);
    const detail = await seed.getExpense(alice.id, expenseId);
    expect(detail.expense.status).toBe("active");

    const events = await seed.groupEvents(dm.id, ["expense_created"]);

    expect(events).toHaveLength(1);
    expect(events[0].expenseId).toBe(expenseId);

    await page.goto(`/app/conversations/${bob.id}`);
    await page.waitForLoadState("networkidle");

    await expect(page.getByRole("link", { name: /Uber/ })).toBeVisible({
      timeout: 5000,
    });
  });

  test("a charge opened in the wizard still charges the whole amount", async ({ page, seed, loginAs }) => {
    const { users: [nara, tome], dm } = await seed.createDmOf("Nara Inteira", "Tomé Inteiro");
    await loginAs(nara, { at: `/app/conversations/${tome.id}` });

    await page.getByRole("button", { name: "Adicionar", exact: true }).click();
    await page.getByRole("button", { name: "Nova cobrança", exact: true }).click();
    const charge = page.getByTestId("quick-charge-sheet");
    await charge.getByTestId("quick-charge-amount").fill("121,93");
    await charge.getByRole("button", { name: "Mais opções", exact: true }).click();
    await page.getByRole("button", { name: "Salvar conta" }).click({ timeout: 15000 });
    await expect(page).toHaveURL(/\/app\/bill\/[0-9a-f-]{8,}/i, { timeout: 15000 });

    expect(await seed.getBalances(nara.id, dm.id)).toContainEqual(
      expect.objectContaining({ participantId: nara.id, netCents: 12193 }),
    );
  });

  test("both users see the expense event via fresh page load", async ({
    page,
    seed,
    loginAs,
    newSession,
  }) => {
    const { users: [alice, bob], dm } = await seed.createDmOf("Alice DM Both", "Bob DM Both");

    await seed.createExpense(dm.id, alice.id, [alice.id, bob.id], {
      title: "Lunch",
      totalCents: 5000,
      expenseType: "single_amount",
    });

    await loginAs(alice, { at: `/app/conversations/${bob.id}` });

    await expect(page.getByRole("link", { name: /Lunch/ })).toBeVisible({
      timeout: 5000,
    });

    const { context: bobContext, page: bobPage } = await newSession(bob);

    await bobPage.goto(`/app/conversations/${alice.id}`);
    await bobPage.waitForLoadState("networkidle");

    await expect(bobPage.getByRole("link", { name: /Lunch/ })).toBeVisible({
      timeout: 5000,
    });

    const events = await seed.groupEvents(dm.id, ["expense_created"]);

    expect(events).toHaveLength(1);

    await bobContext.close();
  });

  test("seeded expense in DM emits an expense-created event", async ({
    page,
    seed,
    loginAs,
  }) => {
    const { users: [alice, bob], dm } = await seed.createDmOf("Alice DM Seed", "Bob DM Seed");

    await seed.createExpense(dm.id, alice.id, [alice.id, bob.id], {
      title: "Seed Test",
      totalCents: 2500,
      expenseType: "single_amount",
    });

    const events = await seed.groupEvents(dm.id, ["expense_created"]);

    expect(events).toHaveLength(1);

    await loginAs(alice, { at: `/app/conversations/${bob.id}` });

    await expect(page.getByRole("link", { name: /Seed Test/ })).toBeVisible({
      timeout: 5000,
    });
  });
});
