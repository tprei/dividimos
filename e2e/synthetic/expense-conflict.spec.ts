import { test, expect } from "../fixtures";
import { loseNextAnswer } from "../lost-answer";

test.describe("Expense edit conflict", () => {
  test("saving after a concurrent edit surfaces the conflict panel", async ({
    page,
    context,
    seed,
    loginAs,
  }) => {
    const { users: [alice, bob], group } = await seed.createGroupOf("Conflict Test", "Alice Editor", "Bob Editor");

    const expense = await seed.createExpense(group.id, alice.id, [alice.id, bob.id], {
      title: "Jantar Conflituoso",
      totalCents: 10000,
    });

    await loginAs(alice, { navigate: false });
    // Keep this client from hearing the concurrent edit over realtime: the
    // conflict panel exists for exactly the missed-update case.
    await context.routeWebSocket(/\/realtime\//, () => {});

    await page.goto(`/app/bill/new?edit=${expense.id}`);
    await expect(page.getByRole("button", { name: /^Mudar Jantar Conflituoso/ })).toBeVisible({ timeout: 15000 });

    const detail = await seed.getExpense(alice.id, expense.id);
    await seed.editExpense(bob.id, {
      expenseId: expense.id,
      groupId: group.id,
      expectedVersionNo: detail.expense.currentVersionNo,
      header: { ...detail.current, title: "Jantar Replanejado" },
      payload: detail.current.payload,
    });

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

    await expect(page.getByRole("button", { name: /^Mudar Jantar Replanejado/ })).toBeVisible({ timeout: 10000 });
  });

  test("a total corrected after a lost answer is the one the group owes", async ({ page, seed, loginAs }) => {
    const { users: [tereza, ivo], group } = await seed.createGroupOf("Vôlei de quinta", "Tereza Quadra", "Ivo Quadra");
    const bill = await seed.createExpense(group.id, tereza.id, [tereza.id, ivo.id], {
      title: "Quadra",
      totalCents: 18000,
    });
    await loginAs(tereza, { navigate: false });
    await page.goto(`/app/bill/new?edit=${bill.id}`);
    const saveWithTotal = async (amount: string) => {
      await page.getByRole("button", { name: /^Mudar Quadra,/ }).click();
      await page.getByRole("textbox", { name: "Valor total" }).fill(amount);
      await page.getByRole("button", { name: "OK", exact: true }).click();
      await page.getByRole("button", { name: "Salvar alterações" }).click();
    };

    await loseNextAnswer(page, "append_expense_version");
    await saveWithTotal("234,18");
    await expect(page.getByText(/Não deu para falar com o servidor/)).toBeVisible({ timeout: 15000 });

    await saveWithTotal("213,48");
    await expect(page).toHaveURL(new RegExp(`/app/bill/${bill.id}$`), { timeout: 15000 });
    expect(await seed.getBalances(ivo.id, group.id)).toContainEqual(
      expect.objectContaining({ participantId: ivo.id, netCents: -10674 }),
    );
  });
});
