import { test, expect } from "../fixtures";
import type { Page } from "@playwright/test";

async function dropFirstSettlementAnswer(page: Page): Promise<void> {
  let dropped = false;
  await page.route("**/rest/v1/rpc/append_settlement", async (route) => {
    if (dropped) return route.continue();
    dropped = true;
    const response = await route.fetch();
    await response.body();
    return route.abort("connectionfailed");
  });
}

async function receive(page: Page, amount: string): Promise<void> {
  await page.getByRole("button", { name: /^Recebi do convidado/ }).click();
  const sheet = page.getByTestId("group-payment-sheet");
  await sheet.getByRole("button", { name: /^Outro valor/ }).click();
  await sheet.getByRole("button", { name: /^Digitar outro valor/ }).click();
  await sheet.getByRole("textbox", { name: "Valor recebido" }).fill(amount);
  await sheet.getByRole("button", { name: "OK", exact: true }).click();
  await sheet.getByTestId("group-payment-confirm").click();
}

test.describe("Guest receipt", () => {
  test("closes the sheet once the ledger shows a receipt whose answer was lost, and records the next one", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Recebe" });
    const group = await seed.createGroup(alice.id, [], "Grupo Recebimento");
    await seed.createExpense(group.id, alice.id, [alice.id], {
      title: "Quadra",
      totalCents: 10000,
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "guest", guestId: null, displayName: "Nilo" },
      ],
    });
    await dropFirstSettlementAnswer(page);

    await loginAs(alice, { navigate: false });
    await page.goto(`/app/groups/${group.id}`);
    await page.waitForLoadState("networkidle");

    await receive(page, "30,00");
    await expect(page.getByText(/^Pagamento de R\$\s*30,00 registrado$/)).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId("group-payment-sheet")).toBeHidden();
    expect(await seed.settlementIds(group.id)).toHaveLength(1);

    await receive(page, "20,00");
    await expect(page.getByTestId("group-payment-sheet")).toBeHidden({ timeout: 15000 });
    await expect(page.getByRole("status").filter({ hasText: "Tudo acertado" })).toBeVisible({ timeout: 15000 });
    expect(await seed.settlementIds(group.id)).toHaveLength(2);
    expect(await seed.getBalances(alice.id, group.id)).toEqual([]);
  });
});
