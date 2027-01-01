import { test, expect } from "../fixtures";
import { speakBill } from "../fake-speech";

test.describe("Voice expense", () => {
  test("transcribed speech fills the wizard through the parse route", async ({
    page,
    context,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Voice" });
    await speakBill(context, "Uber com João 25 reais", { title: "Uber", amountCents: 2500, participants: [] });

    await loginAs(alice, { navigate: false });
    await page.goto("/app/bill/new");
    await page.waitForLoadState("networkidle");

    await page.getByRole("button", { name: "Falar", exact: true }).click();

    const micButton = page.getByRole("button", { name: "Gravar conta" });
    await expect(micButton).toHaveCount(1);
    await micButton.click();

    const review = page.getByRole("region", { name: "Confira sua conta" });
    await expect(review).toBeVisible({ timeout: 10000 });
    await expect(review.getByRole("button", { name: "Nome da conta: Uber" })).toBeVisible();
    await expect(review.getByRole("button", { name: /Valor total: R\$\s?25,00/ })).toBeVisible();

    await page.getByRole("button", { name: "Confirmar" }).click();

    await expect(page.getByRole("button", { name: /^Mudar Uber, .*R\$\s25,00$/ })).toBeVisible({ timeout: 10000 });
    await page.getByRole("textbox", { name: "Adicionar pessoas" }).fill("Carla");
    await page.getByRole("button", { name: "Adicionar Carla como convidado", exact: true }).click();
    await page.getByRole("button", { name: "Continuar com Carla" }).click();
    await expect(page.getByRole("button", { name: "Salvar conta" })).toBeEnabled();
  });
});
