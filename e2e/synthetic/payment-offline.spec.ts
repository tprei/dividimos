import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";

test.use({ invariantOptOuts: { "console-error": "the connection is cut on purpose" } });

const BALANCES_UNREAD = "Não deu para abrir os saldos agora.";

async function openHalfOfDebt(page: Page, url: string) {
  await page.goto(url);
  await page.getByRole("button", { name: /^Pagar/ }).first().click({ timeout: 15000 });
  const dialog = page.getByRole("dialog", { name: "Pagar Davi Peçanha" });
  await dialog.getByRole("button", { name: /^Metade/ }).click();
  return dialog;
}

test.describe("Payment while the connection drops", () => {
  test("a payment typed in the group chat stays on screen and is recorded once the connection is back", async ({
    page,
    context,
    seed,
    loginAs,
  }) => {
    const iolanda = await seed.createUser({ name: "Iolanda Freitas" });
    const davi = await seed.createUser({ name: "Davi Peçanha" });
    const group = await seed.createGroup(davi.id, [iolanda.id], "Sexta no Bixiga");
    await seed.createExpense(group.id, davi.id, [iolanda.id, davi.id], { title: "Cota do sítio", totalCents: 14052 });

    await loginAs(iolanda);
    await page.goto(`/app/groups/${group.id}/chat`);
    await expect(page.getByRole("button", { name: /^Pagar/ })).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Adicionar", exact: true }).click();
    await page.getByRole("button", { name: "Registrar pagamento" }).click();
    const sheet = page.getByTestId("group-payment-sheet");
    await sheet.getByRole("button", { name: /^Outro valor/ }).click();
    await sheet.getByRole("button", { name: /^Digitar outro valor/ }).click();
    await sheet.getByRole("textbox", { name: "Valor do pagamento" }).fill("44,28");

    await context.setOffline(true);
    await page.getByTestId("group-payment-confirm").click();
    await expect(page.getByText(BALANCES_UNREAD)).toBeAttached({ timeout: 15000 });
    await expect(sheet.getByText("Sem conexão. Você pode tentar de novo quando a internet voltar.")).toBeVisible();
    await expect(page.getByTestId("group-payment-confirm")).toHaveText(/^Registrar R\$\s44,28$/);

    await context.setOffline(false);
    await page.getByTestId("group-payment-confirm").click();
    await expect(sheet).toBeHidden({ timeout: 15000 });
    await expect.poll(() => seed.getBalances(iolanda.id, group.id)).toContainEqual(
      expect.objectContaining({ netCents: -2598 }),
    );
    expect(await seed.settlementIds(group.id)).toHaveLength(1);
  });

  test("the Pix dialog keeps the chosen half in the chats and in Saldos", async ({
    page,
    context,
    seed,
    loginAs,
  }) => {
    const iolanda = await seed.createUser({ name: "Iolanda Freitas" });
    const davi = await seed.createUser({ name: "Davi Peçanha", pixKey: "davi.pecanha@example.com" });
    const group = await seed.createGroup(davi.id, [iolanda.id], "Sexta no Bixiga");
    const direct = await seed.createDmGroup(iolanda, davi);
    const paidElsewhere = page.getByRole("button", { name: "Já paguei de outro jeito" });
    for (const { id } of [group, direct]) {
      await seed.createExpense(id, davi.id, [iolanda.id, davi.id], { title: "Cota do sítio", totalCents: 14052 });
    }
    await loginAs(iolanda);

    for (const url of [
      `/app/groups/${group.id}/chat`,
      `/app/groups/${group.id}`,
      `/app/conversations/${davi.id}`,
    ]) {
      const dialog = await openHalfOfDebt(page, url);
      await expect(paidElsewhere).toBeEnabled({ timeout: 15000 });
      await context.setOffline(true);
      await paidElsewhere.click();
      await expect(page.getByText(BALANCES_UNREAD)).toBeAttached({ timeout: 15000 });
      await expect(dialog.getByRole("button", { name: /^Metade R\$\s35,13$/ })).toHaveAttribute("aria-pressed", "true");
      await context.setOffline(false);
    }
    expect(await seed.settlementIds(group.id)).toHaveLength(0);

    await paidElsewhere.click();
    await expect.poll(() => seed.getBalances(iolanda.id, direct.id)).toContainEqual(
      expect.objectContaining({ participantId: iolanda.id, netCents: -3513 }),
    );
    expect(await seed.settlementIds(direct.id)).toHaveLength(1);
  });
});
