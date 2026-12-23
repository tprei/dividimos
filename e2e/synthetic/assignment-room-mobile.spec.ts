import QRCode from "qrcode";
import { devices } from "@playwright/test";
import type { Browser, BrowserContext, Locator, Page } from "@playwright/test";
import { expect, test } from "../fixtures";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
const ROOM_TIMEOUT = 5_000;
const MERCHANT = "HMSHost Helsinki";

interface OcrItem {
  description: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
}

const TWO_LINES: OcrItem[] = [
  { description: "Toast Bacon Egg", quantity: 1, unitPriceCents: 690, totalCents: 690 },
  { description: "Caffe Latte S", quantity: 1, unitPriceCents: 510, totalCents: 510 },
];

function longReceipt(): OcrItem[] {
  return Array.from({ length: 12 }, (_, index) => ({
    description: `Item longo número ${index + 1}`,
    quantity: 1,
    unitPriceCents: 100 + index,
    totalCents: 100 + index,
  }));
}

function row(page: Page, description: string): Locator {
  return page
    .getByRole("region", { name: "Por unidade" })
    .locator("li")
    .filter({ has: page.getByText(description, { exact: true }) });
}

function stepper(page: Page, description: string): Locator {
  return row(page, description).getByRole("group", {
    name: `Quantidade de ${description}`,
  });
}

function quantityButton(page: Page, description: string, spoken: string): Locator {
  return stepper(page, description).getByRole("button", {
    name: `${spoken} de ${description}, pegar uma parte`,
  });
}

async function openParts(page: Page, description: string): Promise<Locator> {
  await stepper(page, description)
    .getByRole("button", { name: /pegar uma parte/ })
    .click();
  return row(page, description).getByRole("group", {
    name: `${description}: parte de uma unidade`,
  });
}

async function openEditor(page: Page, description: string): Promise<Locator> {
  await row(page, description)
    .getByRole("button", { name: `Mais opções de ${description}` })
    .click();
  await page.getByRole("button", { name: "Ajustar valores" }).click();
  const editor = page.getByRole("form", { name: `Dividir ${description}` });
  await expect(editor).toBeVisible();
  return editor;
}

async function selectSelf(editor: Locator): Promise<void> {
  const self = editor.getByRole("button", { name: "Você", exact: true });
  if ((await self.getAttribute("aria-pressed")) === "false") await self.click();
}

async function chooseFraction(
  page: Page,
  description: string,
  fraction: "Inteira" | "Metade" | "⅓",
): Promise<Locator> {
  const editor = await openEditor(page, description);
  await editor.getByRole("radio", { name: "Ajustar" }).click();
  await selectSelf(editor);
  if (fraction === "Inteira") {
    await editor.getByRole("slider", { name: "Parte de Você" }).press("End");
  } else {
    const chip = fraction === "Metade" ? "½" : fraction;
    await editor.getByRole("button", { name: `${chip} para Você`, exact: true }).click();
  }
  return editor;
}

async function recordClipboard(context: BrowserContext): Promise<void> {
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

async function stubOcr(page: Page, items: OcrItem[]): Promise<void> {
  const totalCents = items.reduce((sum, item) => sum + item.totalCents, 0);
  await page.route("**/api/receipt/ocr", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        merchant: MERCHANT,
        items,
        serviceFeeBasisPoints: 0,
        fixedFeesCents: 0,
        totalCents,
      }),
    });
  });
  await page.route("**/api/receipt/split-modes", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ modes: items.map(() => "per_unit") }),
    });
  });
}

async function waitForRoom(page: Page): Promise<void> {
  await page.waitForURL(/\/room\/[0-9a-f-]{36}/i, { timeout: 20_000 });
  await expect(page.getByText(MERCHANT).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Reconectando.", { exact: false })).toBeHidden({
    timeout: 20_000,
  });
}

