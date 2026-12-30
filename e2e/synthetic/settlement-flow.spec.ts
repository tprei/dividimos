import { test, expect } from "../fixtures";
import { transfersFromBalances } from "../../src/ledger/domain/transfers";

test.describe("Settlement Flow", () => {
  test("three-user expense shows simplification and settles correctly", async ({
    page,
    seed,
    loginAs,
    newSession,
  }) => {
    const alice = await seed.createUser({ name: "Alice Settle" });
    const bob = await seed.createUser({ name: "Bob Settle" });
    const carol = await seed.createUser({ name: "Carol Settle" });
    const group = await seed.createGroup(alice.id, [bob.id, carol.id], "Settlement Test");

    await seed.createExpense(group.id, alice.id, [alice.id, bob.id, carol.id], {
      title: "Settlement Lunch",
      totalCents: 12000,
      expenseType: "single_amount",
    });

    await seed.createExpense(group.id, bob.id, [alice.id, bob.id, carol.id], {
      title: "Settlement Coffee",
      totalCents: 6000,
      expenseType: "single_amount",
    });

    // Alice views the group balances; the ledger group page renders them inline
    await loginAs(alice);
    await page.goto(`/app/groups/${group.id}`);
    await page.waitForLoadState("networkidle");

    await expect(page.getByRole("radio", { name: "Saldos" })).toBeChecked({ timeout: 10000 });
    await expect(page.getByRole("region", { name: "Saldo de cada um" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Seu saldo" }).getByRole("button", { name: /Cobrar/ })).toBeVisible();
    await expect(page.getByText(/R\$\s/).first()).toBeVisible();

    // A viewer with zero balance still sees the group's outstanding transfers.
    const { context: bobCtx, page: bobPage } = await newSession(bob);

    await bobPage.goto(`/app/groups/${group.id}`);
    await bobPage.waitForLoadState("networkidle");

    const bobTransfers = bobPage.getByRole("region", { name: "Entre os outros" });
    await expect(bobTransfers).toBeVisible({ timeout: 10000 });
    await expect(bobTransfers.getByRole("button")).toHaveCount(0);
    await expect(bobPage.getByRole("status")).toHaveCount(0);

    // Carol paid nothing, so she owes her whole share
    const { context: carolCtx, page: carolPage } = await newSession(carol);

    await carolPage.goto(`/app/groups/${group.id}`);
    await carolPage.waitForLoadState("networkidle");

    await expect(carolPage.getByRole("region", { name: "Seu saldo" }).getByRole("button", { name: /^Pagar/ })).toBeVisible({ timeout: 10000 });

    // Settle all remaining debts. With the normalized ledger the payable
    // edges are derived from the group's net balances, so the debtor could
    // be anyone. Recording each edge applies it to the balances immediately.
    const balances = await seed.getBalances(alice.id, group.id);

    const transfers = transfersFromBalances(balances);
    expect(transfers.length).toBeGreaterThan(0);

    for (const transfer of transfers) {
      const operationId = crypto.randomUUID();
      const { settlementId } = await seed.recordPayment(transfer.fromId, {
        operationId, settlementId: operationId, groupId: group.id, fromKind: transfer.fromKind,
        fromId: transfer.fromId, toUserId: transfer.toId, amountCents: transfer.amountCents, allowOverpay: false,
      });

      expect(await seed.settlementIdsForOperation(operationId)).toEqual([settlementId]);
    }

    expect(await seed.getBalances(alice.id, group.id)).toEqual([]);

    // A fresh session loads the settled group. The service worker serves
    // /app/** navigations cache-first, so revisiting the same URL in an
    // existing context would render the already-cached shell.
    const { context: settledCtx, page: settledPage } = await newSession(alice);

    await settledPage.goto(`/app/groups/${group.id}`);
    await settledPage.waitForLoadState("networkidle");

    await expect(settledPage.getByRole("status").filter({ hasText: "Tudo acertado" })).toBeVisible({ timeout: 10000 });
    await expect(settledPage.getByRole("region", { name: "Saldo de cada um" })).toHaveCount(0);

    await settledCtx.close();
    await bobCtx.close();
    await carolCtx.close();
  });

  test("debtor sees the pay row on the group balances", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Pix" });
    const bob = await seed.createUser({ name: "Bob Pix" });
    const group = await seed.createGroup(alice.id, [bob.id], "Pix Test");

    await seed.createExpense(group.id, alice.id, [alice.id, bob.id], {
      title: "Pix Dinner",
      totalCents: 20000,
      expenseType: "single_amount",
    });

    await loginAs(bob);
    await page.goto(`/app/groups/${group.id}`);
    await page.waitForLoadState("networkidle");

    await expect(page.getByRole("radio", { name: "Saldos" })).toBeChecked({ timeout: 10000 });

    await expect(
      page.getByRole("region", { name: "Seu saldo" }).getByRole("button", { name: /^Pagar/i }),
    ).toBeVisible({ timeout: 10000 });

    await expect(page.getByText("R$ 100,00").first()).toBeVisible();
  });

  test("debtor opens the Pix QR code from the pay row", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({
      name: "Alice Pix QR",
      pixKeyType: "email",
      pixKey: "alice-pix-qr@test.dividimos.local",
    });
    const bob = await seed.createUser({ name: "Bob Pix QR" });
    const group = await seed.createGroup(alice.id, [bob.id], "Pix QR Test");

    await seed.createExpense(group.id, alice.id, [alice.id, bob.id], {
      title: "Pix QR Dinner",
      totalCents: 20000,
      expenseType: "single_amount",
    });

    await loginAs(bob);
    await page.goto(`/app/groups/${group.id}`);
    await page.waitForLoadState("networkidle");

    await expect(page.getByRole("radio", { name: "Saldos" })).toBeChecked({ timeout: 10000 });
    await page.getByRole("region", { name: "Seu saldo" }).getByRole("button", { name: /^Pagar/i }).click();

    const dialog = page.getByRole("dialog", { name: "Pagar Alice Pix QR" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Mostrar QR code" }).click();
    await expect(dialog.getByRole("img", { name: /QR Pix de R\$\s*100,00/ })).toBeVisible();
    await expect(dialog.getByRole("button", { name: /Copiar Pix de R\$\s*100,00/ })).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });

  test("a copied Pix waits on Início until the person says it was paid", async ({
    page,
    context,
    seed,
    loginAs,
    browserName,
  }) => {
    if (browserName === "chromium") {
      await context.grantPermissions(["clipboard-write"]);
    }
    await page.addInitScript(() => {
      const write = navigator.clipboard.writeText.bind(navigator.clipboard);
      navigator.clipboard.writeText = (text: string) =>
        write(text).then(() => {
          window.__copiedText = text;
        });
    });
    const alice = await seed.createUser({
      name: "Alice Sant’Anna 🌵",
      pixKeyType: "email",
      pixKey: "alice-pix-volta@test.dividimos.local",
    });
    const bob = await seed.createUser({ name: "Bob Pix Volta" });
    const group = await seed.createGroup(alice.id, [bob.id], "Volta do Banco");
    await seed.createExpense(group.id, alice.id, [alice.id, bob.id], {
      title: "Jantar",
      totalCents: 20000,
      expenseType: "single_amount",
    });

    await loginAs(bob, { navigate: false });
    await page.goto(`/app/groups/${group.id}`);
    await page.getByRole("region", { name: "Seu saldo" }).getByRole("button", { name: /^Pagar/i }).click();
    const dialog = page.getByRole("dialog", { name: "Pagar Alice Sant’Anna 🌵" });
    await dialog.getByRole("button", { name: /^Copiar Pix de / }).click();
    await expect(dialog.getByText("Código copiado. Pague no banco e volte aqui.")).toBeVisible();
    expect(await page.evaluate(() => window.__copiedText)).toContain("5914Alice SantAnna6009SAO PAULO");

    // The bank app pushed Dividimos out of memory, so it comes back from scratch.
    await page.close();
    const reopened = await context.newPage();
    await reopened.goto("/app");
    const question = reopened.getByText(/^Pagou R\$\s100,00 pra Alice\?$/);
    await expect(question).toBeVisible({ timeout: 15000 });
    await reopened.getByRole("button", { name: "Já paguei" }).click();
    await reopened.getByRole("dialog", { name: "Pagar Alice Sant’Anna 🌵" }).getByRole("button", { name: "Já paguei" }).click();

    await expect.poll(async () => (await seed.settlementIds(group.id)).length, { timeout: 15000 }).toBe(1);
    await expect(question).toBeHidden({ timeout: 15000 });
  });

  test("a copied Pix opens the person's bank and asks if it was paid on the way back", async ({
    page,
    context,
    seed,
    loginAs,
    browserName,
    isMobile,
  }) => {
    test.skip(!isMobile, "A computer has no bank app to open, so the button is not there.");
    if (browserName === "chromium") {
      await context.grantPermissions(["clipboard-write"]);
    }
    const alice = await seed.createUser({
      name: "Alice Banco",
      pixKeyType: "email",
      pixKey: "alice-banco@test.dividimos.local",
    });
    const bob = await seed.createUser({ name: "Bob Banco" });
    const group = await seed.createGroup(alice.id, [bob.id], "Abrir o Banco");
    await seed.createExpense(group.id, alice.id, [alice.id, bob.id], {
      title: "Almoço",
      totalCents: 20000,
      expenseType: "single_amount",
    });

    await loginAs(bob, { navigate: false });
    await page.goto(`/app/groups/${group.id}`);
    await page.getByRole("region", { name: "Seu saldo" }).getByRole("button", { name: /^Pagar/i }).click();
    const dialog = page.getByRole("dialog", { name: "Pagar Alice Banco" });
    await dialog.getByRole("button", { name: /^Copiar Pix de / }).click();
    await dialog.getByRole("button", { name: "Abrir banco" }).click();
    const btg = page.getByRole("link", { name: "BTG", exact: true });
    await expect(btg).toHaveAttribute("href", "https://banking.btgpactual.com/banking/deeplink/");

    // The tap that closes the list must not reach a button of the payment under it.
    const reachable = await page
      .getByRole("dialog", { name: "Pagar Alice Banco", includeHidden: true })
      .evaluate((payment) =>
        [...payment.querySelectorAll("button")]
          .filter((button) => {
            const { x, y, width, height } = button.getBoundingClientRect();
            return payment.contains(document.elementFromPoint(x + width / 2, y + height / 2));
          })
          .map((button) => button.textContent),
      );
    expect(reachable).toEqual([]);

    // A phone with the bank's app opens it and leaves this page where it was.
    await page.evaluate(() => window.addEventListener("click", (event) => event.preventDefault()));
    await btg.click();
    await expect(dialog.getByRole("link", { name: "Abrir BTG" })).toBeVisible();
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

    await expect(dialog.getByText("Já pagou Alice?")).toBeVisible();
    await dialog.getByRole("button", { name: "Já paguei" }).click();
    await expect.poll(async () => (await seed.settlementIds(group.id)).length, { timeout: 15000 }).toBe(1);
  });

  test("creditor sees a charge row and can record the receipt", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Cred" });
    const bob = await seed.createUser({ name: "Bob Cred" });
    const group = await seed.createGroup(alice.id, [bob.id], "Creditor Test");

    await seed.createExpense(group.id, alice.id, [alice.id, bob.id], {
      title: "Creditor Dinner",
      totalCents: 10000,
      expenseType: "single_amount",
    });

    await loginAs(alice);
    await page.goto(`/app/groups/${group.id}`);
    await page.waitForLoadState("networkidle");

    await expect(page.getByRole("radio", { name: "Saldos" })).toBeChecked({ timeout: 10000 });
    const balance = page.getByRole("region", { name: "Seu saldo" });
    await expect(balance.getByRole("button", { name: /Cobrar/ })).toBeVisible();
    await expect(page.getByText("R$ 50,00").first()).toBeVisible();

    await balance.getByRole("button", { name: /Cobrar/ }).click();
    await page.getByRole("button", { name: "Registrar pagamento" }).click();

    await expect(page.getByRole("status").filter({ hasText: "Tudo acertado" })).toBeVisible({ timeout: 15000 });
  });
});
