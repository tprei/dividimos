import { test, expect } from "../fixtures";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

test.describe("Receipt review participants", () => {
  test("a scan without a group asks who shared it before splitting by hand", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Recibo" });
    const bob = await seed.createUser({ name: "Bob Recibo" });

    const answer = Promise.withResolvers<void>();
    await page.route("**/api/receipt/ocr", async (route) => {
      await answer.promise;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          merchant: "Padaria Sintética",
          items: [{ description: "Pão de queijo", quantity: 2, unitPriceCents: 500, totalCents: 1000 }],
          serviceFeeBasisPoints: 0,
          fixedFeesCents: 0,
          totalCents: 1000,
        }),
      });
    });
    await page.route("**/api/receipt/split-modes", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ modes: ["per_unit"] }),
      });
    });

    await loginAs(alice, { navigate: false });
    await page.goto("/app/bill/new?scan=true");
    await page.waitForLoadState("networkidle");

    await page.locator('input[type="file"]:not([capture])').setInputFiles({
      name: "recibo.png",
      mimeType: "image/png",
      buffer: TINY_PNG,
    });
    await page.getByRole("button", { name: "Processar" }).click();
    await expect(page.getByRole("status", { name: "Lendo a nota" }).locator("img").first()).toBeVisible();
    answer.resolve();

    const byHand = page.getByRole("button", { name: "Dividir manualmente" });
    await expect(byHand).toBeEnabled({ timeout: 20000 });
    await expect(page.getByRole("button", { name: "Criar sala de divisão" })).toBeEnabled();
    await byHand.click();

    await expect(page.getByRole("heading", { name: "Com quem?" })).toBeVisible();
    await page.getByRole("textbox", { name: "Adicionar pessoas" }).fill(`@${bob.handle}`);
    await page.getByRole("button", { name: `Adicionar ${bob.name}`, exact: true }).click();
    await page.getByRole("button", { name: "Continuar com Bob" }).click();

    await expect(page.getByRole("group", { name: "Quem consumiu Pão de queijo" }).getByRole("button", { name: "Bob" })).toBeVisible();
    await page.getByRole("button", { name: /^Mudar Padaria Sintética, .*R\$\s10,00$/ }).click();
    await expect(page.getByRole("textbox", { name: "Nome do item Pão de queijo" })).toHaveValue("Pão de queijo");
  });
});
