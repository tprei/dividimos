import { test, expect } from "../fixtures";
import type { Locator, Page } from "@playwright/test";
import type { SeedHelper, SeededUser } from "../seed-helper";

const DISCARD_QUESTION = "Descartar esta conta?";

async function seedDm(seed: SeedHelper) {
  const viewer = await seed.createUser({ name: "Vera Divisora" });
  const peer = await seed.createUser({ name: "Dora Divisora" });
  const dm = await seed.createDmGroup(viewer, peer);
  return { viewer, peer, dmId: dm.id };
}

async function press(
  target: Locator,
  hasTouch: boolean,
  options: { position?: { x: number; y: number } } = {},
) {
  if (hasTouch) await target.tap(options);
  else await target.click(options);
}

function billButton(page: Page): Locator {
  return page.getByRole("button", { name: "Dividir conta", exact: true });
}

function titleField(sheet: Locator): Locator {
  return sheet.getByRole("textbox", { name: "Nome da conta", exact: true });
}

function amountField(sheet: Locator): Locator {
  return sheet.getByRole("textbox", { name: "Valor total", exact: true });
}

function cancelButton(sheet: Locator): Locator {
  return sheet.getByRole("button", { name: "Cancelar", exact: true });
}

async function openBillForm(page: Page, peer: SeededUser, hasTouch: boolean): Promise<Locator> {
  await page.goto(`/app/conversations/${peer.id}`);
  await page.waitForLoadState("networkidle");
  await expect(billButton(page)).toBeVisible({ timeout: 15_000 });
  await press(billButton(page), hasTouch);
  const sheet = page.getByTestId("quick-split-sheet");
  await expect(sheet).toBeVisible();
  return sheet;
}

test.describe("DM bill form closes", () => {
  test("Cancelar closes an untouched form", async ({ page, seed, loginAs, hasTouch }) => {
    const { viewer, peer } = await seedDm(seed);
    await loginAs(viewer, { navigate: false });
    const sheet = await openBillForm(page, peer, hasTouch);

    await press(cancelButton(sheet), hasTouch);

    await expect(sheet).toBeHidden();
  });

  test("Cancelar closes a form whose fields were focused and left empty", async ({
    page,
    seed,
    loginAs,
    hasTouch,
  }) => {
    const { viewer, peer } = await seedDm(seed);
    await loginAs(viewer, { navigate: false });
    const sheet = await openBillForm(page, peer, hasTouch);

    await press(titleField(sheet), hasTouch);
    await press(amountField(sheet), hasTouch);
    await press(cancelButton(sheet), hasTouch);

    await expect(sheet).toBeHidden();
  });

  test("Cancelar on a filled form asks before discarding and closes when accepted", async ({
    page,
    seed,
    loginAs,
    hasTouch,
  }) => {
    const { viewer, peer } = await seedDm(seed);
    await loginAs(viewer, { navigate: false });
    const sheet = await openBillForm(page, peer, hasTouch);
    await titleField(sheet).fill("Jantar");

    const prompts: string[] = [];
    page.once("dialog", (dialog) => {
      prompts.push(dialog.message());
      void dialog.accept();
    });
    await press(cancelButton(sheet), hasTouch);

    expect(prompts).toEqual([DISCARD_QUESTION]);
    await expect(sheet).toBeHidden();
  });

  test("declining the discard question keeps the form and its text", async ({
    page,
    seed,
    loginAs,
    hasTouch,
  }) => {
    const { viewer, peer } = await seedDm(seed);
    await loginAs(viewer, { navigate: false });
    const sheet = await openBillForm(page, peer, hasTouch);
    await titleField(sheet).fill("Jantar");

    const declined: string[] = [];
    page.once("dialog", (dialog) => {
      declined.push(dialog.message());
      void dialog.dismiss();
    });
    await press(cancelButton(sheet), hasTouch);

    expect(declined).toEqual([DISCARD_QUESTION]);
    await expect(sheet).toBeVisible();
    await expect(titleField(sheet)).toHaveValue("Jantar");

    const accepted: string[] = [];
    page.once("dialog", (dialog) => {
      accepted.push(dialog.message());
      void dialog.accept();
    });
    await press(cancelButton(sheet), hasTouch);

    expect(accepted).toEqual([DISCARD_QUESTION]);
    await expect(sheet).toBeHidden();
  });

  test("Escape closes an untouched form", async ({ page, seed, loginAs, hasTouch }) => {
    const { viewer, peer } = await seedDm(seed);
    await loginAs(viewer, { navigate: false });
    const sheet = await openBillForm(page, peer, hasTouch);

    await page.keyboard.press("Escape");

    await expect(sheet).toBeHidden();
  });

  test("tapping the backdrop closes an untouched form", async ({
    page,
    seed,
    loginAs,
    hasTouch,
  }) => {
    const { viewer, peer } = await seedDm(seed);
    await loginAs(viewer, { navigate: false });
    const sheet = await openBillForm(page, peer, hasTouch);

    await press(page.locator('[data-slot="dialog-overlay"]'), hasTouch, {
      position: { x: 5, y: 5 },
    });

    await expect(sheet).toBeHidden();
  });

  test("a closed form reopens empty", async ({ page, seed, loginAs, hasTouch }) => {
    const { viewer, peer } = await seedDm(seed);
    await loginAs(viewer, { navigate: false });
    const sheet = await openBillForm(page, peer, hasTouch);
    await press(cancelButton(sheet), hasTouch);
    await expect(sheet).toBeHidden();

    await press(billButton(page), hasTouch);

    await expect(sheet).toBeVisible();
    await expect(titleField(sheet)).toHaveValue("");
    await expect(amountField(sheet)).toHaveValue("");
  });

  test("a saved split closes the form", async ({ page, seed, loginAs, hasTouch }) => {
    const { viewer, peer, dmId } = await seedDm(seed);
    await loginAs(viewer, { navigate: false });
    const sheet = await openBillForm(page, peer, hasTouch);
    await titleField(sheet).fill("Jantar");
    await amountField(sheet).fill("10,50");

    await press(sheet.getByTestId("quick-split-confirm"), hasTouch);

    await expect(sheet).toBeHidden({ timeout: 30_000 });
    await expect
      .poll(async () => (await seed.expenseIds(dmId)).length, { timeout: 15_000 })
      .toBe(1);
  });
});
