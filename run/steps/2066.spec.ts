import { test, expect } from "../../fixtures";
import { look, proof } from "../../loop";

test("a new bill after an edit left open does not copy the old one", async ({ page, seed, loginAs }) => {
  const alice = await seed.createUser({ name: "Alice Quadra" });
  const everton = await seed.createUser({ name: "Everton Quadra" });
  const group = await seed.createGroup(alice.id, [everton.id], "Quadra de quinta");
  const recorded = await seed.createExpense(group.id, alice.id, [alice.id, everton.id], {
    title: "Aluguel pago uma vez",
    totalCents: 7316,
  });
  await loginAs(alice, { navigate: false });

  await page.goto(`/app/bill/${recorded.id}`);
  await page.getByRole("button", { name: "Editar conta" }).click();
  const name = page.getByLabel("Nome da conta");
  await expect(name).toHaveValue("Aluguel pago uma vez");
  await page.getByRole("button", { name: "Fechar" }).click();
  await page.getByRole("button", { name: "Sair e guardar" }).click();
  await expect(page).toHaveURL(new RegExp(`/app/bill/${recorded.id}$`));

  await page.goto(`/app/bill/new?groupId=${group.id}`);
  await page.getByRole("button", { name: /Valor único/ }).click();
  const discard = page.getByRole("button", { name: "Descartar rascunho" });
  await expect(discard.or(name)).toBeVisible();
  await look(page, "1-valor-unico");
  if (await discard.isVisible()) await discard.click();
  await expect(name).toBeVisible();
  await look(page, "2-new-bill");

  if ((await name.inputValue()) !== "") {
    const save = page.getByRole("button", { name: "Salvar conta" });
    const next = page.getByRole("button", { name: /^(Continuar|Pular)$/ });
    await expect(async () => {
      if (!(await save.isVisible())) {
        await next.last().click();
        await expect(save).toBeVisible({ timeout: 1000 });
      }
    }).toPass({ timeout: 20_000 });
    await look(page, "3-before-saving");
    await save.click();
    await expect(page).toHaveURL(/\/app\/bill\/(?!new)[0-9a-f-]{36}$/, { timeout: 15_000 });
  }

  await page.goto(`/app/groups/${group.id}?tab=saldos`);
  await page.waitForLoadState("networkidle");
  await look(page, "4-balances");
  await page.goto(`/app/groups/${group.id}?tab=contas`);
  await expect(page.getByText("Aluguel pago uma vez").first()).toBeVisible();
  await page.waitForLoadState("networkidle");

  await proof(page, "The court is charged once: Everton owes R$ 36,58", async () => {
    expect(await seed.expenseIds(group.id)).toHaveLength(1);
    expect(await seed.getBalances(alice.id, group.id)).toContainEqual(
      expect.objectContaining({ participantId: alice.id, netCents: 3658 }),
    );
  });
});
