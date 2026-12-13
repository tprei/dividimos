import { test, expect } from "../fixtures";

test.describe("Itemized participants step", () => {
  test("asks the group once, then keeps people controls inline", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Itens" });
    const bob = await seed.createUser({ name: "Bob Itens" });
    await seed.createGroup(alice.id, [bob.id], "Grupo Itens A");
    await seed.createGroup(alice.id, [bob.id], "Grupo Itens B");

    await loginAs(alice, { navigate: false });
    await page.goto("/app/bill/new");
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: /Vários itens/ }).click();

    const title = page.getByRole("textbox", { name: "Nome da conta" });
    await title.fill("Rodízio");
    await title.press("Enter");
    await page.getByRole("button", { name: "Ontem", exact: true }).click();

    await expect(page.getByRole("heading", { name: "De qual grupo?" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Grupo Itens B/ })).toBeVisible();
    await page.getByRole("button", { name: /Grupo Itens A/ }).click();

    await expect(page.getByRole("textbox", { name: "Nome da conta" })).toHaveValue("Rodízio");
    await expect(page.getByRole("button", { name: "Data: Ontem" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Grupo: Grupo Itens A" })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Adicionar pessoas" })).toBeVisible();
    await expect(page.getByText("Escolher um grupo existente")).toHaveCount(0);
    await expect(page.getByText("Criar grupo com essas pessoas")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Bob Itens" })).toHaveAttribute("aria-pressed", "true");
  });

  test("keeps a typed new group when an itemized bill has one other person", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Viagem" });
    const bob = await seed.createUser({ name: "Bob Viagem" });

    await loginAs(alice, { navigate: false });
    await page.goto("/app/bill/new");
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: /Vários itens/ }).click();

    const title = page.getByRole("textbox", { name: "Nome da conta" });
    await title.fill("Rodízio com Bob");
    await title.press("Enter");
    await page.getByRole("button", { name: "Hoje", exact: true }).click();

    await page.getByRole("button", { name: "Grupo: Sem grupo", exact: true }).click();
    await page.getByRole("button", { name: /Novo grupo/ }).click();
    await page.getByRole("textbox", { name: "Nome do grupo" }).fill("Viagem Novo");
    await page.getByRole("button", { name: "OK", exact: true }).click();

    await expect(page.getByRole("button", { name: "Grupo: Viagem Novo" })).toBeVisible();
    await page.getByRole("textbox", { name: "Adicionar pessoas" }).fill(`@${bob.handle}`);
    await page.getByRole("button", { name: `Adicionar ${bob.name}`, exact: true }).click();
    await expect(page.getByRole("button", { name: `Remover ${bob.name}` })).toBeVisible({ timeout: 10000 });
    await page.getByRole("button", { name: "Continuar", exact: true }).click();

    await page.getByRole("textbox", { name: "Taxa de serviço (%)" }).fill("0");
    await page.getByPlaceholder("Descrição (ex: Picanha 400g)").fill("Picanha");
    await page.getByRole("textbox", { name: "Preço unitário" }).fill("100,00");
    await page.getByRole("button", { name: "Adicionar", exact: true }).click();
    await page.getByRole("button", { name: "Continuar", exact: true }).click();
    await page.getByRole("button", { name: "Dividir tudo igualmente" }).click();
    await page.getByRole("button", { name: "Continuar", exact: true }).click();
    await page.getByRole("button", { name: "Salvar conta" }).click();

    await expect(page).toHaveURL(/\/app\/bill\/[0-9a-f-]{36}/);
    await page.goto("/app/groups");
    await expect(page.getByRole("link", { name: /Viagem Novo/ })).toBeVisible({ timeout: 10000 });
  });

  test("keeps a direct conversation pick only while the bill has one other person", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Pareja" });
    const bob = await seed.createUser({ name: "Bob Pareja" });
    const carol = await seed.createUser({ name: "Carol Pareja" });

    await loginAs(alice, { navigate: false });
    await page.goto("/app/bill/new");
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: /Vários itens/ }).click();

    const title = page.getByRole("textbox", { name: "Nome da conta" });
    await title.fill("Jantar a dois");
    await title.press("Enter");
    await page.getByRole("button", { name: "Hoje", exact: true }).click();

    await page.getByRole("textbox", { name: "Adicionar pessoas" }).fill(`@${bob.handle}`);
    await page.getByRole("button", { name: `Adicionar ${bob.name}`, exact: true }).click();
    await expect(page.getByRole("button", { name: `Remover ${bob.name}` })).toBeVisible({ timeout: 10000 });

    await page.getByRole("button", { name: "Grupo: Conversa direta", exact: true }).click();
    await page.getByRole("button", { name: /^Conversa direta/ }).click();

    await expect(page.getByRole("button", { name: "Grupo: Conversa direta", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: `Remover ${bob.name}` })).toBeVisible();

    await page.getByRole("textbox", { name: "Adicionar pessoas" }).fill(`@${carol.handle}`);
    await page.getByRole("button", { name: `Adicionar ${carol.name}`, exact: true }).click();
    await expect(page.getByRole("button", { name: `Remover ${carol.name}` })).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole("button", { name: "Grupo: Sem grupo", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Continuar", exact: true }).click();
    await page.getByRole("textbox", { name: "Taxa de serviço (%)" }).fill("0");
    await page.getByPlaceholder("Descrição (ex: Picanha 400g)").fill("Picanha");
    await page.getByRole("textbox", { name: "Preço unitário" }).fill("100,00");
    await page.getByRole("button", { name: "Adicionar", exact: true }).click();
    await page.getByRole("button", { name: "Continuar", exact: true }).click();
    await page.getByRole("button", { name: "Dividir tudo igualmente" }).click();
    await page.getByRole("button", { name: "Continuar", exact: true }).click();
    await page.getByRole("button", { name: "Salvar conta" }).click();

    await expect(page).toHaveURL(/\/app\/bill\/[0-9a-f-]{36}/);
    await page.goto("/app/groups");
    await expect(page.getByRole("link", { name: /Carol/ })).toBeVisible({ timeout: 10000 });
  });
});
