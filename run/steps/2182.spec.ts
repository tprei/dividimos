import { test, expect } from "../../fixtures";
import { look, proof } from "../../loop";

test("who paid survives leaving the bill", async ({ page, seed, loginAs }) => {
  const alice = await seed.createUser({ name: "Alice Praia" });
  const noemia = await seed.createUser({ name: "Noêmia Praia" });
  await seed.createGroup(alice.id, [noemia.id], "Praia de julho");
  await loginAs(alice, { navigate: false });

  await page.goto("/app/bill/new");
  const name = page.getByRole("textbox", { name: "Nome da conta" });
  await name.fill("Noêmia pagou");
  await name.press("Enter");
  await page.getByRole("textbox", { name: "Valor total" }).fill("605,53");
  await page.getByRole("button", { name: "OK", exact: true }).click();
  await page.getByRole("button", { name: "Praia de julho" }).click();
  await page.getByRole("button", { name: /^Pagou/ }).click();
  await page.getByRole("list", { name: "Quem pagou" }).getByRole("button", { name: "Noêmia" }).click();
  await expect(page.getByRole("button", { name: /^Pagou.*Noêmia/ })).toBeVisible();
  await look(page, "1-noemia-paid");

  await page.getByRole("button", { name: /^Mudar Noêmia pagou,/ }).click();
  await page.getByRole("button", { name: "Por item", exact: true }).click();
  await page.getByRole("button", { name: "Fechar" }).click();
  await page.getByRole("button", { name: "Sair e guardar" }).click();
  await expect(page).toHaveURL(/\/app$/);

  await page.goto("/app/bill/new");
  await expect(page.getByRole("status", { name: "Rascunho Noêmia pagou" })).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: "Continuar", exact: true }).click();
  await page.getByRole("textbox", { name: "Nome do item novo" }).fill("Moqueca para dois");
  await page.getByRole("textbox", { name: "Preço unitário" }).fill("312,23");
  await page.getByRole("button", { name: "Adicionar", exact: true }).click();
  await page.getByRole("button", { name: "Continuar", exact: true }).click();
  await page.getByRole("button", { name: "Tudo igual pra todos" }).click();
  await expect(page.getByRole("button", { name: "Salvar conta" })).toBeEnabled();

  await page.mouse.wheel(0, -2000);
  await proof(page, "The draft still says Noêmia paid", async () => {
    await expect(page.getByRole("button", { name: /^Pagou.*Noêmia/ })).toBeVisible();
  });
});
