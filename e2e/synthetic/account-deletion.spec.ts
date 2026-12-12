import { expect, test } from "../fixtures";

test.describe("Account deletion", () => {
  test("settles, deletes, wipes this device, and preserves another member's history", async ({
    page,
    seed,
    loginAs,
    newSession,
    adminClient,
  }) => {
    const leaver = await seed.createUser({ name: "Leaver Conta" });
    const survivor = await seed.createUser({ name: "Sobrevivente Silva" });
    const group = await seed.createGroup(leaver.id, [survivor.id], "Grupo da exclusão");

    await seed.createExpense(group.id, leaver.id, [leaver.id, survivor.id], {
      title: "Conta com acerto",
      totalCents: 1000,
      expenseType: "single_amount",
    });
    await seed.createExpenseWithSettlements(group.id, leaver.id, [leaver.id, survivor.id], {
      title: "Conta quitada",
      totalCents: 2000,
      expenseType: "single_amount",
    });

    await loginAs(leaver);
    await page.goto("/app/settings?excluir=1");

    await page.getByLabel("Entendi e quero excluir minha conta do Dividimos.").check();
    await page.getByRole("button", { name: "Excluir minha conta do Dividimos" }).click();
    await expect(page.getByText("Sua conta do Dividimos foi excluída.", { exact: true })).toBeVisible();
    await expect(page).toHaveURL(/\/excluir-conta\?excluida=1/);

    const { data: deletedProfile } = await adminClient
      .from("users")
      .select("deleted_at, name")
      .eq("id", leaver.id)
      .single();
    expect(deletedProfile?.deleted_at).not.toBeNull();
    expect(deletedProfile?.name).toBe("Conta excluída");

    const { context: survivorCtx, page: survivorPage } = await newSession(survivor);
    await survivorPage.goto(`/app/groups/${group.id}`);
    await survivorPage.getByRole("radio", { name: "Contas" }).click();
    await survivorPage.getByRole("link", { name: /Conta com acerto/ }).click();
    await expect(survivorPage.getByText("Conta excluída").first()).toBeVisible();
    await survivorCtx.close();
  });

  test("warns about a group it cannot verify and deletes only after a second confirmation", async ({
    page,
    seed,
    loginAs,
    adminClient,
  }) => {
    const debtor = await seed.createUser({ name: "Devedor Conta" });
    const creditor = await seed.createUser({ name: "Credor Conta" });
    const group = await seed.createGroup(debtor.id, [creditor.id], "Grupo trancado");
    const { error: unwrapError } = await adminClient
      .from("keyring_wraps")
      .delete()
      .eq("group_id", group.id)
      .eq("recipient_id", debtor.id);
    expect(unwrapError).toBeNull();

    await loginAs(debtor);
    await page.goto("/app/settings?excluir=1");

    await page.getByLabel("Entendi e quero excluir minha conta do Dividimos.").check();
    await page.getByRole("button", { name: "Excluir minha conta do Dividimos" }).click();
    await expect(page.getByRole("link", { name: "Abrir grupo Grupo", exact: true })).toBeVisible();
    await expect(page.getByText("Não deu para conferir o saldo")).toBeVisible();
    await expect(page.getByRole("button", { name: "Excluir mesmo assim" })).toBeDisabled();

    const { data: kept } = await adminClient.from("users").select("deleted_at").eq("id", debtor.id).single();
    expect(kept?.deleted_at).toBeNull();

    await page.getByLabel("Entendi que esses saldos ficam sem acerto pelo app.").check();
    await page.getByRole("button", { name: "Excluir mesmo assim" }).click();
    await expect(page).toHaveURL(/\/excluir-conta\?excluida=1/);
    const { data: deleted } = await adminClient.from("users").select("deleted_at").eq("id", debtor.id).single();
    expect(deleted?.deleted_at).not.toBeNull();
  });

  test("opens the public deletion page without auth and preserves the settings return link", async ({
    page,
  }) => {
    await page.goto("/excluir-conta");

    await expect(page.getByRole("heading", { name: "Excluir sua conta do Dividimos" })).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Entrar para excluir minha conta" }),
    ).toHaveAttribute("href", "/auth?next=%2Fapp%2Fsettings%3Fexcluir%3D1");
    await expect(page.getByRole("link", { name: "contato@dividimos.ai" })).toBeVisible();
  });

  test("resumes a deletion whose application transaction already committed", async ({
    page,
    seed,
    loginAs,
    adminClient,
  }) => {
    const leaver = await seed.createUser({ name: "Leaver Pendente" });
    const survivor = await seed.createUser({ name: "Sobrevivente Pendente" });
    await seed.createGroup(leaver.id, [survivor.id], "Grupo pendente");

    const { error } = await adminClient.rpc("delete_account", { p_user_id: leaver.id });
    expect(error).toBeNull();

    await loginAs(leaver);
    await page.goto("/app");

    await expect(page.getByRole("heading", { name: "Falta encerrar o acesso" })).toBeVisible();
    await page.getByRole("button", { name: "Concluir exclusão" }).click();
    await expect(page).toHaveURL(/\/excluir-conta\?excluida=1/);
  });
});
