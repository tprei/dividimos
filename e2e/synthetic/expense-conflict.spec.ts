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
    const tereza = await seed.createUser({ name: "Tereza Quadra" });
    const ivo = await seed.createUser({ name: "Ivo Quadra" });
    const group = await seed.createGroup(tereza.id, [ivo.id], "Vôlei de quinta");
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

    await page.route("**/rest/v1/rpc/append_expense_version", async (route) => {
      const response = await route.fetch();
      await response.body();
      await route.abort("connectionfailed");
    }, { times: 1 });
    await saveWithTotal("234,18");
    await expect(page.getByText(/Não deu para falar com o servidor/)).toBeVisible({ timeout: 15000 });

    await saveWithTotal("213,48");
    await expect(page).toHaveURL(new RegExp(`/app/bill/${bill.id}$`), { timeout: 15000 });
    expect(await seed.getBalances(ivo.id, group.id)).toContainEqual(
      expect.objectContaining({ participantId: ivo.id, netCents: -10674 }),
    );
  });
});
