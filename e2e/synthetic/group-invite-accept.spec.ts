import { test, expect } from "../fixtures";
import { expectRpcIdle } from "../network-idle";

test.describe("Group Invite & Accept", () => {
  test("creator invites by handle → invitee sees and accepts → appears as member", async ({
    page,
    seed,
    loginAs,
    newSession,
  }) => {
    const alice = await seed.createUser({ name: "Alice Invite" });
    const bob = await seed.createUser({ name: "Bob Invite" });
    const group = await seed.createGroup(alice.id, [], "Invite Test Group");

    // Alice opens the group detail and invites Bob by @handle
    await loginAs(alice);
    await page.goto(`/app/groups/${group.id}`);
    await page.waitForLoadState("networkidle");

    await expect(page.getByText("Invite Test Group")).toBeVisible();

    await page.getByRole("radio", { name: "Membros" }).click();
    await page.getByRole("button", { name: /Convidar/i }).click();

    await page.getByPlaceholder("handle do usuário").fill(bob.handle);

    await page.locator("button", { has: page.locator("svg.lucide-search") }).click();

    await expect(page.getByTestId("lookup-result")).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId("lookup-result").getByText("Bob Invite")).toBeVisible();

    await page.getByTestId("lookup-result").getByRole("button", { name: /Convidar/i }).click();

    await expect(page.getByTestId("lookup-result")).not.toBeVisible({ timeout: 10000 });

    // Alice sees Bob as "Pendente" in the members tab
    await expect(page.getByText("Bob Invite")).toBeVisible({ timeout: 10000 });
    await expect(page.getByText("Pendente", { exact: true })).toBeVisible();

    // Bob opens the groups list and sees the pending invite
    const { context: bobCtx, page: bobPage } = await newSession(bob);

    await bobPage.goto("/app/groups");
    await bobPage.waitForLoadState("networkidle");

    await expect(bobPage.getByRole("button", { name: "Aceitar convite para Invite Test Group" })).toBeVisible({ timeout: 10000 });
    await expect(bobPage.getByText(/Convite de.*Alice/i)).toBeVisible();

    // Bob accepts the invite
    await bobPage.getByRole("button", { name: "Aceitar convite para Invite Test Group" }).click();
    await bobPage.waitForLoadState("networkidle");

    await expect(bobPage.getByRole("button", { name: "Aceitar convite para Invite Test Group" })).not.toBeVisible({ timeout: 10000 });
    await expect(bobPage.getByRole("link", { name: /Invite Test Group/ })).toBeVisible();

    // Bob navigates to the group — sees himself as a member
    await bobPage.getByRole("link", { name: /Invite Test Group/ }).click();
    await bobPage.waitForLoadState("networkidle");

    await bobPage.getByRole("radio", { name: "Membros" }).click();

    await expect(bobPage.getByText("Alice Invite")).toBeVisible({ timeout: 10000 });
    await expect(bobPage.getByText("Bob Invite")).toBeVisible();
    await expect(bobPage.getByText("Você")).toBeVisible();
    await expect(bobPage.getByText("Criador")).toBeVisible();
    await expect(bobPage.getByText("Pendente", { exact: true })).not.toBeVisible();

    await bobCtx.close();
  });

  test("invitee declines invite → group disappears from list", async ({
    seed,
    newSession,
  }) => {
    const alice = await seed.createUser({ name: "Alice Decline" });
    const bob = await seed.createUser({ name: "Bob Decline" });

    const group = await seed.createGroup(alice.id, [], "Decline Test Group");

    await seed.inviteMember(alice.id, group.id, bob.id);

    // Bob sees the pending invite
    const { context: bobCtx, page: bobPage } = await newSession(bob);

    await bobPage.goto("/app/groups");
    await bobPage.waitForLoadState("networkidle");

    await expect(bobPage.getByRole("button", { name: "Aceitar convite para Decline Test Group" })).toBeVisible({ timeout: 10000 });

    // Bob declines the invite
    await bobPage.getByRole("button", { name: "Recusar convite para Decline Test Group" }).click();
    await bobPage
      .getByRole("alertdialog", { name: "Recusar o convite pra Decline Test Group?" })
      .getByRole("button", { name: "Recusar convite" })
      .click();

    // Invite disappears
    await expect(bobPage.getByText("Decline Test Group")).toHaveCount(0, { timeout: 10000 });

    await bobCtx.close();
  });

  test("someone removed and invited again while the app was closed sees the invite and gets back in", async ({
    seed,
    newSession,
  }) => {
    const alice = await seed.createUser({ name: "Alice Reconvida" });
    const bob = await seed.createUser({ name: "Bob Volta" });
    const group = await seed.createGroup(alice.id, [bob.id], "Grupo da volta");

    const { context: bobCtx, page: bobPage } = await newSession(bob);
    await bobPage.goto("/app/groups");
    await expect(bobPage.getByRole("link", { name: /Grupo da volta/ })).toBeVisible({ timeout: 15000 });
    await bobPage.waitForLoadState("networkidle");
    await bobPage.close();

    const aliceClient = await seed.authenticateAs(alice.id);
    const { error } = await aliceClient.rpc("remove_member", { p_group_id: group.id, p_user_id: bob.id });
    expect(error).toBeNull();
    await seed.rotateGroup(alice.id, group.id);
    await seed.inviteMember(alice.id, group.id, bob.id);

    const reopened = await bobCtx.newPage();
    await reopened.goto("/app");
    const accept = reopened.getByRole("button", { name: "Aceitar convite para Grupo da volta" });
    await expect(accept).toBeVisible({ timeout: 15000 });
    await expect(reopened.getByText("Tudo acertado")).toBeVisible();

    await accept.click();
    await expect(accept).toBeHidden({ timeout: 15000 });
    await reopened.goto(`/app/groups/${group.id}`);
    await expect(reopened.getByRole("heading", { name: "Grupo da volta" })).toBeVisible({ timeout: 15000 });
    await expect(reopened.getByRole("radio", { name: "Saldos" })).toBeVisible();
  });

  test("an accept whose answer was lost opens the group on the next tap", async ({ page, seed, loginAs }) => {
    const duda = await seed.createUser({ name: "Duda Sinal" });
    const caio = await seed.createUser({ name: "Caio Sinal" });
    const group = await seed.createGroup(duda.id, [], "Sítio em Cunha");
    await seed.inviteMember(duda.id, group.id, caio.id);

    await loginAs(caio, { navigate: false });
    await page.goto(`/app/groups/${group.id}`);
    await page.route("**/rest/v1/rpc/accept_invitation", async (route) => {
      const response = await route.fetch();
      await response.body();
      await route.abort("connectionfailed");
    }, { times: 1 });

    const accept = page.getByRole("button", { name: "Aceitar", exact: true });
    await expect(accept).toBeVisible({ timeout: 15000 });
    await expectRpcIdle(page, { quietMs: 2000 });
    await accept.click();
    await expect(page.getByText("Não deu para falar com o servidor. Tente de novo.")).toBeVisible({ timeout: 15000 });
    await accept.click();

    await expect(page.getByText("Convite aceito")).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole("radio", { name: "Saldos" })).toBeVisible({ timeout: 15000 });
  });

  test("invited member shows as pending in the group members section", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Pending" });
    const bob = await seed.createUser({ name: "Bob Pending" });
    const group = await seed.createGroup(alice.id, [], "Pending Test");

    await seed.inviteMember(alice.id, group.id, bob.id);

    // Alice views group detail — sees Bob as "Pendente"
    await loginAs(alice);
    await page.goto(`/app/groups/${group.id}`);
    await page.waitForLoadState("networkidle");

    await page.getByRole("radio", { name: "Membros" }).click();

    await expect(page.getByText("Alice Pending")).toBeVisible({ timeout: 10000 });
    await expect(page.getByText("Bob Pending")).toBeVisible();
    await expect(page.getByText("Pendente", { exact: true })).toBeVisible();
    await expect(page.getByText("Criador")).toBeVisible();
  });
});
