import { expect, type Page } from "@playwright/test";
import type { Visit } from "./screen";

export interface ReceiptItem {
  description: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
}

export interface Receipt {
  merchant: string;
  items: ReceiptItem[];
}

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
const ROOM_URL = /\/room\/[0-9a-f-]{36}/i;
const ROOM_READY_MS = 20_000;

export async function runRoom(page: Page, receipt: Receipt, visit: Visit): Promise<void> {
  await stubOcr(page, receipt);
  await visit({
    id: "/app/bill/new#recibo",
    open: () => scanReceipt(page),
    ready: page.getByRole("heading", { name: "Recibo", exact: true }),
  });
  await visit({
    id: "/room/:id#convite",
    open: () => createRoom(page, receipt.merchant),
    ready: page.getByRole("dialog", { name: "Chamar pra sala" }),
  });
  await dismissInvitation(page);
  await visit({ id: "/room/:id#sala", ready: page.getByText(receipt.merchant).first() });
}

async function stubOcr(page: Page, receipt: Receipt): Promise<void> {
  const totalCents = receipt.items.reduce((sum, item) => sum + item.totalCents, 0);
  await page.route("**/api/receipt/ocr", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        merchant: receipt.merchant,
        items: receipt.items,
        serviceFeeBasisPoints: 0,
        fixedFeesCents: 0,
        totalCents,
      }),
    }),
  );
  await page.route("**/api/receipt/split-modes", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ modes: receipt.items.map(() => "per_unit") }),
    }),
  );
}

async function scanReceipt(page: Page): Promise<void> {
  await page.goto("/app/bill/new?scan=true");
  await page.locator('input[type="file"]:not([capture])').setInputFiles({
    name: "recibo.png",
    mimeType: "image/png",
    buffer: TINY_PNG,
  });
  await page.getByRole("button", { name: "Processar" }).click();
}

async function createRoom(page: Page, merchant: string): Promise<void> {
  await page.getByRole("button", { name: "Criar sala de divisão" }).click();
  await page.waitForURL(ROOM_URL, { timeout: ROOM_READY_MS });
  await expect(page.getByText(merchant).first()).toBeVisible({ timeout: ROOM_READY_MS });
  await expect(page.getByText("Reconectando.", { exact: false })).toBeHidden({
    timeout: ROOM_READY_MS,
  });
}

async function dismissInvitation(page: Page): Promise<void> {
  const invite = page.getByRole("dialog", { name: "Chamar pra sala" });
  await invite.getByRole("button", { name: "Copiar link" }).click();
  await expect(invite.getByRole("button", { name: "Link copiado" })).toBeVisible();
  await invite.getByRole("button", { name: "Fechar diálogo" }).click();
  await expect(invite).toBeHidden();
}
