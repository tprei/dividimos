import { test, expect } from "../fixtures";
import type { SyntheticFixtures } from "../fixtures";

async function paymentId(seed: SyntheticFixtures["seed"], groupId: string): Promise<string> {
  await expect.poll(async () => seed.settlementIds(groupId)).toHaveLength(1);
  const ids = await seed.settlementIds(groupId);
  if (ids.length !== 1) throw new Error("No recorded payment");
  return ids[0];
}

test.describe("Group register payment", () => {
  test("records a payment from group chat without a bill and moves the balance", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Paga" });
    const bob = await seed.createUser({ name: "Bob Recebe" });
    const group = await seed.createGroup(alice.id, [bob.id], "Grupo Pagamento");
    await seed.createExpense(group.id, bob.id, [alice.id, bob.id], {
      title: "Churrasco",
      totalCents: 10000,
      expenseType: "single_amount",
    });

    await loginAs(alice, { navigate: false });
    await page.goto(`/app/groups/${group.id}/chat`);
    await page.waitForLoadState("networkidle");

    await page.getByRole("button", { name: "Registrar pagamento" }).click();
    const amount = page.getByRole("textbox", { name: "Valor do pagamento" });
    await amount.click();
    await amount.fill("30,00");
    await page.getByTestId("group-payment-confirm").click();

    await expect(page.getByText(/Você pagou/)).toBeVisible({ timeout: 15000 });

    const id = await paymentId(seed, group.id);
    expect(await seed.getSettlement(alice.id, group.id, id)).toEqual({
      id, fromKind: "user", fromId: alice.id, toUserId: bob.id, amountCents: 3000, voided: false,
    });

    await page.goto(`/app/groups/${group.id}`);
    await page.waitForLoadState("networkidle");
    await page.getByRole("radio", { name: "Saldos" }).click();
    await expect(page.getByRole("region", { name: "Quem paga quem" }).getByRole("button", { name: /^Pagar/ })).toHaveAccessibleName(/R\$\s*20,00/);
  });

  test("settles with the counterparty picked from the avatars, not the preselected one", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Escolhe" });
    const bob = await seed.createUser({ name: "Bob Primeiro" });
    const carol = await seed.createUser({ name: "Carol Segunda" });
    const group = await seed.createGroup(alice.id, [bob.id, carol.id], "Grupo Escolha");
    // Alice owes both, so whichever one she picks has a debt to clear and the
    // amount never has to be typed past a cap of zero.
    await seed.createExpense(group.id, bob.id, [alice.id, bob.id], {
      title: "Churrasco",
      totalCents: 10000,
      expenseType: "single_amount",
    });
    await seed.createExpense(group.id, carol.id, [alice.id, carol.id], {
      title: "Uber",
      totalCents: 6000,
      expenseType: "single_amount",
    });

    await loginAs(alice, { navigate: false });
    await page.goto(`/app/groups/${group.id}/chat`);
    await page.waitForLoadState("networkidle");

    await page.getByRole("button", { name: "Registrar pagamento" }).click();

    // The form opens on the largest open balance (Bob, R$ 50); the test picks
    // the other member so a picker that ignores the tap cannot pass.
    const people = page.getByRole("radiogroup", { name: "Com quem?" });
    await expect(people.getByRole("radio", { name: bob.name })).toBeChecked();
    await people.getByRole("radio", { name: carol.name }).click();
    await expect(people.getByRole("radio", { name: carol.name })).toBeChecked();
    await expect(
      page.getByRole("radio", { name: `Você pagou para ${carol.name}` }),
    ).toBeChecked();

    await page.getByTestId("group-payment-settle-all").click();
    await page.getByTestId("group-payment-confirm").click();

    const id = await paymentId(seed, group.id);
    expect(await seed.getSettlement(alice.id, group.id, id)).toEqual({
      id, fromKind: "user", fromId: alice.id, toUserId: carol.id, amountCents: 3000, voided: false,
    });
  });

  test("keeps a payment with an unknown outcome across a reload and resends it without duplicating", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Reenvia" });
    const bob = await seed.createUser({ name: "Bob Reenvio" });
    const group = await seed.createGroup(alice.id, [bob.id], "Grupo Reenvio");
    await seed.createExpense(group.id, bob.id, [alice.id, bob.id], {
      title: "Churrasco",
      totalCents: 10000,
      expenseType: "single_amount",
    });

    await loginAs(alice, { navigate: false });
    await page.goto(`/app/groups/${group.id}/chat`);
    await page.waitForLoadState("networkidle");

    // The first write lands on the server, then its response is lost; reads stay blocked so the client cannot see it land.
    let delivered = false;
    await page.route("**/rest/v1/rpc/append_settlement", async (route) => {
      if (route.request().method() !== "POST" || delivered) return route.continue();
      delivered = true;
      const response = await route.fetch();
      await response.body();
      return route.abort("connectionfailed");
    });
    await page.route("**/rest/v1/rpc/get_ledger_since", (route) => route.abort("connectionfailed"));

    await page.getByRole("button", { name: "Registrar pagamento" }).click();
    const amount = page.getByRole("textbox", { name: "Valor do pagamento" });
    await amount.click();
    await amount.fill("30,00");
    await page.getByTestId("group-payment-confirm").click();
    await expect(page.getByTestId("group-payment-error")).toContainText("Não sabemos se foi salvo");

    await page.reload();
    await expect(amount).toHaveValue(/30,00/);
    await expect(page.getByTestId("group-payment-error")).toContainText("Não sabemos se foi salvo");

    await page.unroute("**/rest/v1/rpc/get_ledger_since");
    await page.getByTestId("group-payment-confirm").click();
    await expect(page.getByText(/Você pagou/)).toBeVisible({ timeout: 15000 });

    const id = await paymentId(seed, group.id);
    expect(await seed.getSettlement(alice.id, group.id, id)).toEqual({
      id, fromKind: "user", fromId: alice.id, toUserId: bob.id, amountCents: 3000, voided: false,
    });
  });
});
