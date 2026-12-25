import { expect, test, type Page } from "@playwright/test";
import { settingById } from "../layout-matrix/settings";

const { width, height } = settingById("390x844");
test.use({ viewport: { width, height }, isMobile: true, hasTouch: true });

async function openScreen(page: Page, ref: string) {
  await page.goto(`/design/screen?s=${encodeURIComponent(ref)}`);
  const screen = page.locator(`[data-screen-ready="${ref}"]`);
  await screen.waitFor();
  return screen;
}

test("a real notification does not move a preview to another page", async ({ page }) => {
  await page.addInitScript(() => {
    const real = navigator.serviceWorker;
    window.addEventListener("tap-notification", () => {
      real.dispatchEvent(new MessageEvent("message", { data: { type: "notification-navigate", url: "/app" } }));
    });
  });
  await openScreen(page, "home/filled");
  const opened: string[] = [];
  page.on("request", (request) => {
    if (request.headers()["next-router-prefetch"] === undefined) opened.push(new URL(request.url()).pathname);
  });
  await page.evaluate(() => window.dispatchEvent(new Event("tap-notification")));
  await page.waitForTimeout(500);
  expect(opened).not.toContain("/app");
});

const WAYS_OUT = [
  { ref: "landing/filled", name: "Abrir app" },
  { ref: "terms/filled", name: /dividimos/i },
];

for (const { ref, name } of WAYS_OUT) {
  test(`${ref} stays in the preview after a tap that leaves the page`, async ({ page }) => {
    const left: string[] = [];
    page.on("request", (request) => {
      if (request.isNavigationRequest()) left.push(request.url());
    });
    const screen = await openScreen(page, ref);
    const address = page.url();
    await screen.getByRole("link", { name }).or(screen.getByRole("button", { name })).first().click();
    await page.waitForTimeout(500);
    expect(left).toEqual([address]);
    expect(page.url()).toBe(address);
    await expect(screen).toBeVisible();
  });
}

test("a tap that changes the address changes the screen", async ({ page }) => {
  const screen = await openScreen(page, "group/filled");
  await screen.getByRole("button", { name: "Ver perfil do grupo" }).first().click();
  await expect(page).toHaveURL(/view=info/);
  await expect(screen.getByRole("button", { name: "Ver perfil do grupo" })).toHaveCount(0);
  await expect(screen.getByRole("heading", { name: "Truco de quinta" })).toBeVisible();
});
