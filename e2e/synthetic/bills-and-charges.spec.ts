import { test, expect } from "../fixtures";
import { expectRpcIdle } from "../network-idle";

test.describe("Bills and charges", () => {
  test("bills list shows seeded bills, filters by title, and switches tabs", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Bills" });
    const bob = await seed.createUser({ name: "Bob Bills" });
    const group = await seed.createGroup(alice.id, [bob.id], "Bills Test");

    await seed.createExpense(group.id, alice.id, [alice.id, bob.id], {
      title: "Jantar de sexta",
    });
    await seed.createExpense(group.id, alice.id, [alice.id, bob.id], {
      title: "Cinema sábado",
    });

    await loginAs(alice);
    await page.goto("/app/bills");
    await page.waitForLoadState("networkidle");

    await expect(page.getByRole("heading", { name: "Contas", exact: true })).toBeVisible({ timeout: 10000 });
    await expect(page.getByText("Jantar de sexta")).toBeVisible();
    await expect(page.getByText("Cinema sábado")).toBeVisible();

    const search = page.getByRole("textbox", { name: "Buscar contas" });
    await search.fill("Cinema");
    await expect(page.getByText("Cinema sábado")).toBeVisible();
    await expect(page.getByText("Jantar de sexta")).toBeHidden();

    await search.fill("pipoca");
    await expect(page.getByText("Nenhum resultado")).toBeVisible();

    await search.fill("");
    await expect(page.getByText("Jantar de sexta")).toBeVisible();
    await expect(page.getByText("Cinema sábado")).toBeVisible();

    await page.getByRole("radio", { name: "Cobranças" }).click();
    await expect(page.getByText("Nenhuma cobrança ainda")).toBeVisible({ timeout: 10000 });
  });

  test("a bill someone else records joins the open list", async ({ page, seed, loginAs }) => {
    const duda = await seed.createUser({ name: "Duda Estrada" });
    const nando = await seed.createUser({ name: "Nando Estrada" });
    const group = await seed.createGroup(duda.id, [nando.id], "Floripa de carro");
    await seed.createExpense(group.id, nando.id, [nando.id, duda.id], { title: "Café na serra" });

    await loginAs(nando);
    await page.goto("/app/bills");
    await page.waitForLoadState("networkidle");
    await expect(page.getByText("Café na serra")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText("1 conta no total")).toBeVisible();

    await seed.createExpense(group.id, duda.id, [duda.id, nando.id], {
      title: "Gasolina até Floripa",
      totalCents: 38_650,
    });

    await expect(page.getByRole("link", { name: /Gasolina até Floripa/ })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("2 contas no total")).toBeVisible();
  });

  test("an older bill someone else edits changes on the group's open list", async ({ page, seed, loginAs }) => {
    const duda = await seed.createUser({ name: "Duda Sítio" });
    const nando = await seed.createUser({ name: "Nando Sítio" });
    const group = await seed.createGroup(duda.id, [nando.id], "Sítio em Ibiúna");
    const market = await seed.createExpense(group.id, duda.id, [duda.id, nando.id], {
      title: "Mercado em Ibiúna",
      totalCents: 12_968,
    });
    for (let stop = 1; stop <= 20; stop += 1) {
      await seed.createExpense(group.id, duda.id, [duda.id, nando.id], { title: `Parada ${stop}`, totalCents: 2_000 });
    }

    await loginAs(nando, { navigate: false });
    await page.goto(`/app/groups/${group.id}?tab=contas`);
    await page.getByRole("button", { name: "Carregar mais" }).click({ timeout: 15_000 });
    await expect(page.getByRole("link", { name: /Mercado em Ibiúna.*R\$\s*129,68/ })).toBeVisible({ timeout: 15_000 });
    await expectRpcIdle(page, { quietMs: 2_000 });

    const { current } = await seed.getExpense(duda.id, market.id);
    await seed.editExpense(duda.id, {
      groupId: group.id,
      expenseId: market.id,
      expectedVersionNo: 1,
      header: { ...current, totalCents: 15_480 },
      payload: { ...current.payload, shares: [7_740, 7_740], payers: [{ participantIndex: 0, amountCents: 15_480 }] },
    });

    await expect(page.getByRole("link", { name: /Mercado em Ibiúna.*R\$\s*154,80/ })).toBeVisible({ timeout: 15_000 });
  });

  test("charges page shows the empty state for a fresh user", async ({
    page,
    seed,
    loginAs,
  }) => {
    const fresh = await seed.createUser({ name: "Fresh Charges" });
    await loginAs(fresh);

    await page.goto("/app/charges");
    await page.waitForLoadState("networkidle");

    await expect(page.getByRole("heading", { name: "Cobranças", exact: true })).toBeVisible({
      timeout: 10000,
    });
    await expect(page.getByText("Nenhuma cobrança ainda")).toBeVisible();
  });
});
