import { test, expect } from "../fixtures";

test.describe("Paying from the bill page", () => {
  test("the debtor pays each bill's own amount from its page", async ({
    page,
    context,
    seed,
    loginAs,
    newSession,
    browserName,
  }) => {
    if (browserName === "chromium") {
      await context.grantPermissions(["clipboard-write"]);
    }
    const caio = await seed.createUser({
      name: "Caio Conta",
      pixKeyType: "email",
      pixKey: "caio-conta@test.dividimos.local",
    });
    const ana = await seed.createUser({ name: "Ana Conta" });
    const group = await seed.createGroup(caio.id, [ana.id], "Conta a Conta");
    const dinner = await seed.createExpense(group.id, caio.id, [caio.id, ana.id], {
      title: "Jantar",
      totalCents: 8400,
    });
    const market = await seed.createExpense(group.id, caio.id, [caio.id, ana.id], {
      title: "Mercado",
      totalCents: 6000,
    });
    const payDinner = page.getByRole("button", { name: /^Pagar R\$\s42,00 pra Caio$/ });
    const payMarket = page.getByRole("button", { name: /^Pagar R\$\s30,00 pra Caio$/ });
    const dialog = page.getByRole("dialog", { name: "Pagar Caio Conta" });
    const recorded = page.getByRole("dialog", { name: "Pagamento registrado" });

    await loginAs(ana, { navigate: false });
    await page.goto(`/app/bill/${market.id}`);
    await expect(payMarket).toBeVisible({ timeout: 15000 });

    await page.goto(`/app/bill/${dinner.id}`);
    await payDinner.click({ timeout: 15000 });
    await dialog.getByRole("button", { name: /^Copiar Pix de R\$\s42,00$/ }).click();
    await dialog.getByRole("button", { name: "Já paguei", exact: true }).click();
    await recorded.getByRole("button", { name: "Fechar" }).click();

    await expect(page.getByRole("link", { name: "Acertar no grupo" })).toBeVisible({ timeout: 15000 });
    await expect(payDinner).toHaveCount(0);

    const { page: caioPage } = await newSession(caio);
    await caioPage.goto(`/app/bill/${dinner.id}`);
    await expect(caioPage.getByRole("link", { name: "Acertar no grupo" })).toBeVisible({ timeout: 15000 });
    await expect(caioPage.getByRole("button", { name: /^Cobrar/ })).toHaveCount(0);

    await page.goto(`/app/bill/${market.id}`);
    await payMarket.click({ timeout: 15000 });
    await dialog.getByRole("button", { name: /^Copiar Pix de R\$\s30,00$/ }).click();
    await dialog.getByRole("button", { name: "Já paguei", exact: true }).click();
    await recorded.getByRole("button", { name: "Fechar" }).click();

    await expect(page.getByText("Vocês estão quites")).toBeVisible({ timeout: 15000 });
    await expect(payMarket).toHaveCount(0);
    await expect.poll(() => seed.getBalances(caio.id, group.id), { timeout: 15000 }).toEqual([]);
  });
});
