import { test, expect } from "../fixtures";

/**
 * Cross-cutting mobile interaction contracts. These run on the desktop and
 * both mobile projects, so a regression that only shows up on WebKit or at a
 * phone viewport fails here rather than on someone's handset.
 */
test.describe("Mobile interactions", () => {
  test("the payment form stays inside the visual viewport and dismissal hits nothing behind it", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Viewport" });
    const bob = await seed.createUser({ name: "Bob Viewport" });
    const group = await seed.createGroup(alice.id, [bob.id], "Grupo Viewport");
    await seed.createExpense(group.id, bob.id, [alice.id, bob.id], {
      title: "Jantar",
      totalCents: 10000,
      expenseType: "single_amount",
    });

    await loginAs(alice, { navigate: false });
    await page.goto(`/app/groups/${group.id}/chat`);
    await page.waitForLoadState("networkidle");

    await page.getByRole("button", { name: "Adicionar", exact: true }).click();
    await page.getByRole("button", { name: "Registrar pagamento" }).click();
    const form = page.getByTestId("group-payment-sheet");
    await expect(form).toBeVisible();

    const fits = await form.evaluate((node) => {
      const rect = node.getBoundingClientRect();
      const visual = window.visualViewport;
      const top = visual?.offsetTop ?? 0;
      const height = visual?.height ?? window.innerHeight;
      const width = visual?.width ?? window.innerWidth;
      return (
        rect.left >= -1 &&
        rect.right <= width + 1 &&
        rect.top >= top - 1 &&
        rect.bottom <= top + height + 1
      );
    });
    expect(fits).toBe(true);

    await form.getByRole("button", { name: "Outro valor" }).click();
    await form.getByRole("button", { name: /^Digitar outro valor/ }).click();
    await form.getByRole("textbox", { name: "Valor do pagamento" }).fill("30,00");
    await expect(page.getByTestId("group-payment-confirm")).toBeVisible();

    // Dismissing over the thread must not activate anything underneath, and a
    // typed amount is only dropped after the discard confirmation.
    await page.locator('[data-slot="dialog-overlay"]').click({ position: { x: 5, y: 5 } });
    await page
      .getByRole("alertdialog", { name: "Descartar este pagamento?" })
      .getByRole("button", { name: "Descartar", exact: true })
      .click();
    await expect(form).toBeHidden();

    expect(await seed.settlementIds(group.id)).toEqual([]);
  });

  test("split percentages preview each person's amount and keep the total at 100%", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Preview" });
    const bob = await seed.createUser({ name: "Bob Preview" });
    const group = await seed.createGroup(alice.id, [bob.id], "Grupo Preview");

    await loginAs(alice, { navigate: false });
    await page.goto(`/app/bill/new?groupId=${group.id}&title=Preview%20Dinner&amount=10000`);
    await page.waitForLoadState("networkidle");

    await expect(page.getByText("Bob Preview")).toBeVisible({ timeout: 5000 });
    await page.getByRole("button", { name: "Continuar", exact: true }).click();

    await page.getByRole("radio", { name: "%", exact: true }).check();
    await page.getByRole("textbox", { name: "Percentual que Alice Preview consumiu" }).fill("40");

    const consumption = page.getByRole("list", { name: "Quem consumiu" });
    await expect(page.getByRole("textbox", { name: "Percentual que Bob Preview consumiu" })).toHaveValue("60");
    await expect(consumption.getByText(/R\$\s*40,00/)).toBeVisible();
    await expect(consumption.getByText(/R\$\s*60,00/)).toBeVisible();
  });

  test("a pull gesture on a wizard never refreshes the screen", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Pull" });
    await loginAs(alice, { navigate: false });
    await page.goto("/app/bill/new");
    await page.waitForLoadState("networkidle");

    const marker = await page.evaluate(() => {
      const token = `pull-${Date.now()}`;
      window.__pullMarker = token;
      return token;
    });

    const main = page.locator("main");
    const box = await main.boundingBox();
    if (box) {
      await page.mouse.move(box.x + box.width / 2, box.y + 8);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2, box.y + 300, { steps: 10 });
      await page.mouse.up();
    }

    // A reload would drop the marker; the wizard must stay exactly where it is.
    const survived = await page.evaluate(() => window.__pullMarker);
    expect(survived).toBe(marker);
    await expect(page).toHaveURL(/\/app\/bill\/new/);
  });
});
