// Proves on one browser context: local sign-out keeps each account's keys with no reseeding, and
// the Settings removal deletes only the chosen account's keys on this browser. Uses the real portal
// and the fixtures only; no app state is written or inspected.
import { mkdirSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import type { BrowserContext, Locator, Page } from "@playwright/test";
import type { SeedHelper, SeededUser } from "../seed-helper";
import { expect, loginInContext, test } from "../fixtures";

const SIGN_OUT_BUTTON = "Sair da conta";
const SIGN_OUT_CONFIRM = "Sair da conta?";
const KEYS_SECTION = "Chaves neste aparelho";
const REMOVE_TRIGGER = "Remover chaves deste aparelho";
const REMOVE_TITLE = "Remover chaves deste aparelho?";
const REMOVE_CANCEL = "Cancelar";
const REMOVE_CONFIRM = "Remover chaves e sair";
const UNLOCK_HEADING = "Desbloquear suas contas";
const GROUP_SECTIONS = "Seções do grupo";
const SIGNED_OUT_URL = /\/auth(?:[?#]|$)/;
const UNLOCK_URL = /\/auth\/unlock\?next=/;
const NAVIGATION_TIMEOUT = 30_000;
const UI_TIMEOUT = 15_000;
const SCREENSHOT_DIR_ENV = "E2E_PROOF_SCREENSHOT_DIR";
const PHONE_VIEWPORT = { width: 390, height: 844 };
const COLOR_SCHEMES = ["light", "dark"] as const;

/** Opens a group after a full load. A key-driven redirect to Unlock means the section list never appears. */
async function openGroup(page: Page, groupId: string): Promise<void> {
  await page.goto(`/app/groups/${groupId}`);
  await page.waitForLoadState("networkidle");
  await expect(page).toHaveURL(new RegExp(`/app/groups/${groupId}(?:[?#]|$)`), {
    timeout: NAVIGATION_TIMEOUT,
  });
  await expect(page.getByRole("radiogroup", { name: GROUP_SECTIONS })).toBeVisible({
    timeout: NAVIGATION_TIMEOUT,
  });
}

/** Signs out through the real Settings button and its native confirmation. */
async function signOutFromSettings(page: Page): Promise<void> {
  await page.goto("/app/settings");
  const messages: string[] = [];
  page.once("dialog", (dialog) => {
    messages.push(dialog.message());
    void dialog.accept();
  });
  await page.getByRole("button", { name: SIGN_OUT_BUTTON, exact: true }).click();
  await expect(page).toHaveURL(SIGNED_OUT_URL, { timeout: NAVIGATION_TIMEOUT });
  expect(messages).toEqual([SIGN_OUT_CONFIRM]);
}

/** Opens the remove-local-keys dialog from the Settings security section and returns it. */
async function openRemoveLocalKeys(page: Page): Promise<Locator> {
  await page.goto("/app/settings");
  await expect(page.getByRole("heading", { name: KEYS_SECTION, exact: true })).toBeVisible({
    timeout: UI_TIMEOUT,
  });
  await page.getByRole("button", { name: REMOVE_TRIGGER, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: REMOVE_TITLE });
  await expect(dialog).toBeVisible({ timeout: UI_TIMEOUT });
  return dialog;
}

/** A fresh session for the same account. Keys are not installed again: only what this browser kept can open it. */
async function signBackIn(
  context: BrowserContext,
  page: Page,
  seed: SeedHelper,
  user: SeededUser,
): Promise<void> {
  const session = await seed.createDeviceSession(user);
  await loginInContext(context, page, session, { installAccountKeys: false });
}

/** The screenshot folder when capture is requested. It must be absolute and outside the repository. */
function screenshotDirectory(): string | null {
  const dir = process.env[SCREENSHOT_DIR_ENV];
  if (!dir) return null;
  const fromRepo = relative(process.cwd(), dir);
  const outsideRepo =
    fromRepo !== "" && (fromRepo === ".." || fromRepo.startsWith(`..${sep}`) || isAbsolute(fromRepo));
  if (!isAbsolute(dir) || !outsideRepo) {
    throw new Error(`${SCREENSHOT_DIR_ENV} must be an absolute path outside the repository`);
  }
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Captures the current view at 390 px in light and dark, only when screenshot output is requested. */
async function capture(page: Page, name: string): Promise<void> {
  const dir = screenshotDirectory();
  if (dir === null) return;
  const original = page.viewportSize();
  await page.setViewportSize(PHONE_VIEWPORT);
  try {
    for (const colorScheme of COLOR_SCHEMES) {
      await page.emulateMedia({ colorScheme });
      await page.screenshot({ path: join(dir, `${name}-${colorScheme}.png`), fullPage: true });
    }
  } finally {
    await page.emulateMedia({ colorScheme: null });
    if (original !== null) await page.setViewportSize(original);
  }
}

test("local sign-out keeps each account's keys; removing Ana's leaves Bruno's", async ({
  context,
  page,
  seed,
}) => {
  test.setTimeout(240_000);

  const ana = await seed.createUser({ name: "Ana" });
  const bruno = await seed.createUser({ name: "Bruno" });
  const group = await seed.createGroup(ana.id, [bruno.id]);

  // The first sign-in per account installs its keys on this browser; no later step seeds keys.
  await loginInContext(context, page, ana);
  await openGroup(page, group.id);
  await signOutFromSettings(page);

  await loginInContext(context, page, bruno);
  await openGroup(page, group.id);
  await signOutFromSettings(page);

  // Each return uses only the keys this browser already kept for that account.
  await signBackIn(context, page, seed, ana);
  await openGroup(page, group.id);
  await signOutFromSettings(page);

  await signBackIn(context, page, seed, bruno);
  await openGroup(page, group.id);
  await signOutFromSettings(page);

  // Cancel leaves Ana signed in with her keys in place.
  await signBackIn(context, page, seed, ana);
  const cancelDialog = await openRemoveLocalKeys(page);
  await capture(page, "remove-local-keys-dialog");
  await cancelDialog.getByRole("button", { name: REMOVE_CANCEL, exact: true }).click();
  await expect(cancelDialog).toBeHidden({ timeout: UI_TIMEOUT });
  await openGroup(page, group.id);

  // Confirmed removal signs Ana out here and deletes only her keys on this browser.
  const removeDialog = await openRemoveLocalKeys(page);
  await removeDialog.getByRole("button", { name: REMOVE_CONFIRM, exact: true }).click();
  await expect(page).toHaveURL(SIGNED_OUT_URL, { timeout: NAVIGATION_TIMEOUT });

  // Ana's next sign-in must unlock; Bruno's keys were never touched.
  await signBackIn(context, page, seed, ana);
  await page.goto(`/app/groups/${group.id}`);
  await expect(page).toHaveURL(UNLOCK_URL, { timeout: NAVIGATION_TIMEOUT });
  await expect(page.getByRole("heading", { name: UNLOCK_HEADING })).toBeVisible({
    timeout: UI_TIMEOUT,
  });
  await capture(page, "unlock-after-local-removal");

  await signBackIn(context, page, seed, bruno);
  await openGroup(page, group.id);
});
