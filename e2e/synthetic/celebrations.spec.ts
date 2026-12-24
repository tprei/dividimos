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
  const settled = page.getByRole("status").filter({ hasText: "Tudo acertado" });
  await expect(settled).toBeAttached({ timeout: 15000 });
  return settled;
}

function cssAnimationCount(locator: Locator): Promise<number> {
  return locator.evaluate(
    (element) => element.getAnimations({ subtree: true }).filter((animation) => animation instanceof CSSAnimation).length,
  );
}

function toastAnimationsUnderDialog(settled: Locator): Promise<number | null> {
  return settled.evaluate((element) => {
    if (document.querySelector('[role="dialog"]') === null) return null;
    return element.getAnimations({ subtree: true }).filter((animation) => animation instanceof CSSAnimation).length;
  });
}

async function switchCelebrationsOff(page: Page): Promise<void> {
  await page.goto("/app/profile");
  const toggle = page.getByRole("switch", { name: "Comemorações", exact: true });
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
}

test.describe("Celebrations", () => {
  test("the toast waits behind the payment dialog and plays once it closes", async ({ page, seed, loginAs }) => {
    const { alice, group } = await seedOpenDebt(seed, "Grupo Brinde");
    await loginAs(alice, { navigate: false });

    const settled = await payLastDebt(page, group.id);
    expect(await toastAnimationsUnderDialog(settled)).toBe(0);

    const successScreen = page.getByRole("heading", { name: "Pagamento registrado" }).locator("..");
    await expect(successScreen).toHaveCSS("opacity", "1", { timeout: 15000 });
    await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 20000 });
    await expect.poll(() => cssAnimationCount(settled)).toBeGreaterThan(0);
  });

  test("nothing animates when celebrations are switched off", async ({ page, seed, loginAs }) => {
    const { alice, group } = await seedOpenDebt(seed, "Grupo Quieto");
    await loginAs(alice, { navigate: false });

    await switchCelebrationsOff(page);

    const settled = await payLastDebt(page, group.id);
    await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 20000 });
    await expect(settled).toBeVisible();
    await expect(settled.locator("img")).toHaveCount(2);
    expect(await cssAnimationCount(settled)).toBe(0);
  });

  test("the empty groups list plays its art", async ({ page, seed, loginAs }) => {
    const user = await seed.createUser();
    await loginAs(user, { navigate: false });

    await page.goto("/app/groups");
    const block = page.getByRole("heading", { name: "Nenhum grupo ainda" }).locator("..");
    await expect
      .poll(() => block.locator("img").filter({ visible: true }).count(), { timeout: 15000 })
      .toBeGreaterThan(0);
    await expect.poll(() => cssAnimationCount(block)).toBeGreaterThan(0);
  });

  test("the empty groups list still works when its art cannot be downloaded", async ({ page, seed, loginAs }) => {
    const user = await seed.createUser();
    await loginAs(user, { navigate: false });
    let blocked = 0;
    await page.route("**/_next/static/chunks/**/*.js*", async (route) => {
      const response = await route.fetch();
      if (!(await response.text()).includes("data:image/webp;base64")) return route.fulfill({ response });
      blocked += 1;
      return route.abort();
    });

    await page.goto("/app/groups");
    await expect.poll(() => blocked, { timeout: 15000 }).toBeGreaterThan(0);
    await page.getByRole("button", { name: "Criar grupo" }).click();
    await expect(page.getByRole("heading", { name: "Nenhum grupo ainda" })).toBeAttached();
    await expect(page.getByRole("textbox", { name: "Nome do grupo" })).toBeVisible();
  });

  test.describe("without a connection", () => {
    test.use({
      invariantOptOuts: { "console-error": "every server read is aborted, and the background key sync logs its failure" },
    });

    test("a first open without a connection shows the phone booth and recovers", async ({ page, seed, loginAs }) => {
      await loginAs(await seed.createUser(), { navigate: false });
      let offline = true;
      await page.route("**/rest/v1/**", (route) => (offline ? route.abort("internetdisconnected") : route.continue()));

      await page.goto("/app/groups");
      const failure = page.getByText("Não conseguimos carregar sua conta").locator("../..");
      await expect(failure.locator("img").first()).toBeVisible({ timeout: 20000 });
      await expect.poll(() => cssAnimationCount(failure)).toBeGreaterThan(0);

      offline = false;
      await failure.getByRole("button", { name: "Tentar novamente" }).click();
      await expect(page.getByRole("heading", { name: "Nenhum grupo ainda" })).toBeVisible({ timeout: 20000 });
    });
  });

  test("the empty groups list art rests when animations are switched off", async ({ page, seed, loginAs }) => {
    const user = await seed.createUser();
    await loginAs(user, { navigate: false });

    await switchCelebrationsOff(page);

    await page.goto("/app/groups");
    const block = page.getByRole("heading", { name: "Nenhum grupo ainda" }).locator("..");
    await expect(block.locator("img").first()).toBeVisible({ timeout: 15000 });
    expect(await cssAnimationCount(block)).toBe(0);
  });
});
