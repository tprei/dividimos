import { test, expect } from "../fixtures";

test.describe("Group chat", () => {
  test("delivers message between members in real time and clears input", async ({
    page,
    seed,
    loginAs,
    newSession,
    adminClient,
  }) => {
    const alice = await seed.createUser({ name: "Alice Group" });
    const bob = await seed.createUser({ name: "Bob Group" });
    const group = await seed.createGroup(alice.id, [bob.id], "Chat Test Group");

    const { context: bobContext, page: bobPage } = await newSession(bob);
    await bobPage.goto(`/app/groups/${group.id}/chat`);
    await bobPage.waitForLoadState("networkidle");

    await loginAs(alice, { navigate: false });
    await page.goto(`/app/groups/${group.id}/chat`);
    await page.waitForLoadState("networkidle");

    const input = page.getByPlaceholder("Mensagem...");
    await expect(input).toBeVisible();

    const testMessage = "E aí galera do grupo!";
    await input.fill(testMessage);
    await page.getByRole("button", { name: "Enviar mensagem" }).click();

    await expect(input).toHaveValue("");
    await expect(page.getByText(testMessage)).toBeVisible();

    // The thread renders the message optimistically, so wait for the write
    // to land before asserting what was persisted.
    await expect
      .poll(async () => {
        const { data } = await adminClient
          .from("chat_messages")
          .select("id")
          .eq("group_id", group.id)
          .eq("sender_id", alice.id);
        return data?.length ?? 0;
      }, { timeout: 10000 })
      .toBe(1);

    await expect(bobPage.getByText(testMessage)).toBeVisible({
      timeout: 10000,
    });

    await bobContext.close();
  });

  test("shows a payment and its undo as they happen when nobody has written a message", async ({
    page,
    seed,
    loginAs,
    newSession,
  }) => {
    const alice = await seed.createUser({ name: "Alice Conversa" });
    const bob = await seed.createUser({ name: "Bob Conversa" });
    const group = await seed.createGroup(alice.id, [bob.id], "Grupo Sem Mensagem");
    await seed.createExpense(group.id, alice.id, [alice.id, bob.id], { title: "Pastel", totalCents: 4702 });

    await loginAs(alice, { navigate: false });
    const { page: bobPage } = await newSession(bob);
    for (const chat of [page, bobPage]) {
      await chat.goto(`/app/groups/${group.id}/chat`);
      await expect(chat.getByText("Pastel")).toBeVisible({ timeout: 15000 });
      await chat.waitForLoadState("networkidle");
    }

    await bobPage.getByRole("button", { name: "Registrar pagamento" }).click();
    await expect(bobPage.getByTestId("group-payment-sheet").getByRole("button", { name: /^Tudo R\$\s*23,51$/ })).toHaveAttribute("aria-pressed", "true");
    await bobPage.getByTestId("group-payment-confirm").click();

    for (const chat of [page, bobPage]) {
      const card = chat.getByTestId("event-settlement-card");
      await expect(card).toHaveCount(1, { timeout: 15000 });
      await expect(card).toContainText(/R\$\s*23,51/);
      await expect(card).toContainText("Confirmado");
    }

    await bobPage.getByRole("button", { name: "Desfazer", exact: true }).click();
    await bobPage.getByRole("dialog").getByRole("button", { name: "Desfazer", exact: true }).click();

    for (const chat of [page, bobPage]) {
      await expect(chat.getByTestId("event-settlement-card").filter({ hasText: "Desfeito" }).last()).toBeVisible({ timeout: 15000 });
      await expect(chat.getByText("Confirmado")).toHaveCount(0);
      await expect(chat.getByRole("button", { name: "Desfazer", exact: true })).toHaveCount(0);
    }
  });
});

test("someone who joins later still reads the name of a person who settled up and left", async ({
  page,
  seed,
  loginAs,
}) => {
  const ana = await seed.createUser({ name: "Ana Despedida" });
  const tobias = await seed.createUser({ name: "Tobias Despedida" });
  const moacir = await seed.createUser({ name: "Moacir Despedida" });
  const group = await seed.createGroup(ana.id, [tobias.id], "Feijoada");
  await seed.createExpenseWithSettlements(group.id, ana.id, [ana.id, tobias.id], {
    title: "Feijão e carne",
    totalCents: 9000,
  });
  const { error } = await (await seed.authenticateAs(tobias.id)).rpc("leave_group", { p_group_id: group.id });
  expect(error).toBeNull();
  await seed.rotateGroup(ana.id, group.id);
  await seed.inviteMember(ana.id, group.id, moacir.id);

  await loginAs(moacir, { navigate: false });
  await page.goto(`/app/groups/${group.id}`);
  await page.getByRole("button", { name: "Aceitar" }).click();
  await page.getByRole("link", { name: /^Conversa\b/ }).click();

  const thread = page.getByTestId("chat-thread");
  await expect(thread.getByText("Tobias Despedida saiu do grupo")).toBeVisible({ timeout: 15000 });
  await expect(thread.getByText("R$ 45,00")).toBeVisible();
  await expect(thread.getByText("Alguém")).toHaveCount(0);

  await page.goto("/app/activity");
  await expect(page.getByText("Tobias Despedida pagou R$ 45,00 para Ana Despedida")).toBeVisible({ timeout: 15000 });
  await page.getByRole("button", { name: "Ver pagamento" }).click();
  await expect(page.getByTestId("settlement-detail-payer")).toHaveText("Tobias Despedida");
});

test("group chat keeps the composer reachable and receives another member's message", async ({
  page, seed, loginAs, newSession,
}) => {
  const alice = await seed.createUser({ name: "Alice Souza" });
  const bob = await seed.createUser({ name: "João Pedro Almeida" });
  const group = await seed.createGroup(alice.id, [bob.id], "Viagem de setembro");
  for (let index = 0; index < 32; index += 1) {
    await seed.sendChatMessage(group.id, index % 2 ? alice.id : bob.id, `Mensagem da viagem ${index}`);
  }
  await loginAs(alice);
  await page.setViewportSize({ width: 390, height: 450 });
  await page.goto(`/app/groups/${group.id}/chat`);
  await page.getByText("Mensagem da viagem 0", { exact: true }).scrollIntoViewIfNeeded();
  await expect(page.getByText("Mensagem da viagem 0", { exact: true })).toBeVisible();
  await page.getByText("Mensagem da viagem 31", { exact: true }).scrollIntoViewIfNeeded();
  const composer = page.getByRole("textbox", { name: "Mensagem", exact: true });
  await composer.fill("Cheguei!");
  await expect(composer).toBeInViewport();
  await page.getByRole("button", { name: "Enviar mensagem", exact: true }).click();
  await expect(page.getByRole("paragraph").filter({ hasText: /^Cheguei!$/ })).toBeVisible();
  const other = await newSession(bob);
  await other.page.goto(`/app/groups/${group.id}/chat`);
  await other.page.getByRole("textbox", { name: "Mensagem", exact: true }).fill("Já estou na entrada.");
  await other.page.getByRole("button", { name: "Enviar mensagem", exact: true }).click();
  await expect(page.getByText("Já estou na entrada.", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});