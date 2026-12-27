import type { Page } from "@playwright/test";
import { test, expect } from "../fixtures";

async function typeOneItem(page: Page, title: string) {
  await page.goto("/app/bill/new");
  await page.getByRole("button", { name: "Por item" }).click();
  await page.getByRole("textbox", { name: "Nome da conta" }).fill(title);
  await page.getByRole("textbox", { name: "Nome do item novo" }).fill("Picanha");
  await page.getByRole("textbox", { name: "Preço unitário" }).fill("100,00");
  await page.getByRole("button", { name: "Adicionar", exact: true }).click();
}

async function listOneItem(page: Page, title: string) {
  await typeOneItem(page, title);
  await page.getByRole("textbox", { name: "Taxa de serviço (%)" }).fill("0");
  await page.getByRole("button", { name: "Continuar", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Com quem?" })).toBeVisible();
}

async function addByHandle(page: Page, person: { handle: string; name: string }) {
  await page.getByRole("textbox", { name: "Adicionar pessoas" }).fill(`@${person.handle}`);
  await page.getByRole("button", { name: `Adicionar ${person.name}`, exact: true }).click();
}

const tile = (page: Page, name: string) =>
  page.getByRole("list", { name: "Pessoas" }).getByRole("button", { name, exact: true });

async function splitEverythingAndSave(page: Page) {
  await page.getByRole("button", { name: "Tudo igual pra todos" }).click();
  await page.getByRole("button", { name: "Salvar conta" }).click();
  await expect(page).toHaveURL(/\/app\/bill\/[0-9a-f-]{36}/, { timeout: 15000 });
}

test.describe("Itemized bill, with whom", () => {
  test("one tap on a group answers who, and the items are handed out next", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Itens" });
    const bob = await seed.createUser({ name: "Bob Itens" });
    await seed.createGroup(alice.id, [bob.id], "Grupo Itens A");
    await seed.createGroup(alice.id, [bob.id], "Grupo Itens B");

    await loginAs(alice, { navigate: false });
    await listOneItem(page, "Rodízio");

    await expect(page.getByRole("button", { name: "Grupo Itens B" })).toBeVisible();
    await page.getByRole("button", { name: "Grupo Itens A" }).click();

    await expect(page.getByRole("button", { name: /^Mudar Rodízio, .*R\$\s100,00$/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Com.*Grupo Itens A/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Salvar conta" })).toBeDisabled();
    await expect(page.getByText("Falta dizer de quem é 1 item.")).toBeVisible();
    const consumers = page.getByRole("group", { name: "Quem consumiu Picanha" });
    await consumers.getByRole("button", { name: "Bob" }).click();
    await expect(consumers.getByRole("button", { name: /^Bob: 100%/ })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "Salvar conta" })).toBeEnabled();
  });

  test("a service fee over 100% waits to be corrected before the bill goes on", async ({
    page,
    seed,
    loginAs,
  }) => {
    const dalva = await seed.createUser({ name: "Dalva Taxa" });
    const breno = await seed.createUser({ name: "Breno Taxa" });
    const group = await seed.createGroup(dalva.id, [breno.id], "Grupo Taxa");

    await loginAs(dalva, { navigate: false });
    await typeOneItem(page, "Barraca");
    const fee = page.getByRole("textbox", { name: "Taxa de serviço (%)" });
    await fee.fill("");
    await fee.pressSequentially("1000");
    await expect(page.getByText("Use um número de 0 a 100.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Continuar", exact: true })).toBeDisabled();

    await fee.fill("10");
    await page.getByRole("button", { name: "Continuar", exact: true }).click();
    await page.getByRole("button", { name: "Grupo Taxa" }).click();
    await expect(page.getByRole("button", { name: /^Mudar Barraca, .*R\$\s110,00$/ })).toBeVisible();
    await splitEverythingAndSave(page);

    expect(await seed.getBalances(dalva.id, group.id)).toContainEqual(
      expect.objectContaining({ participantId: dalva.id, netCents: 5500 }),
    );
  });

  test("keeps a typed new group when an itemized bill has one other person", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Viagem" });
    const bob = await seed.createUser({ name: "Bob Viagem" });

    await loginAs(alice, { navigate: false });
    await listOneItem(page, "Rodízio com Bob");

    await addByHandle(page, bob);
    await expect(tile(page, "Bob")).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Criar um novo grupo" }).click();
    await page.getByRole("textbox", { name: "Nome do grupo" }).fill("Viagem Novo");
    await page.getByRole("button", { name: "Continuar com Bob" }).click();
    await splitEverythingAndSave(page);

    await page.goto("/app/groups");
    await expect(page.getByRole("link", { name: /Viagem Novo/ })).toBeVisible({ timeout: 10000 });
  });

  test("turns a conversation into a group as soon as a second person comes in", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Pareja" });
    const bob = await seed.createUser({ name: "Bob Pareja" });
    const carol = await seed.createUser({ name: "Carol Pareja" });

    await loginAs(alice, { navigate: false });
    await listOneItem(page, "Jantar a três");

    await addByHandle(page, bob);
    await page.getByRole("button", { name: "Continuar com Bob" }).click();
    const company = page.getByRole("button", { name: /^Com/ });
    await expect(company).toContainText("Bob");
    await expect(company).not.toContainText("grupo novo");

    await company.click();
    await page.getByRole("button", { name: "Outra pessoa" }).click();
    await addByHandle(page, carol);
    await page.getByRole("button", { name: "Continuar com Bob e Carol" }).click();
    await expect(company).toContainText("grupo novo");
    await splitEverythingAndSave(page);

    await page.goto("/app/groups");
    await expect(page.getByRole("link", { name: /Carol/ })).toBeVisible({ timeout: 10000 });
  });
});
