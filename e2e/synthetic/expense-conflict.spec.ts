import { test, expect } from "../fixtures";

test.describe("Expense edit conflict", () => {
  test("saving after a concurrent edit surfaces the conflict panel", async ({
    page,
    context,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Editor" });
    const bob = await seed.createUser({ name: "Bob Editor" });
    const group = await seed.createGroup(alice.id, [bob.id], "Conflict Test");

    const expense = await seed.createExpense(group.id, alice.id, [alice.id, bob.id], {
      title: "Jantar Conflituoso",
      totalCents: 10000,
    });

    await loginAs(alice, { navigate: false });
    // Keep this client from hearing the concurrent edit over realtime: the
    // conflict panel exists for exactly the missed-update case.
    await context.routeWebSocket(/\/realtime\//, () => {});

    await page.goto(`/app/bill/new?edit=${expense.id}`);
    await page.waitForLoadState("networkidle");

    const titleInput = page.getByLabel("Nome da conta");
    await expect(titleInput).toHaveValue("Jantar Conflituoso", { timeout: 15000 });

    const detail = await seed.getExpense(alice.id, expense.id);
    await seed.editExpense(bob.id, {
      expenseId: expense.id,
      groupId: group.id,
      expectedVersionNo: detail.expense.currentVersionNo,
      header: { ...detail.current, title: "Jantar Replanejado" },
      payload: detail.current.payload,
    });

    await page.getByRole("button", { name: "Continuar", exact: true }).click();
    await page.getByRole("button", { name: "Continuar", exact: true }).click();
    await page.getByRole("button", { name: "Salvar alterações" }).click();

    const panel = page.getByRole("alert").filter({ hasText: "enquanto você editava" });
    await expect(panel).toBeVisible({ timeout: 15000 });
    await expect(
      panel.getByText("Bob Editor alterou esta conta enquanto você editava"),
    ).toBeVisible({ timeout: 15000 });
    await expect(
      page.getByText("Tem uma versão mais recente desta conta."),
    ).toBeVisible();

    await panel.getByRole("button", { name: "Carregar versão mais recente" }).click();
    await expect(
      page.getByText("Tem uma versão mais recente desta conta."),
    ).toBeHidden({ timeout: 15000 });

    await expect(titleInput).toHaveValue("Jantar Replanejado", { timeout: 10000 });
  });
});
