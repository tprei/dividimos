import type { Locator, Page } from "@playwright/test";
import { test, expect } from "../fixtures";
import type { SeedHelper } from "../seed-helper";

async function seedOpenDebt(seed: SeedHelper, groupName: string) {
  const alice = await seed.createUser({ name: "Alice Pagadora" });
  const bob = await seed.createUser({ name: "Bob Credor", pixKeyType: "email" });
  const group = await seed.createGroup(bob.id, [alice.id], groupName);
  await seed.createExpense(group.id, bob.id, [alice.id, bob.id], {
    title: "Chopp",
    totalCents: 10000,
    expenseType: "single_amount",
  });
  return { alice, group };
}

async function payLastDebt(page: Page, groupId: string): Promise<Locator> {
  await page.goto(`/app/groups/${groupId}`);
  await page.getByRole("button", { name: "Pagar R$ 50,00 para Bob Credor" }).first().click();
  await page.getByRole("dialog", { name: "Pagar Bob Credor" }).getByRole("button", { name: "Registrar pagamento" }).click();
  const success = page.getByRole("dialog", { name: "Pagamento registrado" });
  await expect(success).toBeVisible({ timeout: 15000 });
  return success;
}

function cssAnimationCount(locator: Locator): Promise<number> {
  return locator.evaluate(
    (element) => element.getAnimations({ subtree: true }).filter((animation) => animation instanceof CSSAnimation).length,
  );
}

test.describe("Celebrations", () => {
  test("the toast waits behind the payment dialog and plays once it closes", async ({ page, seed, loginAs }) => {
    const { alice, group } = await seedOpenDebt(seed, "Grupo Brinde");
    await loginAs(alice, { navigate: false });

    const success = await payLastDebt(page, group.id);
    expect(await cssAnimationCount(success)).toBeGreaterThan(0);

    const settled = page.getByRole("status").filter({ hasText: "Tudo acertado" });
    await expect(settled).toBeAttached({ timeout: 15000 });
    expect(await cssAnimationCount(settled)).toBe(0);

    await success.getByRole("button", { name: "Fechar" }).click();
    await expect(success).toBeHidden();
    await expect.poll(() => cssAnimationCount(settled)).toBeGreaterThan(0);
  });

  test("nothing animates when celebrations are switched off", async ({ page, seed, loginAs }) => {
    const { alice, group } = await seedOpenDebt(seed, "Grupo Quieto");
    await loginAs(alice, { navigate: false });

    await page.goto("/app/profile");
    const toggle = page.getByRole("switch", { name: "Animações de comemoração" });
    await expect(toggle).toBeChecked();
    await toggle.click();
    await expect(toggle).not.toBeChecked();

    const success = await payLastDebt(page, group.id);
    expect(await cssAnimationCount(success)).toBe(0);

    await success.getByRole("button", { name: "Fechar" }).click();
    await expect(success).toBeHidden();
    const settled = page.getByRole("status").filter({ hasText: "Tudo acertado" });
    await expect(settled).toBeVisible();
    await expect(settled.locator("img")).toHaveCount(2);
    expect(await cssAnimationCount(settled)).toBe(0);
  });
});
