import { expect, type Page } from "@playwright/test";
import { screenHref, type ScreenEntry } from "../../src/app/design/screens/screen";
import { horizontalOverflow } from "../layout-checks";
import { settingById } from "../layout-matrix/settings";
import { collectErrors, settleLayout } from "./page-checks";

export const SCREEN_SETTINGS = [settingById("390x844"), settingById("390x844-dark")];

const SCROLL_STEP_MS = 150;

async function scrollThrough(page: Page): Promise<void> {
  await page.evaluate(async (stepMs) => {
    for (let top = 0; top < document.documentElement.scrollHeight; top += window.innerHeight) {
      window.scrollTo(0, top);
      await new Promise((resolve) => setTimeout(resolve, stepMs));
    }
    window.scrollTo(0, 0);
  }, SCROLL_STEP_MS);
}

export async function captureScreen(page: Page, entry: ScreenEntry, settingId: string): Promise<Buffer> {
  const { ref, id } = entry;
  const errors = collectErrors(page);
  await page.goto(screenHref(entry));
  const screen = page.locator(`[data-screen-ready="${ref}"]`);
  await screen.waitFor();
  if (!id.endsWith("loading")) {
    await scrollThrough(page);
    await expect.soft(screen.locator(".bg-skeleton, [data-loading]"), `${ref} has everything it shows`).toHaveCount(0);
  }
  const content = screen.getByText(/\S/).or(screen.getByRole("status")).filter({ visible: true });
  await expect.soft(content, `${ref} is not blank`).not.toHaveCount(0);
  expect.soft(await settleLayout(page), `${ref} settles`).toBe(true);
  const { scrollWidth, clientWidth } = await page.evaluate(() => document.documentElement);
  expect.soft(horizontalOverflow(scrollWidth, clientWidth), `${ref} is ${scrollWidth}px wide in a ${clientWidth}px screen`).toBe(false);
  expect.soft(errors, ref).toEqual([]);
  return page.screenshot({
    path: `design-shots/screens/${ref}-${settingId}.png`,
    animations: "disabled",
    style: "nextjs-portal { display: none }",
  });
}
