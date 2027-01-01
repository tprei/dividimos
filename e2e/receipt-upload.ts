import type { Page } from "@playwright/test";

export const RECEIPT_PHOTO = {
  name: "recibo.png",
  mimeType: "image/png",
  buffer: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
    "base64",
  ),
};

export interface ReceiptItem {
  description: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
}

export function receiptFrom(merchant: string, items: ReceiptItem[]) {
  return {
    merchant,
    items: items.map((item) => ({ ...item, splitMode: "per_unit" })),
    printedSubtotalCents: 0,
    adjustments: [],
    totalCents: items.reduce((sum, item) => sum + item.totalCents, 0),
  };
}

export async function scanReceipt(page: Page, path: string, receipt: object): Promise<void> {
  await page.route("**/api/receipt/ocr", (route) => route.fulfill({ json: receipt }));
  await page.goto(path);
  await page.locator('input[type="file"]:not([capture])').setInputFiles(RECEIPT_PHOTO);
  await page.getByRole("button", { name: "Processar" }).click();
}
