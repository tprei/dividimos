import type { Page } from "@playwright/test";
import type { ToolCall } from "./tool-calls";

export type BrowserCall = Exclude<ToolCall, { name: "report_issue" } | { name: "done" }>;

const ACTION_TIMEOUT_MS = 5_000;
const SNAPSHOT_LIMIT = 8_000;
const NOTICE_LIMIT = 800;
const ERROR_LIMIT = 600;

function limited(text: string, limit: number): string {
  return text.length <= limit ? text : `${text.slice(0, limit)}\n[cortado]`;
}

async function act(page: Page, appOrigin: string, call: BrowserCall): Promise<void> {
  const timeout = ACTION_TIMEOUT_MS;
  switch (call.name) {
    case "snapshot":
      return;
    case "goto":
      await page.goto(new URL(call.path, appOrigin).href, { timeout, waitUntil: "domcontentloaded" });
      return;
    case "back":
      await page.goBack({ timeout, waitUntil: "domcontentloaded" });
      return;
    case "click": {
      const target = call.role
        ? page.getByRole(call.role, { name: call.target, exact: true })
        : page.getByText(call.target, { exact: true });
      const visible = target.filter({ visible: true });
      try {
        await visible.click({ timeout });
      } catch (error) {
        if (!(error instanceof Error) || !error.message.includes("strict mode violation")) throw error;
        await visible.first().click({ timeout });
      }
      return;
    }
    case "fill": {
      const target = call.role
        ? page.getByRole(call.role, { name: call.target, exact: true })
        : page.getByLabel(call.target, { exact: true });
      const visible = target.filter({ visible: true });
      try {
        await visible.fill(call.text, { timeout });
      } catch (error) {
        if (!(error instanceof Error) || !error.message.includes("strict mode violation")) throw error;
        await visible.first().fill(call.text, { timeout });
      }
      return;
    }
    case "press":
      await page.keyboard.press(call.key);
      return;
  }
}

async function observe(page: Page, appOrigin: string, call: BrowserCall): Promise<string> {
  const url = new URL(page.url());
  if (url.origin !== appOrigin) return "A aba saiu do app local. Use goto com /app para voltar.";
  const notices = await page
    .getByRole("alert")
    .or(page.getByRole("status"))
    .filter({ visible: true })
    .allInnerTexts();
  const visibleNotices = notices.map((notice) => notice.trim()).filter((notice) => notice !== "");
  const state = `Página: ${url.pathname}${url.search}\nAvisos: ${limited(visibleNotices.join(" | ") || "nenhum", NOTICE_LIMIT)}`;
  if (call.name !== "snapshot") return `Ação executada. Use snapshot para ler a página inteira.\n${state}`;
  const tree = await page.locator("body").ariaSnapshot({ timeout: ACTION_TIMEOUT_MS });
  return `${state}\n${limited(tree, SNAPSHOT_LIMIT)}`;
}

export async function runBrowserCall(page: Page, appOrigin: string, call: BrowserCall): Promise<string> {
  try {
    await act(page, appOrigin, call);
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return `A ação não foi concluída: ${limited(error.message, ERROR_LIMIT)}`;
  }
  try {
    return await observe(page, appOrigin, call);
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return `Não foi possível ler a página: ${limited(error.message, ERROR_LIMIT)}`;
  }
}
