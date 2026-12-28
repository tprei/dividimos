import type { Page } from "@playwright/test";
import { test, expect } from "../../fixtures";
import { look } from "../../loop";

async function start(page: Page) {
  await page.goto("/app/bill/new");
  const name = page.getByRole("textbox", { name: "Nome da conta" });
  await name.fill("Rodízio");
  await name.press("Enter");
  await page.getByRole("button", { name: "Por item", exact: true }).click();
  await page.getByRole("textbox", { name: "Nome do item novo" }).fill("Moqueca");
  await page.getByRole("textbox", { name: "Preço unitário" }).fill("100,00");
  await page.getByRole("button", { name: "Adicionar", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Valor de Moqueca" })).toBeVisible();
}

async function leaveAndComeBack(page: Page) {
  await page.getByRole("button", { name: "Fechar", exact: true }).click();
  await page.getByRole("button", { name: "Sair e guardar" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await page.getByRole("navigation").getByRole("link", { name: "Nova conta" }).click();
  await expect(page.getByRole("status", { name: "Rascunho Rodízio" })).toBeVisible({ timeout: 10_000 });
}

test("the banner after the price changed", async ({ page, seed, loginAs }) => {
  await loginAs(await seed.createUser({ name: "Alice Rodízio" }), { navigate: false });
  await start(page);
  await leaveAndComeBack(page);
  await look(page, "1-banner-110");
  await page.getByRole("button", { name: "Continuar", exact: true }).click();
  await expect(page.getByRole("status", { name: "Rascunho Rodízio" })).toHaveCount(0);
  await look(page, "2-resumed");
  const back = page.getByRole("button", { name: "Voltar", exact: true });
  await back.click();
  await look(page, "3-back-to-the-items");
  await page.getByRole("textbox", { name: "Valor de Moqueca" }).fill("50,00");
  await look(page, "4-price-now-50");
  await leaveAndComeBack(page);
  await look(page, "5-banner-should-be-55");
});

test("the banner after the fee changed", async ({ page, seed, loginAs }) => {
  await loginAs(await seed.createUser({ name: "Alice Rodízio" }), { navigate: false });
  await start(page);
  await page.getByRole("textbox", { name: "Taxa de serviço (%)" }).fill("0");
  await leaveAndComeBack(page);
  await look(page, "1-banner-should-be-100");
  await page.goBack();
  await expect(page).toHaveURL(/\/app$/);
  await page.goForward();
  await expect(page.getByRole("status", { name: "Rascunho Rodízio" })).toBeVisible({ timeout: 10_000 });
  await look(page, "2-banner-after-browser-back-and-forward");
});

test("the question about dropping the items", async ({ page, seed, loginAs }) => {
  await loginAs(await seed.createUser({ name: "Alice Rodízio" }), { navigate: false });
  await start(page);
  await page.getByRole("textbox", { name: "Valor de Moqueca" }).fill("20,00");
  await look(page, "1-total-should-be-22");
  await page.getByRole("button", { name: "Só o total" }).click();
  await expect(page.getByRole("heading", { name: "Trocar os itens por um valor só?" })).toBeVisible();
  await look(page, "2-question");
  await page.getByRole("button", { name: "Trocar", exact: true }).click();
  await look(page, "3-after-trocar");
});
