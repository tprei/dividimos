import { test, expect } from "../fixtures";

test.describe("Settlement void", () => {
  test("payer undoes a recorded payment and the group debt comes back", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Void" });
    const bob = await seed.createUser({ name: "Bob Void" });
    const group = await seed.createGroup(alice.id, [bob.id], "Void Test");

    await seed.createExpenseWithSettlements(group.id, alice.id, [alice.id, bob.id], {
      title: "Jantar Desfeito",
      totalCents: 10000,
    });

    await loginAs(alice, { navigate: false });
    await page.goto(`/app/groups/${group.id}`);

    await expect(page.getByRole("status").filter({ hasText: "Tudo acertado" })).toBeVisible({ timeout: 10000 });

    await page.goto("/app/activity");

    const payment = page.getByRole("button", { name: /^Bob pagou você\s*R\$\s*50,00/ });
    await expect(payment).toBeVisible({ timeout: 10000 });
    await payment.click();
    await page.getByRole("button", { name: "Desfazer pagamento", exact: true }).click();

    const dialog = page.getByRole("alertdialog");
    await expect(dialog.getByRole("heading", { name: /Desfazer o pagamento de R\$\s*50,00/ })).toBeVisible();
    await dialog.getByRole("button", { name: "Desfazer", exact: true }).click();

    await expect(page.getByText("Pagamento desfeito")).toBeVisible({ timeout: 10000 });

    await page.goto(`/app/groups/${group.id}`);

    const chargeButton = page.getByRole("region", { name: "Seu saldo" }).getByRole("button", { name: /Cobrar R\$\s*50,00/ });
    await expect(chargeButton).toBeVisible({ timeout: 10000 });
    await expect(chargeButton).toBeEnabled();
  });
});