async function openRoom(page: Page, items: OcrItem[]): Promise<string> {
  await stubOcr(page, items);
  await page.goto("/app/bill/new?scan=true");
  await page.locator('input[type="file"]:not([capture])').setInputFiles({
    name: "recibo.png",
    mimeType: "image/png",
    buffer: TINY_PNG,
  });
  await page.getByRole("button", { name: "Processar" }).click();
  await expect(page.getByRole("heading", { name: "Recibo" })).toBeVisible({
    timeout: 20_000,
  });
  await page.getByRole("button", { name: "Criar sala de divisão" }).click();
  await waitForRoom(page);

  const invite = page.getByRole("dialog", { name: "Sala de itens" });
  await expect(invite).toBeVisible();
  await invite.getByRole("button", { name: "Copiar link" }).click();
  await expect(invite.getByRole("button", { name: "Link copiado" })).toBeVisible();
  const invitation = await page.evaluate<string>("window.__copiedText ?? ''");
  await invite.getByRole("button", { name: "Entrar na sala" }).click();
  await expect(invite).toBeHidden();
  return invitation;
}

async function joinAsGuest(page: Page, invitation: string, name: string): Promise<void> {
  const inviteUrl = new URL(invitation);
  await page.goto(`${inviteUrl.pathname}${inviteUrl.hash}`);
  await page.getByRole("textbox", { name: "Seu nome" }).fill(name);
  await page.getByRole("button", { name: "Entrar na sala" }).click();
  await waitForRoom(page);
}

async function readQrModules(page: Page, size: number): Promise<number[]> {
  return page.evaluate((moduleCount) => {
    const canvas = document.querySelector<HTMLCanvasElement>(
      'canvas[aria-label="QR code do convite"]',
    );
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return [];
    const { width, height } = canvas;
    const { data } = context.getImageData(0, 0, width, height);
    const isDark = (x: number, y: number) => data[(y * width + x) * 4] < 128;
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (!isDark(x, y)) continue;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
    if (maxX < 0) return [];
    const cell = (maxX - minX + 1) / moduleCount;
    const modules: number[] = [];
    for (let row = 0; row < moduleCount; row += 1) {
      for (let column = 0; column < moduleCount; column += 1) {
        const x = Math.floor(minX + (column + 0.5) * cell);
        const y = Math.floor(minY + (row + 0.5) * cell);
        modules.push(isDark(x, y) ? 1 : 0);
      }
    }
    return modules;
  }, size);
}

function phoneContext(browser: Browser, model: "iPhone 13" | "Pixel 5") {
  const { defaultBrowserType, isMobile, ...screen } = devices[model];
  void defaultBrowserType;
  return browser.browserType().name() === "webkit"
    ? screen
    : { ...screen, isMobile };
}

