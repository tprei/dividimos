import { SHARED_AT_HEADER } from "@/shared/device/shared-image";
import { formatBRL } from "@/shared/kernel/cents";
import { discountedReceipt } from "./receipts";

const WIDTH = 390;

function drawing(height: number, content: string): Blob {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" font-family="system-ui, sans-serif"><rect width="100%" height="100%" fill="#ffffff"/>${content}</svg>`;
  return new Blob([svg], { type: "image/svg+xml" });
}

function text(x: number, y: number, size: number, value: string, more = ""): string {
  return `<text x="${x}" y="${y}" font-size="${size}" fill="#1f2937" ${more}>${value}</text>`;
}

function blank(y: number, width: number): string {
  return `<rect x="24" y="${y}" width="${width}" height="14" rx="7" fill="#e5e7eb"/>`;
}

/** Looks like no real bank's and says it is an example, so nobody can pass it on as a payment. */
export function exampleComprovante(cents: number): Blob {
  const rows = ["Para", "De", "ID da transação"].map((label, index) => {
    const top = 200 + index * 100;
    return `${text(24, top, 14, label)}${blank(top + 16, 200)}${blank(top + 40, 120)}`;
  });
  return drawing(
    760,
    [
      `<rect width="100%" height="160" fill="#24385b"/>`,
      text(24, 46, 18, "Comprovante de transferência", `style="fill:#ffffff"`),
      text(24, 100, 40, formatBRL(cents), `style="fill:#ffffff" font-weight="700"`),
      text(24, 132, 14, "Pix, hoje às 19:48", `style="fill:#ffffff"`),
      ...rows,
      text(20, 620, 72, "EXEMPLO", `font-weight="800" opacity="0.12" transform="rotate(-24 195 600)"`),
    ].join(""),
  );
}

/** An order as a delivery app would show it, with the dishes the reader finds in the previews of a new bill. */
export function exampleOrder(): Blob {
  const { merchant, items, adjustments, totalCents } = discountedReceipt;
  const line = (y: number, label: string, cents: number, more = "") =>
    `${text(24, y, 15, label, more)}${text(WIDTH - 24, y, 15, formatBRL(cents), `text-anchor="end" ${more}`)}`;
  const dishes = items.map((item, index) =>
    line(150 + index * 56, `${item.quantity}x ${item.description}`, item.totalCents),
  );
  const extras = adjustments.map((extra, index) =>
    line(400 + index * 36, extra.label, extra.kind === "discount" ? -extra.amountCents : extra.amountCents),
  );
  return drawing(
    760,
    [
      text(24, 52, 22, "Seu pedido chegou", `font-weight="700"`),
      text(24, 84, 15, merchant ?? ""),
      `<rect x="24" y="108" width="${WIDTH - 48}" height="1" fill="#e5e7eb"/>`,
      ...dishes,
      `<rect x="24" y="362" width="${WIDTH - 48}" height="1" fill="#e5e7eb"/>`,
      ...extras,
      line(496, "Total", totalCents, `font-weight="700"`),
    ].join(""),
  );
}

/** Leaves the image where the service worker would. */
export function shareSample(image: Blob): void {
  const headers = { "Content-Type": image.type, [SHARED_AT_HEADER]: String(Date.now()) };
  Object.defineProperty(window, "caches", {
    configurable: true,
    value: {
      match: () => Promise.resolve(new Response(image, { headers })),
      delete: () => Promise.resolve(true),
    },
  });
}
