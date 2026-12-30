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

    await expect(page.getByText("Você já pagou sua parte")).toBeVisible({ timeout: 15000 });
    await expect(payDinner).toHaveCount(0);

    const { page: caioPage } = await newSession(caio);
    await caioPage.goto(`/app/bill/${dinner.id}`);
    await expect(caioPage.getByText("Ana já pagou")).toBeVisible({ timeout: 15000 });
    await expect(caioPage.getByRole("button", { name: /^Cobrar/ })).toHaveCount(0);

    await page.goto(`/app/bill/${market.id}`);
    await payMarket.click({ timeout: 15000 });
    await dialog.getByRole("button", { name: /^Copiar Pix de R\$\s30,00$/ }).click();
    await dialog.getByRole("button", { name: "Já paguei", exact: true }).click();
    await recorded.getByRole("button", { name: "Fechar" }).click();

    await expect(page.getByText("Você já pagou sua parte")).toBeVisible({ timeout: 15000 });
    await expect(payMarket).toHaveCount(0);
    await expect.poll(() => seed.getBalances(caio.id, group.id), { timeout: 15000 }).toEqual([]);
  });

  test("a bill reads paid on every device and offers the button again after an undo", async ({
    page,
    seed,
    loginAs,
    newSession,
  }) => {
    const alice = await seed.createUser({ name: "Alice Elo" });
    const bob = await seed.createUser({ name: "Bob Elo" });
    const group = await seed.createGroup(alice.id, [bob.id], "Elo da Conta");
    const bill = await seed.createExpense(group.id, alice.id, [alice.id, bob.id], {
      title: "Jantar",
      totalCents: 8400,
    });
    const pay = /^Pagar R\$\s42,00 pra Alice$/;

    await loginAs(bob, { navigate: false });
    await page.goto(`/app/bill/${bill.id}`);
    await page.getByRole("button", { name: pay }).click({ timeout: 15000 });
    await page.getByRole("dialog", { name: "Pagar Alice Elo" }).getByRole("button", { name: "Registrar pagamento" }).click();
    await page.getByRole("dialog", { name: "Pagamento registrado" }).getByRole("button", { name: "Fechar" }).click();

    await expect(page.getByText("Você já pagou sua parte")).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole("button", { name: /^Pagar/ })).toHaveCount(0);

    const { page: secondBob } = await newSession(bob);
    await secondBob.goto(`/app/bill/${bill.id}`);
    await expect(secondBob.getByText("Você já pagou sua parte")).toBeVisible({ timeout: 15000 });
    await expect(secondBob.getByRole("button", { name: /^Pagar/ })).toHaveCount(0);

    const { page: alicePage } = await newSession(alice);
    await alicePage.goto(`/app/bill/${bill.id}`);
    await expect(alicePage.getByText("Bob já pagou")).toBeVisible({ timeout: 15000 });

    await alicePage.goto("/app/activity");
    const payment = alicePage.getByRole("button", { name: /^Bob pagou você\s*R\$\s*42,00/ });
    await expect(payment).toBeVisible({ timeout: 10000 });
    await payment.click();
    await alicePage.getByRole("button", { name: "Desfazer pagamento", exact: true }).click();
    await alicePage.getByRole("alertdialog").getByRole("button", { name: "Desfazer", exact: true }).click();
    await expect(alicePage.getByText("Pagamento desfeito")).toBeVisible({ timeout: 10000 });

    await expect(secondBob.getByRole("button", { name: pay })).toBeVisible({ timeout: 15000 });
  });

  test("a paid bill can only be deleted after its payment is undone", async ({ page, seed, loginAs }) => {
    const alice = await seed.createUser({ name: "Alice Trava" });
    const bob = await seed.createUser({ name: "Bob Trava" });
    const group = await seed.createGroup(alice.id, [bob.id], "Conta Travada");
    const bill = await seed.createExpense(group.id, alice.id, [alice.id, bob.id], {
      title: "Teste",
      totalCents: 8400,
    });
    const paymentId = crypto.randomUUID();
    await seed.recordPayment(bob.id, {
      operationId: paymentId, settlementId: paymentId, groupId: group.id, fromKind: "user",
      fromId: bob.id, toUserId: alice.id, amountCents: 4200, allowOverpay: false, billExpenseId: bill.id,
    });

    await loginAs(alice, { navigate: false });
    await page.goto(`/app/bill/${bill.id}`);
    await page.getByRole("button", { name: "Mais opções" }).click({ timeout: 15000 });
    await page.getByRole("button", { name: "Excluir conta" }).click();

    const dialog = page.getByRole("alertdialog", { name: "Excluir “Teste”?" });
    const remove = dialog.getByRole("button", { name: "Excluir conta" });
    await expect(dialog.getByText("Falta desfazer 1 pagamento pra excluir.")).toBeVisible({ timeout: 15000 });
    await expect(remove).toBeDisabled();

    await dialog.getByRole("button", { name: "Desfazer Bob pagou você" }).click();
    await expect(dialog.getByText("Desfeito")).toBeVisible({ timeout: 15000 });
    await remove.click();

    await expect(dialog).toHaveCount(0, { timeout: 15000 });
    await expect(page.getByText("Você excluiu essa conta")).toBeVisible({ timeout: 15000 });
    await expect.poll(() => seed.getBalances(alice.id, group.id), { timeout: 15000 }).toEqual([]);
  });

  test("a bill paid in two halves reads paid after the second", async ({ page, seed, loginAs }) => {
    const alice = await seed.createUser({ name: "Alice Metade" });
    const bob = await seed.createUser({ name: "Bob Metade" });
    const group = await seed.createGroup(alice.id, [bob.id], "Duas Metades");
    const bill = await seed.createExpense(group.id, alice.id, [alice.id, bob.id], {
      title: "Jantar",
      totalCents: 8400,
    });
    const dialog = page.getByRole("dialog", { name: "Pagar Alice Metade" });
    const recorded = page.getByRole("dialog", { name: "Pagamento registrado" });
    const payHalf = page.getByRole("button", { name: /^Pagar R\$\s21,00 pra Alice$/ });

    await loginAs(bob, { navigate: false });
    await page.goto(`/app/bill/${bill.id}`);
    await page.getByRole("button", { name: /^Pagar R\$\s42,00 pra Alice$/ }).click({ timeout: 15000 });
    await dialog.getByRole("button", { name: /^Metade R\$\s21,00$/ }).click();
    await dialog.getByRole("button", { name: "Registrar pagamento" }).click();
    await recorded.getByRole("button", { name: "Fechar" }).click();

    await expect(payHalf).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(/^Você já pagou R\$\s21,00 de R\$\s42,00$/)).toBeVisible();

    await payHalf.click();
    await dialog.getByRole("button", { name: "Registrar pagamento" }).click();
    await recorded.getByRole("button", { name: "Fechar" }).click();

    await expect(page.getByText("Você já pagou sua parte")).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole("button", { name: /^Pagar/ })).toHaveCount(0);
  });
});
