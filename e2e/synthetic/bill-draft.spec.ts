import type { Page } from "@playwright/test";
import { test, expect } from "../fixtures";

async function answerWhat(page: Page, title: string, amount: string) {
  await page.goto("/app/bill/new");
  const name = page.getByRole("textbox", { name: "Nome da conta" });
  await name.fill(title);
  await name.press("Enter");
  const total = page.getByRole("textbox", { name: "Valor total" });
  await expect(total).toBeFocused();
  await total.fill(amount);
  await page.getByRole("button", { name: "OK", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Com quem?" })).toBeVisible();
}

async function addGuest(page: Page, name: string) {
  await page.getByRole("textbox", { name: "Adicionar pessoas" }).fill(name);
  await page.getByRole("button", { name: `Adicionar ${name} como convidado`, exact: true }).click();
}

async function leaveKeeping(page: Page) {
  await page.getByRole("button", { name: "Fechar" }).click();
  await page.getByRole("button", { name: "Sair e guardar" }).click();
  await expect(page).toHaveURL(/\/app$/);
}

const banner = (page: Page, title: string) => page.getByRole("status", { name: `Rascunho ${title}` });

test.describe("Bill draft", () => {
  test("resumes a named draft with its values after leaving the wizard", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Draft" });
    await loginAs(alice);

    await answerWhat(page, "Aluguel da praia", "360,50");
    await addGuest(page, "Bia");
    await page.getByRole("button", { name: "Continuar com Bia" }).click();
    await expect(page.getByRole("button", { name: "Salvar conta" })).toBeEnabled();

    await leaveKeeping(page);
    await page.goto("/app/groups");
    await expect(page).toHaveURL(/\/app\/groups$/);

    await page.goto("/app/bill/new");
    await expect(banner(page, "Aluguel da praia")).toContainText(/R\$\s360,50/, { timeout: 10000 });
    await page.getByRole("button", { name: "Continuar", exact: true }).click();

    await expect(page.getByRole("button", { name: /^Mudar Aluguel da praia, .*R\$\s360,50$/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Com.*Bia/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Salvar conta" })).toBeEnabled();
  });

  test("discarding the draft resets the wizard", async ({ page, seed, loginAs }) => {
    const alice = await seed.createUser({ name: "Alice Discard" });
    await loginAs(alice);

    await page.goto("/app/bill/new");
    await page.getByRole("textbox", { name: "Nome da conta" }).fill("Cinema sábado");
    await leaveKeeping(page);

    await page.goto("/app/bill/new");
    await expect(banner(page, "Cinema sábado")).toBeVisible({ timeout: 10000 });
    await expect(banner(page, "Cinema sábado")).not.toContainText("R$");
    await page.getByRole("button", { name: "Descartar" }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Descartar o rascunho?")).toBeVisible();
    await dialog.getByRole("button", { name: "Descartar rascunho" }).click();

    await expect(banner(page, "Cinema sábado")).toBeHidden();
    await expect(page.getByRole("textbox", { name: "Nome da conta" })).toHaveValue("");

    await page.getByRole("button", { name: "Fechar" }).click();
    await expect(page).toHaveURL(/\/app$/);
    await page.goto("/app/bill/new");
    await expect(page.getByRole("textbox", { name: "Nome da conta" })).toHaveValue("");
    await expect(page.getByRole("button", { name: "Continuar", exact: true })).toBeHidden({ timeout: 10000 });
  });

  test("resumes a draft after a hard reload / PWA cold start", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Reload Draft" });
    await loginAs(alice);

    await answerWhat(page, "Aluguel da praia", "360,50");
    await addGuest(page, "Bia");
    await expect(page.getByRole("button", { name: "Continuar com Bia" })).toBeVisible();

    await page.reload();

    await expect(banner(page, "Aluguel da praia")).toContainText(/R\$\s360,50/, { timeout: 10000 });
    await page.getByRole("button", { name: "Continuar", exact: true }).click();
    await expect(page.getByRole("button", { name: /^Com.*Bia/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Salvar conta" })).toBeEnabled();
  });

  test("keeping the draft in the discard dialog leaves it in place", async ({ page, seed, loginAs }) => {
    const alice = await seed.createUser({ name: "Alice Manter Rascunho" });
    await loginAs(alice);

    await page.goto("/app/bill/new");
    await page.getByRole("textbox", { name: "Nome da conta" }).fill("Cinema");
    await leaveKeeping(page);
    await page.goto("/app/bill/new");

    await expect(banner(page, "Cinema")).toBeVisible({ timeout: 10000 });
    await page.getByRole("button", { name: "Descartar", exact: true }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Descartar o rascunho?")).toBeVisible();
    await dialog.getByRole("button", { name: "Manter rascunho" }).click();

    await expect(dialog).toBeHidden();
    await expect(banner(page, "Cinema")).toBeVisible();
  });

  test("typing another bill over a draft asks before replacing it", async ({ page, seed, loginAs }) => {
    const alice = await seed.createUser({ name: "Alice Outra Conta" });
    await loginAs(alice);

    await page.goto("/app/bill/new");
    await page.getByRole("textbox", { name: "Nome da conta" }).fill("Cinema");
    await leaveKeeping(page);

    await page.goto("/app/bill/new");
    await expect(banner(page, "Cinema")).toBeVisible({ timeout: 10000 });
    await page.getByRole("textbox", { name: "Nome da conta" }).fill("Uber");
    await page.getByRole("textbox", { name: "Valor total" }).fill("20,00");
    await page.getByRole("button", { name: "OK", exact: true }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Começar outra conta?");
    await dialog.getByRole("button", { name: "Manter rascunho" }).click();
    await expect(banner(page, "Cinema")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Nome da conta" })).toHaveValue("Uber");

    await page.getByRole("button", { name: "OK", exact: true }).click();
    await dialog.getByRole("button", { name: "Descartar rascunho" }).click();
    await expect(page.getByRole("button", { name: /^Mudar Uber/ })).toBeVisible();
  });

  test("a resumed draft keeps its edited title and value after a reload", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Edita Rascunho" });
    await loginAs(alice);

    await answerWhat(page, "Pizza de sexta", "80,00");
    await addGuest(page, "Carla");
    await leaveKeeping(page);
    await page.goto("/app/bill/new");
    await expect(banner(page, "Pizza de sexta")).toBeVisible({ timeout: 10000 });
    await page.getByRole("button", { name: "Continuar", exact: true }).click();

    await page.getByRole("button", { name: /^Mudar Pizza de sexta/ }).click();
    await page.getByRole("textbox", { name: "Nome da conta" }).fill("Pizza de sábado");
    await expect(page.getByRole("textbox", { name: "Valor total" })).toHaveValue("80,00");
    await page.getByRole("textbox", { name: "Valor total" }).fill("95,00");

    await page.reload();
    await expect(banner(page, "Pizza de sábado")).toContainText(/R\$\s95,00/, { timeout: 10000 });
    await page.getByRole("button", { name: "Continuar", exact: true }).click();
    await expect(page.getByRole("button", { name: /^Mudar Pizza de sábado, .*R\$\s95,00$/ })).toBeVisible();
  });

  test("a draft with a new group keeps its group and people after leaving", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Grupo Rascunho" });
    await loginAs(alice);

    await answerWhat(page, "Conta do grupo", "120,00");
    await addGuest(page, "Bia");
    await page.getByRole("button", { name: "Novo grupo" }).click();
    await page.getByRole("textbox", { name: "Nome do grupo", exact: true }).fill("Jantar de amigos");
    await leaveKeeping(page);
    await page.goto("/app/bill/new");

    await expect(banner(page, "Conta do grupo")).toBeVisible({ timeout: 10000 });
    await page.getByRole("button", { name: "Continuar", exact: true }).click();

    const company = page.getByRole("button", { name: /^Com.*Jantar de amigos/ });
    await expect(company).toContainText("grupo novo com Bia");
    await expect(page.getByRole("button", { name: "Salvar conta" })).toBeEnabled();
    await company.click();
    await expect(page.getByRole("textbox", { name: "Nome do grupo", exact: true })).toHaveValue("Jantar de amigos");
    await expect(page.getByRole("button", { name: "Bia", exact: true })).toHaveAttribute("aria-pressed", "true");
  });
});
