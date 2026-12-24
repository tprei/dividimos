import { test, expect } from "../fixtures";

test.describe("Bill draft", () => {
  test("a new bill starts empty after an edit was left open", async ({ page, seed, loginAs }) => {
    const alice = await seed.createUser({ name: "Alice Edita" });
    const bob = await seed.createUser({ name: "Bob Divide" });
    const group = await seed.createGroup(alice.id, [bob.id], "Quadra de quinta");
    const recorded = await seed.createExpense(group.id, alice.id, [alice.id], {
      title: "Aluguel da quadra",
      totalCents: 9000,
      expenseType: "single_amount",
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "user", userId: bob.id },
        { kind: "guest", guestId: null, displayName: "Zeca" },
      ],
      shares: [3000, 3000, 3000],
      payers: [{ participantIndex: 0, amountCents: 9000 }],
    });
    await loginAs(alice, { navigate: false });

    await page.goto(`/app/bill/${recorded.id}`);
    await page.getByRole("button", { name: "Editar conta" }).click();
    await expect(page.getByLabel("Nome da conta")).toHaveValue("Aluguel da quadra");
    await page.getByRole("button", { name: "Fechar" }).click();
    await page.getByRole("button", { name: "Sair e guardar" }).click();
    await expect(page).toHaveURL(new RegExp(`/app/bill/${recorded.id}$`));

    await page.goto(`/app/bill/new?groupId=${group.id}`);
    await page.getByRole("button", { name: /Valor único/ }).click();
    await expect(page.getByRole("heading", { name: "Descartar a edição de «Aluguel da quadra»?" })).toBeVisible();
    await page.getByRole("button", { name: "Descartar rascunho" }).click();

    const title = page.getByLabel("Nome da conta");
    await expect(title).toHaveValue("");
    await title.fill("Água de coco");
    await title.press("Enter");
    await page.getByRole("button", { name: "Pular" }).click();
    await expect(page.getByRole("button", { name: "Bob Divide" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Remover Zeca" })).toHaveCount(0);
    await page.getByRole("button", { name: "Continuar", exact: true }).click();
    await page.getByLabel("Valor total").fill("20,00");
    await page.getByRole("button", { name: "Continuar", exact: true }).click();
    await page.getByRole("button", { name: "Salvar conta" }).click();
    await expect(page).toHaveURL(/\/app\/bill\/(?!new)[0-9a-f-]{36}$/, { timeout: 15000 });

    const created = await seed.getExpense(alice.id, page.url().split("/").pop() ?? "");
    expect(created.current).toMatchObject({ title: "Água de coco", totalCents: 2000 });
    expect(created.participants.map(({ kind, shareCents }) => ({ kind, shareCents }))).toEqual([
      { kind: "user", shareCents: 1000 },
      { kind: "user", shareCents: 1000 },
    ]);
    const untouched = await seed.getExpense(alice.id, recorded.id);
    expect(untouched.current).toMatchObject({ versionNo: 1, title: "Aluguel da quadra", totalCents: 9000 });
  });

  test("resumes a named draft with its values after leaving the wizard", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Draft" });
    await loginAs(alice);

    await page.goto("/app/bill/new");
    await page.getByRole("button", { name: /Valor único/ }).click();

    const titleInput = page.getByLabel("Nome da conta");
    await expect(titleInput).toBeVisible();
    await titleInput.fill("Aluguel da praia");
    await titleInput.press("Enter");
    await page.getByRole("button", { name: "Pular" }).click();
    const people = page.getByRole("textbox", { name: "Adicionar pessoas" });
    await people.fill("Bia");
    await page.getByRole("button", { name: "Adicionar Bia como convidado", exact: true }).click();
    await page.getByRole("button", { name: "Continuar", exact: true }).click();
    await page.getByLabel("Valor total").fill("360,50");

    await page.getByRole("button", { name: "Fechar" }).click();
    await page.getByRole("button", { name: "Sair e guardar" }).click();
    await expect(page).toHaveURL(/\/app$/);
    await page.goto("/app/groups");
    await expect(page).toHaveURL(/\/app\/groups$/);

    await page.goto("/app/bill/new");

    const banner = page.getByRole("status").filter({ hasText: "Aluguel da praia" });
    await expect(banner).toContainText("Aluguel da praia", { timeout: 10000 });
    await expect(page.getByText("R$ 360,50")).toBeVisible();

    await page.getByRole("button", { name: "Continuar" }).click();

    await expect(page.getByLabel("Nome da conta")).toHaveValue("Aluguel da praia");
    await page.getByRole("button", { name: "Continuar", exact: true }).click();
    await expect(page.getByLabel("Valor total")).toHaveValue("360,50");
  });

  test("discarding the draft resets the wizard", async ({ page, seed, loginAs }) => {
    const alice = await seed.createUser({ name: "Alice Discard" });
    await loginAs(alice);

    await page.goto("/app/bill/new");
    await page.getByRole("button", { name: /Valor único/ }).click();

    await page.getByLabel("Nome da conta").fill("Cinema sábado");

    await page.getByRole("button", { name: "Fechar" }).click();
    await page.getByRole("button", { name: "Sair e guardar" }).click();
    await expect(page).toHaveURL(/\/app$/);
    await page.goto("/app/bill/new");

    await expect(page.getByRole("status").filter({ hasText: "Cinema sábado" })).toBeVisible({ timeout: 10000 });
    await page.getByRole("button", { name: "Descartar" }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Descartar o rascunho?")).toBeVisible();
    await dialog.getByRole("button", { name: "Descartar rascunho" }).click();

    await expect(page.getByRole("button", { name: /Valor único/ })).toBeVisible();

    await page.getByRole("button", { name: "Fechar" }).click();
    await expect(page).toHaveURL(/\/app$/);
    await page.goto("/app/bill/new");
    await expect(page.getByRole("button", { name: "Continuar", exact: true })).toBeHidden({ timeout: 10000 });
    await expect(page.getByRole("button", { name: /Valor único/ })).toBeVisible();
  });

  test("resumes a draft after a hard reload / PWA cold start", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Reload Draft" });
    await loginAs(alice);

    await page.goto("/app/bill/new");
    await page.getByRole("button", { name: /Valor único/ }).click();

    const titleInput = page.getByLabel("Nome da conta");
    await expect(titleInput).toBeVisible();
    await titleInput.fill("Aluguel da praia");
    await titleInput.press("Enter");
    await page.getByRole("button", { name: "Pular" }).click();
    const people = page.getByRole("textbox", { name: "Adicionar pessoas" });
    await people.fill("Bia");
    await page.getByRole("button", { name: "Adicionar Bia como convidado", exact: true }).click();
    await page.getByRole("button", { name: "Continuar", exact: true }).click();
    await page.getByLabel("Valor total").fill("360,50");

    await page.reload();

    await page.goto("/app/bill/new");

    const banner = page.getByRole("status").filter({ hasText: "Aluguel da praia" });
    await expect(banner).toContainText("Aluguel da praia", { timeout: 10000 });
    await expect(page.getByText("R$ 360,50")).toBeVisible();

    await page.getByRole("button", { name: "Continuar" }).click();

    await expect(page.getByLabel("Nome da conta")).toHaveValue("Aluguel da praia");
    await page.getByRole("button", { name: "Continuar", exact: true }).click();
    await expect(page.getByLabel("Valor total")).toHaveValue("360,50");
  });

  test("keeping the draft in the discard dialog leaves it in place", async ({ page, seed, loginAs }) => {
    const alice = await seed.createUser({ name: "Alice Manter Rascunho" });
    await loginAs(alice);

    await page.goto("/app/bill/new");
    await page.getByRole("button", { name: /Valor único/ }).click();
    await page.getByLabel("Nome da conta").fill("Cinema");
    await page.getByRole("button", { name: "Fechar" }).click();
    await page.getByRole("button", { name: "Sair e guardar" }).click();
    await expect(page).toHaveURL(/\/app$/);
    await page.goto("/app/bill/new");

    await expect(page.getByRole("status").filter({ hasText: "Cinema" })).toBeVisible({ timeout: 10000 });
    await page.getByRole("button", { name: "Descartar", exact: true }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Descartar o rascunho?")).toBeVisible();
    await dialog.getByRole("button", { name: "Manter rascunho" }).click();

    await expect(dialog).toBeHidden();
    await expect(page.getByRole("status").filter({ hasText: "Cinema" })).toBeVisible();
  });

  test("a resumed draft keeps its edited title and value after a reload", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Edita Rascunho" });
    await loginAs(alice);

    await page.goto("/app/bill/new");
    await page.getByRole("button", { name: /Valor único/ }).click();
    const titleInput = page.getByLabel("Nome da conta");
    await titleInput.fill("Pizza de sexta");
    await titleInput.press("Enter");
    await page.getByRole("button", { name: "Pular" }).click();
    const people = page.getByRole("textbox", { name: "Adicionar pessoas" });
    await people.fill("Carla");
    await page.getByRole("button", { name: "Adicionar Carla como convidado", exact: true }).click();
    await page.getByRole("button", { name: "Continuar", exact: true }).click();
    await page.getByLabel("Valor total").fill("80,00");
    await page.getByRole("button", { name: "Fechar" }).click();
    await page.getByRole("button", { name: "Sair e guardar" }).click();
    await expect(page).toHaveURL(/\/app$/);
    await page.goto("/app/bill/new");

    const banner = page.getByRole("status").filter({ hasText: "Pizza de sexta" });
    await expect(banner).toContainText("Pizza de sexta", { timeout: 10000 });
    await page.getByRole("button", { name: "Continuar" }).click();

    await page.getByLabel("Nome da conta").fill("Pizza de sábado");
    await page.getByRole("button", { name: "Continuar", exact: true }).click();
    await expect(page.getByLabel("Valor total")).toHaveValue("80,00");

    await page.reload();
    await page.goto("/app/bill/new");
    await page.getByRole("button", { name: "Continuar" }).click();
    await expect(page.getByLabel("Nome da conta")).toHaveValue("Pizza de sábado");
  });

  test("a draft with a new group keeps its group and people after leaving", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Grupo Rascunho" });
    await loginAs(alice);

    await page.goto("/app/bill/new");
    await page.getByRole("button", { name: /Valor único/ }).click();
    await page.getByLabel("Nome da conta").fill("Conta do grupo");
    await page.getByLabel("Nome da conta").press("Enter");
    await page.getByRole("button", { name: "Pular" }).click();
    await page.getByRole("button", { name: /^Grupo:/ }).click();
    await page.getByRole("button", { name: /Novo grupo/ }).click();
    await page.getByRole("textbox", { name: "Nome do grupo", exact: true }).fill("Jantar de amigos");
    await page.getByRole("button", { name: "OK", exact: true }).click();
    await page.getByRole("textbox", { name: "Adicionar pessoas" }).fill("Bia");
    await page.getByRole("button", { name: "Adicionar Bia como convidado", exact: true }).click();
    await page.getByRole("button", { name: "Fechar" }).click();
    await page.getByRole("button", { name: "Sair e guardar" }).click();
    await expect(page).toHaveURL(/\/app$/);
    await page.goto("/app/bill/new");

    const banner = page.getByRole("status").filter({ hasText: "Conta do grupo" });
    await expect(banner).toContainText("Conta do grupo", { timeout: 10000 });
    await page.getByRole("button", { name: "Continuar" }).click();

    await expect(page.getByLabel("Nome da conta")).toHaveValue("Conta do grupo");
    await expect(page.getByRole("button", { name: "Grupo: Jantar de amigos" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Remover Bia" })).toBeVisible();
    const continueButton = page.getByRole("button", { name: "Continuar", exact: true });
    await expect(continueButton).toBeEnabled();
    await continueButton.click();
    await expect(page.getByLabel("Valor total")).toBeVisible();
  });
});
