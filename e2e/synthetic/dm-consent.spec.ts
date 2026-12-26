import { test, expect } from "../fixtures";

test.describe("DM consent", () => {
  test("initiator sees an awaiting-acceptance conversation without payment affordances", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Consent" });
    const bob = await seed.createUser({ name: "Bob Consent" });
    await seed.createGroup(alice.id, [bob.id], "Grupo em comum");

    await loginAs(alice, { navigate: false });
    await page.goto(`/app/conversations/${bob.id}`);
    await page.waitForLoadState("networkidle");

    await expect(page.getByText(bob.name, { exact: true })).toBeVisible();

    await expect(
      page.getByText(`Aguardando @${bob.handle} aceitar o convite`),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Cobrar", exact: true }),
    ).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Adicionar", exact: true })).toHaveCount(0);
  });

  test("invitee sees only the invitation, never messages or money", async ({
    newSession,
    seed,
  }) => {
    const alice = await seed.createUser({ name: "Alice Convite" });
    const bob = await seed.createUser({ name: "Bob Convite" });

    const dm = await seed.createDmGroup(alice, bob, {
      autoAcceptCounterparty: false,
    });
    await seed.sendChatMessage(dm.id, alice.id, "conteúdo privado antes do aceite");

    const { context: bobContext, page: bobPage } = await newSession(bob);

    await bobPage.goto("/app/conversations");
    await expect(
      bobPage.getByRole("link", { name: new RegExp(alice.name) }),
    ).toBeVisible();

    await bobPage.getByTestId("conversation-row-dm").click();

    await expect(
      bobPage.getByText(`@${alice.handle} quer conversar com você.`),
    ).toBeVisible();

    await expect(bobPage.getByText("conteúdo privado antes do aceite")).toHaveCount(0);
    await expect(bobPage.getByTestId("chat-input")).toHaveCount(0);
    await expect(bobPage.getByRole("button", { name: "Cobrar", exact: true })).toHaveCount(
      0,
    );

    await bobContext.close();
  });

  test("accepting makes the conversation usable for both sides", async ({
    page,
    newSession,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Aceite" });
    const bob = await seed.createUser({ name: "Bob Aceite" });

    await seed.createDmGroup(alice, bob, { autoAcceptCounterparty: false });

    await loginAs(alice, { navigate: false });
    await page.goto(`/app/conversations/${bob.id}`);
    await page.waitForLoadState("networkidle");

    const banner = page.getByText(`Aguardando @${bob.handle} aceitar o convite`);
    await expect(banner).toBeVisible();
    await expect(page.getByTestId("chat-input")).toHaveCount(0);

    const { context: bobContext, page: bobPage } = await newSession(bob);

    await bobPage.goto("/app/conversations");
    await bobPage.getByTestId("conversation-row-dm").click();

    await bobPage.getByRole("button", { name: "Aceitar" }).click();

    await expect(bobPage.getByTestId("chat-input")).toBeVisible({ timeout: 10000 });

    await expect(banner).toBeHidden({ timeout: 10000 });
    await expect(page.getByTestId("chat-input")).toBeVisible({ timeout: 10000 });

    await bobContext.close();
  });

  test("declining tells the friend who is waiting on the conversation", async ({ page, seed, loginAs }) => {
    const alice = await seed.createUser({ name: "Alice Espera" });
    const bob = await seed.createUser({ name: "Bob Espera" });
    const dm = await seed.createDmGroup(alice, bob, { autoAcceptCounterparty: false });

    await loginAs(alice, { navigate: false });
    await page.goto(`/app/conversations/${bob.id}`);
    await page.waitForLoadState("networkidle");
    await expect(page.getByText(`Aguardando @${bob.handle} aceitar o convite`)).toBeVisible();

    const bobClient = await seed.authenticateAs(bob.id);
    const { error } = await bobClient.rpc("decline_invitation", { p_group_id: dm.id });
    if (error) throw new Error(error.message);

    await expect(page.getByRole("heading", { name: "Essa conversa não está disponível" })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Essa pessoa não está aceitando conversas suas.")).toBeVisible();
    await page.getByRole("button", { name: "Ver suas conversas" }).click();
    await expect(page).toHaveURL(/\/app\/conversations$/);
  });

  test("declining removes the conversation from the invitee's list", async ({
    newSession,
    seed,
  }) => {
    const alice = await seed.createUser({ name: "Alice Recusa" });
    const bob = await seed.createUser({ name: "Bob Recusa" });

    await seed.createDmGroup(alice, bob, { autoAcceptCounterparty: false });

    const { context: bobContext, page: bobPage } = await newSession(bob);

    await bobPage.goto("/app/conversations");
    await bobPage.getByTestId("conversation-row-dm").click();
    await expect(bobPage.getByText("quer conversar com você")).toBeVisible();

    await bobPage.getByRole("button", { name: "Recusar" }).click();
    await bobPage
      .getByRole("alertdialog", { name: "Recusar a conversa com Alice Recusa?" })
      .getByRole("button", { name: "Recusar convite" })
      .click();

    await expect(bobPage).toHaveURL(/\/app\/conversations$/);

    await bobPage.reload();
    await expect(
      bobPage.getByRole("heading", { name: "Nenhuma conversa" }),
    ).toBeVisible();
    await expect(bobPage.getByTestId("conversation-row-dm")).toHaveCount(0);

    await bobContext.close();
  });

  test("opens the selected closed conversation even after the pair starts a new one", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Histórico" });
    const bob = await seed.createUser({ name: "Bob Histórico" });
    const closed = await seed.createDmGroup(alice, bob, { autoAcceptCounterparty: false });
    await seed.createExpense(closed.id, alice.id, [alice.id, bob.id], {
      title: "Conta da conversa anterior",
      totalCents: 4000,
      expenseType: "single_amount",
    });
    const bobClient = await seed.authenticateAs(bob.id);
    const { error } = await bobClient.rpc("decline_invitation", { p_group_id: closed.id });
    if (error) throw new Error(error.message);
    await seed.createDmGroup(bob, alice);

    await loginAs(alice, { navigate: false });
    await page.goto("/app/conversations");

    const activePath = `/app/conversations/${bob.id}`;
    const closedPath = `${activePath}?groupId=${closed.id}`;
    const closedRow = page.locator(`a[href="${closedPath}"]`);
    const activeRow = page.locator(`a[href="${activePath}"]`);
    await expect(closedRow).toBeVisible();
    await expect(activeRow).toBeVisible();
    await closedRow.click();
    await expect(page.getByRole("heading", { name: "Convite recusado" })).toBeVisible();
    await expect(page.getByTestId("chat-input")).toHaveCount(0);

    await page.getByRole("link", { name: "Conversas", exact: true }).click();
    await activeRow.click();
    await expect(page.getByTestId("chat-input")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Convite recusado" })).toHaveCount(0);
  });
});
