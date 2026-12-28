import { test, expect } from "../../fixtures";
import { look, proof } from "../../loop";

test("dropping the items names the total on screen", async ({ page, seed, loginAs }) => {
  await loginAs(await seed.createUser({ name: "Alice Rodízio" }), { navigate: false });
  await page.goto("/app/bill/new");
  const name = page.getByRole("textbox", { name: "Nome da conta" });
  await name.fill("Rodízio");
  await name.press("Enter");
  await page.getByRole("button", { name: "Por item", exact: true }).click();
  await page.getByRole("textbox", { name: "Nome do item novo" }).fill("Moqueca");
  await page.getByRole("textbox", { name: "Preço unitário" }).fill("100,00");
  await page.getByRole("button", { name: "Adicionar", exact: true }).click();
  await page.getByRole("textbox", { name: "Valor de Moqueca" }).fill("20,00");
  await page.getByRole("textbox", { name: "Valor de Moqueca" }).blur();
  await expect(page.getByRole("paragraph").filter({ hasText: /^Total/ })).toContainText("22,00");
  await look(page, "1-the-total-is-22");

  await page.getByRole("button", { name: "Só o total" }).click();
  const question = page.getByRole("dialog", { name: "Trocar os itens por um valor só?" });
  await expect(question).toBeVisible();
  await proof(page, "The question names the total of R$ 22,00", async () => {
    await expect(question).toContainText(/R\$\s22,00/);
  });
});
