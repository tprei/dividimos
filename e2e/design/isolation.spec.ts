import { expect, test, type Page } from "@playwright/test";
import { settingById } from "../layout-matrix/settings";

declare global {
  interface Window {
    realCalls: string[];
  }
}

const { width, height } = settingById("390x844");
test.use({ viewport: { width, height }, isMobile: true, hasTouch: true });

function recordRealCalls(): void {
  window.realCalls = [];
  const record = (owner: object, name: string) => {
    Object.defineProperty(owner, name, {
      configurable: true,
      value: () => {
        window.realCalls.push(name);
        return Promise.withResolvers<never>().promise;
      },
    });
  };
  record(CredentialsContainer.prototype, "create");
  record(CredentialsContainer.prototype, "get");
  record(Notification, "requestPermission");
  record(ServiceWorkerContainer.prototype, "register");
  record(ServiceWorkerContainer.prototype, "getRegistration");
  record(PushManager.prototype, "subscribe");
  record(PushManager.prototype, "getSubscription");
  record(StorageManager.prototype, "persist");
  record(Storage.prototype, "setItem");
  record(IDBFactory.prototype, "open");
  record(CacheStorage.prototype, "delete");
}

async function openScreen(page: Page, ref: string) {
  await page.goto(`/design/screen?s=${encodeURIComponent(ref)}`);
  const screen = page.locator(`[data-screen-ready="${ref}"]`);
  await screen.waitFor();
  return screen;
}

test("turning notifications on never reaches the browser's real push", async ({ page }) => {
  await page.addInitScript(recordRealCalls);
  const screen = await openScreen(page, "settings/empty");
  await screen.getByRole("switch", { name: "Receber neste aparelho" }).click();
  await page.getByRole("button", { name: "Ativar" }).click();
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.realCalls)).toEqual([]);
});

test("adding a passkey never reaches the browser's real passkeys", async ({ page }) => {
  await page.addInitScript(recordRealCalls);
  const screen = await openScreen(page, "settings/empty");
  await screen.getByRole("button", { name: "Adicionar chave de acesso" }).click();
  await expect(screen.getByRole("button", { name: "Criando chave de acesso…" })).toBeVisible();
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.realCalls)).toEqual([]);
});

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
  { ref: "sign-in/filled", name: "Continuar com o Google" },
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
