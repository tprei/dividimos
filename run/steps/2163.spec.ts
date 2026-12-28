import { test, expect } from "../../fixtures";
import { look, proof } from "../../loop";

test("a charge opened in the full bill keeps its amount", async ({ page, seed, loginAs }) => {
  const nara = await seed.createUser({ name: "Nara Inteira" });
  const tome = await seed.createUser({ name: "Tomé Inteiro" });
  const dm = await seed.createDmGroup(nara, tome);
  await loginAs(nara, { navigate: false });
  await page.goto(`/app/conversations/${tome.id}`);
  await page.waitForLoadState("networkidle");

  await page.getByRole("button", { name: "Adicionar", exact: true }).click();
  await page.getByRole("button", { name: "Nova cobrança", exact: true }).click();
  const charge = page.getByTestId("quick-charge-sheet");
  await charge.getByTestId("quick-charge-amount").fill("121,93");
  await look(page, "1-charge");
  await charge.getByRole("button", { name: "Mais opções", exact: true }).click();
  await expect(page.getByRole("button", { name: "Salvar conta" })).toBeEnabled({ timeout: 15_000 });
  await look(page, "2-full-bill");
  await page.getByRole("button", { name: "Salvar conta" }).click();
  await expect(page).toHaveURL(/\/app\/bill\/[0-9a-f-]{8,}/i, { timeout: 15_000 });
  await page.waitForLoadState("networkidle");

  await proof(page, "Tomé owes the whole R$ 121,93", async () => {
    expect(await seed.getBalances(nara.id, dm.id)).toContainEqual(
      expect.objectContaining({ participantId: nara.id, netCents: 12193 }),
    );
  });
  await page.goto(`/app/conversations/${tome.id}`);
  await page.waitForLoadState("networkidle");
});