test.describe("Assignment room on a phone", () => {
  test.setTimeout(180_000);

  test("brings an account and a guest in from the first screen", async ({
    adminClient,
    browser,
    context,
    loginAs,
    newSession,
    openContext,
    page,
    seed,
  }) => {
    const host = await seed.createUser({ name: "Ana Anfitriã" });
    const member = await seed.createUser({ name: "Rui Conectado" });
    let guestContext: BrowserContext | null = null;

    await recordClipboard(context);
    await loginAs(host, { navigate: false });
    const invitation = await openRoom(page, TWO_LINES);
    const roomId = new URL(page.url()).pathname.split("/").at(-1) as string;
    expect(invitation).toMatch(new RegExp(`/room/${roomId}#armj1_`));

    const invite = page.getByRole("button", { name: "Convidar" });
    const viewport = page.viewportSize();
    const box = await invite.boundingBox();
    expect(box).not.toBeNull();
    if (box && viewport) {
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
    }

    await invite.click();
    const inviteDialog = page.getByRole("dialog", { name: "Sala de itens" });
    await expect(inviteDialog.getByLabel("QR code do convite")).toBeVisible();
    const expected = QRCode.create(invitation, {}).modules;
    await expect
      .poll(() => readQrModules(page, expected.size), { timeout: ROOM_TIMEOUT })
      .toEqual(Array.from(expected.data, (bit) => (bit ? 1 : 0)));
    await inviteDialog.getByRole("button", { name: "Entrar na sala" }).click();

    const memberSession = await newSession(member);
    const memberInviteUrl = new URL(invitation);
    await memberSession.page.goto(`${memberInviteUrl.pathname}${memberInviteUrl.hash}`);
    await expect(
      memberSession.page.getByText(`Entrar como ${member.name.split(" ")[0]}`),
    ).toBeVisible({ timeout: 20_000 });
    await expect(
      memberSession.page.getByRole("textbox", { name: "Seu nome" }),
    ).toHaveCount(0);
    await memberSession.page.getByRole("button", { name: "Entrar na sala" }).click();
    await waitForRoom(memberSession.page);

    guestContext = await openContext(phoneContext(browser, "Pixel 5"));
    const guestPage = await guestContext.newPage();
    try {
      await joinAsGuest(guestPage, invitation, "Bia Convidada");

      const roster = page.getByRole("region", { name: "Na sala" });
      await expect(roster.getByRole("button", { name: host.name })).toBeVisible({
        timeout: ROOM_TIMEOUT,
      });
      await expect(roster.getByRole("button", { name: member.name, exact: true })).toBeVisible({
        timeout: ROOM_TIMEOUT,
      });
      await expect(roster.getByRole("button", { name: "Bia Convidada", exact: true })).toBeVisible({
        timeout: ROOM_TIMEOUT,
      });

      const participants = await adminClient
        .from("assignment_room_participants")
        .select("user_id,person_ct")
        .eq("room_id", roomId);
      const rows = participants.data ?? [];
      expect(rows.map((row) => row.user_id)).toContain(member.id);
      expect(rows.filter((row) => row.user_id === null)).toHaveLength(1);
      expect(rows.map((row) => row.person_ct)).not.toContain(null);

      await page.reload();
      await waitForRoom(page);
      await page.getByRole("button", { name: "Convidar" }).click();
      await page.getByRole("dialog", { name: "Sala de itens" })
        .getByRole("button", { name: "Copiar link" })
        .click();
      expect(await page.evaluate<string>("window.__copiedText ?? ''")).toBe(invitation);
      await page
        .getByRole("dialog", { name: "Sala de itens" })
        .getByRole("button", { name: "Entrar na sala" })
        .click();

      const toastEditor = await chooseFraction(page, "Toast Bacon Egg", "Inteira");
      await toastEditor.getByRole("button", { name: "Salvar divisão" }).click();
      await expect(toastEditor).toBeHidden({ timeout: ROOM_TIMEOUT });
      await stepper(memberSession.page, "Caffe Latte S")
        .getByRole("button", { name: "Pegar o item inteiro" })
        .click();
      await expect(
        row(page, "Caffe Latte S").getByText(/sem dono/),
      ).toHaveCount(0, { timeout: ROOM_TIMEOUT });

      await page.getByRole("button", { name: /^Encerrar sala/ }).click();
      await expect(
        page.getByRole("heading", { name: "Revisão" }),
      ).toBeVisible({ timeout: ROOM_TIMEOUT });
      const payerSection = page.getByRole("region", { name: /Quem pagou/ });
      await payerSection.getByRole("button").filter({ hasText: host.name }).click();
      await page.getByRole("button", { name: /^Registrar conta/ }).click();
      await expect(page.getByText("Conta registrada").first()).toBeVisible({
        timeout: 20_000,
      });
      const recorded = page.getByRole("region", { name: "Conta registrada" });
      await expect(recorded.locator("img[src^='data:image/webp']").first()).toBeVisible();

      const roomRow = await adminClient
        .from("assignment_rooms")
        .select("ledger_expense_id")
        .eq("id", roomId)
        .single();
      const expenseId = roomRow.data?.ledger_expense_id;
      if (typeof expenseId !== "string") throw new Error("Finalized room has no expense");
      const detail = await seed.getExpense(host.id, expenseId);
      expect(detail.current.payload.participants).toContainEqual({ kind: "user", userId: member.id });
      const membership = await adminClient
        .from("group_members")
        .select("status")
        .eq("group_id", detail.expense.groupId)
        .eq("user_id", member.id)
        .single();
      expect(membership.data?.status).toBe("invited");
    } finally {
      await guestContext?.close();
    }
  });

  test("keeps the inline split editor within a phone viewport", async ({
    context, loginAs, page, seed,
  }) => {
    const host = await seed.createUser({ name: "Ana Simetria" });
    await page.setViewportSize({ width: 360, height: 740 });
    await recordClipboard(context);
    await loginAs(host, { navigate: false });
    await openRoom(page, TWO_LINES);
    const editor = await chooseFraction(page, "Toast Bacon Egg", "Metade");
    const save = editor.getByRole("button", { name: "Salvar divisão" });
    await save.scrollIntoViewIfNeeded();
    await expect(save).toBeInViewport();
    const box = await editor.boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(360);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0);
    await save.click();
    await expect(editor).toBeHidden({ timeout: ROOM_TIMEOUT });
  });

  test("scrolls a long room and keeps the footer reachable", async ({
    browserName,
    context,
    isMobile,
    loginAs,
    page,
    seed,
  }) => {
    const supportsWheel = !(browserName === "webkit" && isMobile);
    const host = await seed.createUser({ name: "Ana Rolagem" });
    await recordClipboard(context);
    const projectViewport = page.viewportSize();
    if ((projectViewport?.width ?? 0) > 420) {
      await page.setViewportSize({ width: 360, height: 740 });
    }
    await loginAs(host, { navigate: false });
    await openRoom(page, longReceipt());

    const scroller = page.locator('[data-testid="room-scroll"]');
    const metrics = await scroller.evaluate((node) => ({
      scrollHeight: node.scrollHeight,
      clientHeight: node.clientHeight,
    }));
    expect(metrics.scrollHeight).toBeGreaterThan(metrics.clientHeight);

    if (supportsWheel) {
      await page.mouse.move(180, 400);
      await page.mouse.wheel(0, 600);
    } else {
      await row(page, "Item longo número 12").scrollIntoViewIfNeeded();
    }
    await expect
      .poll(() => scroller.evaluate((node) => node.scrollTop), { timeout: ROOM_TIMEOUT })
      .toBeGreaterThan(0);

    const lastRow = row(page, "Item longo número 12");
    await lastRow.scrollIntoViewIfNeeded();
    await expect(lastRow).toBeInViewport();
    const footer = page.getByRole("button", { name: /^Revisar \d+ pendências?$/ });
    await footer.scrollIntoViewIfNeeded();
    await expect(footer).toBeInViewport();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    await page.getByRole("button", { name: "Convidar" }).click();
    await page
      .getByRole("dialog", { name: "Sala de itens" })
      .getByRole("button", { name: "Entrar na sala" })
      .click();
    const editor = await openEditor(page, "Item longo número 1");
    await editor.getByRole("button", { name: "Cancelar" }).click();
    await expect(editor).toBeHidden();

    const after = await scroller.evaluate((node) => ({
      scrollHeight: node.scrollHeight,
      clientHeight: node.clientHeight,
    }));
    expect(after.scrollHeight).toBeGreaterThan(after.clientHeight);
    if (supportsWheel) {
      await page.mouse.wheel(0, 400);
    } else {
      await row(page, "Item longo número 12").scrollIntoViewIfNeeded();
    }
    await expect
      .poll(() => scroller.evaluate((node) => node.scrollTop), { timeout: ROOM_TIMEOUT })
      .toBeGreaterThan(0);
  });

  test("splits one item into halves without losing the remainder", async ({
    browser,
    context,
    loginAs,
    openContext,
    page,
    seed,
  }) => {
    const host = await seed.createUser({ name: "Ana Metade" });
    await recordClipboard(context);
    await loginAs(host, { navigate: false });
    const invitation = await openRoom(page, TWO_LINES);

    const guestContext = await openContext(phoneContext(browser, "iPhone 13"));
    const guestPage = await guestContext.newPage();
    try {
      await joinAsGuest(guestPage, invitation, "Bia Metade");

      const guestWhole = stepper(guestPage, "Toast Bacon Egg").getByRole("button", {
        name: "Pegar o item inteiro",
      });
      await expect(guestWhole).toBeEnabled({ timeout: ROOM_TIMEOUT });

      const toast = await chooseFraction(page, "Toast Bacon Egg", "Metade");
      await expect(guestWhole).toBeEnabled();
      await page.keyboard.press("Escape");
      await page
        .getByRole("alertdialog", { name: "Descartar as divisões não salvas?" })
        .getByRole("button", { name: "Descartar", exact: true })
        .click();
      await expect(toast).toBeHidden();
      await expect(guestWhole).toBeEnabled();

      const confirmed = await chooseFraction(page, "Toast Bacon Egg", "Metade");
      await expect(
        confirmed.getByRole("slider", { name: "Parte de Você" }),
      ).toHaveAttribute("aria-valuetext", "metade");
      await expect(confirmed.getByText("Falta metade")).toBeVisible();
      await confirmed.getByRole("button", { name: "Salvar divisão" }).click();
      await expect(confirmed).toBeHidden({ timeout: ROOM_TIMEOUT });

      await expect(row(page, "Toast Bacon Egg").getByText("1/2 sem dono")).toBeVisible({
        timeout: ROOM_TIMEOUT,
      });
      await expect(guestWhole).toBeDisabled({ timeout: ROOM_TIMEOUT });

      const guestParts = await openParts(guestPage, "Toast Bacon Egg");
      await guestParts.getByRole("button", { name: "Metade" }).click();
      await expect(quantityButton(guestPage, "Toast Bacon Egg", "metade")).toBeVisible({
        timeout: ROOM_TIMEOUT,
      });
      await expect(row(guestPage, "Toast Bacon Egg").getByText("Você paga")).toBeVisible({
        timeout: ROOM_TIMEOUT,
      });
      await expect(row(page, "Toast Bacon Egg").getByText(/sem dono/)).toHaveCount(0, {
        timeout: ROOM_TIMEOUT,
      });

      const release = await openEditor(page, "Toast Bacon Egg");
      await release.getByRole("radio", { name: "Ajustar" }).click();
      await selectSelf(release);
      await release.getByRole("slider", { name: "Parte de Você" }).press("Home");
      await release.getByRole("button", { name: "Salvar divisão" }).click();
      await expect(release).toBeHidden({ timeout: ROOM_TIMEOUT });
      await expect(quantityButton(guestPage, "Toast Bacon Egg", "metade")).toBeVisible({
        timeout: ROOM_TIMEOUT,
      });
      await expect(row(page, "Toast Bacon Egg").getByText("1/2 sem dono")).toBeVisible({
        timeout: ROOM_TIMEOUT,
      });
    } finally {
      await guestContext.close();
    }
  });

  test("keeps a third exact and refuses a colliding claim", async ({
    browser,
    context,
    loginAs,
    openContext,
    page,
    seed,
  }) => {
    const host = await seed.createUser({ name: "Ana Terço" });
    await recordClipboard(context);
    await loginAs(host, { navigate: false });
    const invitation = await openRoom(page, TWO_LINES);

    const guestContext = await openContext(phoneContext(browser, "iPhone 13"));
    const guestPage = await guestContext.newPage();
    try {
      await joinAsGuest(guestPage, invitation, "Bia Terço");

      const third = await chooseFraction(page, "Caffe Latte S", "⅓");
      await expect(third.getByRole("slider", { name: "Parte de Você" })).toHaveAttribute("aria-valuetext", "⅓");
      await third.getByRole("button", { name: "Salvar divisão" }).click();
      await expect(third).toBeHidden({ timeout: ROOM_TIMEOUT });

      await expect(row(page, "Caffe Latte S").getByText("2/3 sem dono")).toBeVisible({
        timeout: ROOM_TIMEOUT,
      });

      const guestPlus = stepper(guestPage, "Caffe Latte S").getByRole("button", {
        name: "Pegar o item inteiro",
      });
      await expect(guestPlus).toBeDisabled({ timeout: ROOM_TIMEOUT });

      const latteParts = await openParts(guestPage, "Caffe Latte S");
      await latteParts.getByRole("button", { name: /^O resto/ }).click();
      await expect(quantityButton(guestPage, "Caffe Latte S", "2/3")).toBeVisible({
        timeout: ROOM_TIMEOUT,
      });
      await expect(row(page, "Caffe Latte S").getByText(/sem dono/)).toHaveCount(0, {
        timeout: ROOM_TIMEOUT,
      });
    } finally {
      await guestContext.close();
    }
  });
});
