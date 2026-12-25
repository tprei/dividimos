import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

const RECEIPT = {
  merchant: "Bar do Tonho",
  items: [{ description: "Torresmo", quantity: 1, unitPriceCents: 3_371, totalCents: 3_371 }],
  serviceFeeBasisPoints: 1_000,
  fixedFeesCents: 0,
  totalCents: 3_708,
};

async function center(page: Page, role: "link", name: string): Promise<{ x: number; y: number }> {
  const box = await page.getByRole(role, { name, exact: true }).last().boundingBox();
  if (!box) throw new Error(`${name} is not on screen`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function holdAndSlideTo(page: Page, shortcut: string): Promise<void> {
  const plus = await center(page, "link", "Nova conta");
  await page.mouse.move(plus.x, plus.y);
  await page.mouse.down();
  await expect(page.getByRole("dialog", { name: "Nova conta" })).toBeVisible();
  await expect(async () => {
    const target = await center(page, "link", shortcut);
    await page.mouse.move(target.x, target.y);
    await expect(page.getByRole("link", { name: shortcut, exact: true }).last()).toHaveAttribute("data-pointed", { timeout: 500 });
  }).toPass();
  await page.mouse.up();
}

const camera = (page: Page) => page.locator('input[type="file"]:not([capture])');

test("holding the plus and sliding to a new room asks the group, reads the receipt and opens the room", async ({ loginAs, page, seed }) => {
  test.setTimeout(90_000);
  const [host, member] = await Promise.all([
    seed.createUser({ name: "Lia Barros" }),
    seed.createUser({ name: "Otto Reis" }),
  ]);
  await seed.createGroup(host.id, [member.id], "Truco de quinta");
  await page.route("**/api/receipt/ocr", (route) => route.fulfill({ json: RECEIPT }));
  await loginAs(host);

  await holdAndSlideTo(page, "Criar sala");
  await expect(page.getByRole("heading", { name: "Com quem?" })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: /Truco de quinta/ }).click();
  await expect(camera(page)).toBeAttached();
  await page.getByRole("button", { name: "Voltar" }).click();
  await expect(page.getByRole("heading", { name: "Com quem?" })).toBeVisible();
  await page.getByRole("button", { name: /Truco de quinta/ }).click();

  await camera(page).setInputFiles({ name: "recibo.png", mimeType: "image/png", buffer: TINY_PNG });
  await page.getByRole("button", { name: "Processar" }).click();
  await page.getByRole("button", { name: "Criar sala em Truco de quinta" }).click();

  await page.waitForURL(/\/room\//, { timeout: 20_000 });
  await page.getByRole("button", { name: "Marcar Torresmo", exact: true }).click({ timeout: 20_000 });
  await page.getByRole("button", { name: "Fechar conta", exact: true }).click({ timeout: 20_000 });
  await expect(page.getByText("Bar do Tonho em Truco de quinta")).toBeVisible({ timeout: 15_000 });
});

test("a new room goes straight to the camera for someone without groups", async ({ loginAs, page, seed }) => {
  const host = await seed.createUser({ name: "Rui Prado" });
  await loginAs(host);

  await holdAndSlideTo(page, "Criar sala");

  await expect(camera(page)).toBeAttached({ timeout: 15_000 });
  await expect(page.getByRole("heading", { name: "Com quem?" })).toHaveCount(0);
});

test("a photo survives the groups being read again while a new room is scanned", async ({ loginAs, page, seed }) => {
  const host = await seed.createUser({ name: "Rui Prado" });
  await page.route("**/api/receipt/ocr", (route) => route.fulfill({ json: RECEIPT }));
  await loginAs(host);
  await holdAndSlideTo(page, "Criar sala");
  await camera(page).setInputFiles({ name: "recibo.png", mimeType: "image/png", buffer: TINY_PNG });
  await page.getByRole("button", { name: "Processar" }).click();
  await expect(page.getByRole("button", { name: "Criar sala de divisão" })).toBeVisible({ timeout: 15_000 });

  const reread = page.waitForRequest((request) => request.url().includes("/rest/v1/rpc/"));
  await page.evaluate(() => {
    const later = Date.now() + 120_000;
    Date.now = () => later;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await reread;

  await expect(page.getByText("Torresmo").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Com quem?" })).toHaveCount(0);
});

test("Início says the plus can be held, and the next tap goes through and clears it", async ({ loginAs, page, seed }) => {
  const host = await seed.createUser({ name: "Nina Teles" });
  await loginAs(host, { holdHintSeen: false });

  const hint = page.getByText("Segure para mais opções", { exact: true });
  await expect(hint).toBeVisible({ timeout: 15_000 });
  await page.getByRole("link", { name: "Grupos" }).click();

  await expect(page).toHaveURL(/\/app\/groups$/);
  await expect(hint).toHaveCount(0);
  await page.goto("/app");
  await expect(page.getByRole("link", { name: "Escanear nota" })).toBeVisible({ timeout: 15_000 });
  await page.waitForLoadState("networkidle");
  await expect(hint).toHaveCount(0);
});

test("a tap on the plus still opens the bill form", async ({ loginAs, page, seed }) => {
  const host = await seed.createUser({ name: "Iara Melo" });
  await loginAs(host);

  await page.getByRole("link", { name: "Nova conta", exact: true }).click();

  await expect(page).toHaveURL(/\/app\/bill\/new$/);
  await expect(page.getByRole("textbox", { name: "Nome da conta" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("dialog", { name: "Nova conta" })).toHaveCount(0);
});
