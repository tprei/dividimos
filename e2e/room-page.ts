import { devices, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { expect } from "./fixtures";

export function row(page: Page, item: string): Locator {
  return page
    .getByRole("list", { name: "Itens" })
    .locator(":scope > li")
    .filter({ has: page.getByText(item, { exact: true }) });
}

export function footer(page: Page): Locator {
  return page.locator("footer");
}

export function suaParte(page: Page): Locator {
  return footer(page).getByRole("button", { name: /ver cálculo$/ });
}

export function railPerson(page: Page, name: string): Locator {
  return page
    .getByRole("region", { name: "Quem dividiu" })
    .getByRole("button", { name, exact: true });
}

export function phoneContext(browser: Browser, model: "iPhone 13" | "Pixel 5") {
  const { defaultBrowserType, isMobile, ...screen } = devices[model];
  void defaultBrowserType;
  return browser.browserType().name() === "webkit"
    ? screen
    : { ...screen, isMobile };
}

export async function recordClipboard(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const record = (text: string) => {
      window.__copiedText = text;
      return Promise.resolve();
    };
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: record, readText: () => Promise.resolve("") },
    });
  });
}

export async function copyInvitation(page: Page): Promise<string> {
  const invite = page.getByRole("dialog", { name: "Chamar pra sala" });
  await expect(invite).toBeVisible({ timeout: 20_000 });
  await invite.getByRole("button", { name: "Copiar link" }).click();
  await expect(invite.getByRole("button", { name: "Link copiado" })).toBeVisible();
  const invitation = await page.evaluate<string>("window.__copiedText ?? ''");
  await invite.getByRole("button", { name: "Fechar diálogo" }).click();
  await expect(invite).toBeHidden();
  return invitation;
}

export async function waitForRoom(page: Page, items: Locator): Promise<void> {
  await page.waitForURL(/\/room\/[0-9a-f-]{36}/i, { timeout: 20_000 });
  await expect(items).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Reconectando|Sem conexão/)).toBeHidden({ timeout: 20_000 });
}

export async function enterRoom(page: Page, invitation: string, displayName: string): Promise<void> {
  const inviteUrl = new URL(invitation);
  await page.goto(`${inviteUrl.pathname}${inviteUrl.hash}`);
  await page.getByRole("textbox", { name: "Seu nome" }).fill(displayName);
  await page.getByRole("button", { name: "Entrar na sala" }).click();
}
