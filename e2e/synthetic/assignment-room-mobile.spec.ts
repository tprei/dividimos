import QRCode from "qrcode";
import { devices } from "@playwright/test";
import type { Browser, BrowserContext, Locator, Page } from "@playwright/test";
import { expect, test } from "../fixtures";

/**
 * The reported room defects, exercised on real phone screens: the room would
 * not scroll, there was nowhere to invite anybody, and taking half of a
 * one-unit item made the other half vanish.
 */

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
const ROOM_TIMEOUT = 5_000;
const MERCHANT = "HMSHost Helsinki";
type RoomList = "Itens" | "Ainda sem dono" | "Minha parte";

interface OcrItem {
  description: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
}

/** Two one-unit lines, matching the receipt in the bug report. */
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

function row(page: Page, list: RoomList, description: string): Locator {
  return page
    .getByRole("region", { name: list })
    .locator("li[data-item-id]")
    .filter({ has: page.getByText(description, { exact: true }) });
}

function rowButton(page: Page, list: RoomList, description: string): Locator {
  if (list === "Itens") {
    return row(page, list, description).getByRole("button", {
      name: description,
      exact: true,
    });
  }
  return row(page, list, description).getByRole("button", {
    name: new RegExp(`(Escolher quantidade de|Editar escolhas de) ${description}`),
  });
}

async function recordClipboard(context: BrowserContext): Promise<void> {
  // WebKit refuses the clipboard permissions Chromium grants, so the test
  // records what the app copies instead of reading a real clipboard.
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
  // The invitation opens over the board on arrival, and a modal takes the
  // background out of the accessibility tree, so the wait uses text rather
  // than the heading role.
  await page.waitForURL(/\/room\/[0-9a-f-]{36}/i, { timeout: 20_000 });
  await expect(page.getByText(MERCHANT).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Reconectando.", { exact: false })).toBeHidden({
    timeout: 20_000,
  });
}

/** Scan a receipt and open its room, returning the copied invitation. */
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

function localInvitation(invitation: string): string {
  const url = new URL(invitation);
  return `${url.pathname}${url.hash}`;
}

async function joinAsGuest(page: Page, invitation: string, name: string): Promise<void> {
  await page.goto(localInvitation(invitation));
  await page.getByRole("textbox", { name: "Seu nome" }).fill(name);
  await page.getByRole("button", { name: "Entrar na sala" }).click();
  await waitForRoom(page);
}

async function chooseFraction(
  page: Page,
  list: RoomList,
  description: string,
  fraction: string,
): Promise<Locator> {
  if (list === "Itens") {
    const card = row(page, "Itens", description);
    const toggle = card.getByRole("button", { name: description, exact: true });
    if ((await toggle.getAttribute("aria-expanded")) === "false") {
      await toggle.click();
    }
    const editor = card.getByRole("form", { name: `Dividir ${description}` });
    await editor.getByRole("button", { name: "Limpar" }).click();
    await editor.getByRole("button", { name: "Você", exact: true }).click();
    if (fraction !== "Inteira") {
      const chip = fraction === "Metade" ? "½" : fraction;
      await editor.getByRole("radio", { name: "Ajustar" }).click();
      await editor.getByRole("button", { name: `${chip} para Você`, exact: true }).click();
    }
    return editor;
  }
  await rowButton(page, list, description).click();
  const dialog = page.getByRole("dialog", { name: description });
  await dialog.getByRole("button", { name: fraction, exact: true }).click();
  return dialog;
}

/**
 * Sample the drawn QR back into a module matrix. The three finder patterns sit
 * in the extreme corners of the code area, so the dark-pixel bounding box is
 * exactly that area and each module centre can be read directly.
 */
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


/**
 * A joiner scans the QR on their own phone, so joiner contexts use the real
 * iPhone and Pixel descriptors. WebKit rejects `isMobile`, so that single flag
 * is dropped there while the screen, scale, touch and user agent stay.
 */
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

    // The invitation must be reachable without scrolling the room at all.
    const invite = page.getByRole("button", { name: "Convidar" });
    const viewport = page.viewportSize();
    const box = await invite.boundingBox();
    expect(box).not.toBeNull();
    if (box && viewport) {
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
    }

    // The rendered QR must carry the same invitation the copy button produced.
    // Reading the drawn modules back and comparing them with the library's
    // encoding of that URL is the same check a scanner performs.
    await invite.click();
    const inviteDialog = page.getByRole("dialog", { name: "Sala de itens" });
    await expect(inviteDialog.getByLabel("QR code do convite")).toBeVisible();
    const expected = QRCode.create(invitation, {}).modules;
    await expect
      .poll(() => readQrModules(page, expected.size), { timeout: ROOM_TIMEOUT })
      .toEqual(Array.from(expected.data, (bit) => (bit ? 1 : 0)));
    await inviteDialog.getByRole("button", { name: "Entrar na sala" }).click();

    // A signed-in invitee joins as themselves and never types a name; an
    // anonymous invitee still gets the guest form.
    const memberSession = await newSession(member);
    await memberSession.page.goto(localInvitation(invitation));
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

      // A reload must keep the stored invitation usable and must not rotate it.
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

      // Register the bill and check the signed-in joiner kept an account share
      // and received an ordinary group invitation.
      const toastEditor = await chooseFraction(page, "Itens", "Toast Bacon Egg", "Inteira");
      await toastEditor.getByRole("button", { name: "Salvar divisão" }).click();
      await expect(toastEditor).toBeHidden({ timeout: ROOM_TIMEOUT });
      // Rui takes the latte in his own session.
      await rowButton(memberSession.page, "Ainda sem dono", "Caffe Latte S").click();
      const latte = memberSession.page.getByRole("dialog", { name: "Caffe Latte S" });
      await latte.getByRole("button", { name: "Inteira", exact: true }).click();
      await latte.getByRole("button", { name: /^Peguei / }).click();
      await expect(latte).toBeHidden({ timeout: ROOM_TIMEOUT });
      // The claim reaches the host only by sync, and closing before it lands
      // would leave the latte unclaimed.
      await expect(
        row(page, "Itens", "Caffe Latte S").getByText(/sobrando|Sem dono|incompleto/),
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
    const editor = await chooseFraction(page, "Itens", "Toast Bacon Egg", "Metade");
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
    // Mobile WebKit has no wheel input at all, so there the browser's own
    // "bring this into view" scroll of the same container is the gesture.
    const supportsWheel = !(browserName === "webkit" && isMobile);
    const host = await seed.createUser({ name: "Ana Rolagem" });
    await recordClipboard(context);
    // Phone projects already run a narrow screen; only the desktop project
    // needs shrinking to the smallest size the app supports.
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

    // A real scroll of the room, never an assignment to scrollTop.
    if (supportsWheel) {
      await page.mouse.move(180, 400);
      await page.mouse.wheel(0, 600);
    } else {
      await row(page, "Itens", "Item longo número 12").scrollIntoViewIfNeeded();
    }
    await expect
      .poll(() => scroller.evaluate((node) => node.scrollTop), { timeout: ROOM_TIMEOUT })
      .toBeGreaterThan(0);

    const lastRow = row(page, "Itens", "Item longo número 12");
    await lastRow.scrollIntoViewIfNeeded();
    await expect(lastRow).toBeInViewport();
    const footer = page.getByRole("button", { name: /^Encerrar sala/ });
    await footer.scrollIntoViewIfNeeded();
    await expect(footer).toBeInViewport();

    // Nothing may leak horizontally on the narrowest supported screen.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    // Opening the invitation and inline editor must leave the room scrollable.
    await page.getByRole("button", { name: "Convidar" }).click();
    await page
      .getByRole("dialog", { name: "Sala de itens" })
      .getByRole("button", { name: "Entrar na sala" })
      .click();
    const item = row(page, "Itens", "Item longo número 1");
    await item.getByRole("button", { name: "Item longo número 1", exact: true }).click();
    const editor = item.getByRole("form", { name: "Dividir Item longo número 1" });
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
      await row(page, "Itens", "Item longo número 12").scrollIntoViewIfNeeded();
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

      // Choosing a fraction is a draft. Until it is confirmed the other phone
      // still sees the whole item free.
      const toast = await chooseFraction(page, "Itens", "Toast Bacon Egg", "Metade");
      await expect(
        row(guestPage, "Ainda sem dono", "Toast Bacon Egg").getByText(
          "Inteira",
        ),
      ).toBeVisible();

      // Cancelling keeps the room untouched.
      await page.keyboard.press("Escape");
      await page
        .getByRole("alertdialog", { name: "Descartar as divisões não salvas?" })
        .getByRole("button", { name: "Descartar", exact: true })
        .click();
      await expect(toast).toBeHidden();
      await expect(
        row(guestPage, "Ainda sem dono", "Toast Bacon Egg").getByText(
          "Inteira",
        ),
      ).toBeVisible();

      const confirmed = await chooseFraction(page, "Itens", "Toast Bacon Egg", "Metade");
      await confirmed.getByRole("button", { name: "Salvar divisão" }).click();
      await expect(confirmed).toBeHidden({ timeout: ROOM_TIMEOUT });

      // The reported bug: the other half must stay available, on both phones.
      const toastRow = row(page, "Itens", "Toast Bacon Egg");
      await expect(toastRow.getByText("incompleto")).toBeVisible({ timeout: ROOM_TIMEOUT });
      const toastToggle = toastRow.getByRole("button", {
        name: "Toast Bacon Egg",
        exact: true,
      });
      if ((await toastToggle.getAttribute("aria-expanded")) === "false") {
        await toastToggle.click();
      }
      await expect(toastRow.getByRole("slider", { name: "Parte de Você" })).toHaveAttribute("aria-valuetext", "metade");
      await expect(
        row(guestPage, "Ainda sem dono", "Toast Bacon Egg").getByText(
          "Falta metade",
        ),
      ).toBeVisible({ timeout: ROOM_TIMEOUT });

      const guestHalf = await chooseFraction(
        guestPage,
        "Ainda sem dono",
        "Toast Bacon Egg",
        "Metade",
      );
      await guestHalf.getByRole("button", { name: /^Peguei / }).click();
      await expect(guestHalf).toBeHidden({ timeout: ROOM_TIMEOUT });
      await expect(
        row(page, "Itens", "Toast Bacon Egg").getByText(/sobrando|Sem dono|incompleto/),
      ).toHaveCount(0, { timeout: ROOM_TIMEOUT });

      // Releasing the host's half hands it back rather than wiping the guest's.
      const releaseRow = row(page, "Itens", "Toast Bacon Egg");
      const releaseToggle = releaseRow.getByRole("button", {
        name: "Toast Bacon Egg",
        exact: true,
      });
      if ((await releaseToggle.getAttribute("aria-expanded")) === "false") {
        await releaseToggle.click();
      }
      const release = releaseRow.getByRole("form", { name: "Dividir Toast Bacon Egg" });
      await release.getByRole("radio", { name: "Ajustar" }).click();
      await release.getByRole("button", { name: "Você", exact: true }).click();
      await release.getByRole("button", { name: "Salvar divisão" }).click();
      await expect(release).toBeHidden({ timeout: ROOM_TIMEOUT });
      await expect(
        row(guestPage, "Minha parte", "Toast Bacon Egg").getByText("metade"),
      ).toBeVisible({ timeout: ROOM_TIMEOUT });
      await expect(
        row(guestPage, "Ainda sem dono", "Toast Bacon Egg").getByText(
          "Falta metade",
        ),
      ).toBeVisible({ timeout: ROOM_TIMEOUT });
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

      const third = await chooseFraction(page, "Itens", "Caffe Latte S", "⅓");
      await expect(third.getByRole("slider", { name: "Parte de Você" })).toHaveAttribute("aria-valuetext", "⅓");
      await third.getByRole("button", { name: "Salvar divisão" }).click();
      await expect(third).toBeHidden({ timeout: ROOM_TIMEOUT });

      // A third of one item reads as a third, never as 0,333 or raw ticks.
      const latteRow = row(page, "Itens", "Caffe Latte S");
      await expect(latteRow.getByText("incompleto")).toBeVisible({ timeout: ROOM_TIMEOUT });
      const latteToggle = latteRow.getByRole("button", {
        name: "Caffe Latte S",
        exact: true,
      });
      if ((await latteToggle.getAttribute("aria-expanded")) === "false") {
        await latteToggle.click();
      }
      await expect(latteRow.getByRole("slider", { name: "Parte de Você" })).toHaveAttribute("aria-valuetext", "⅓");

      // The guest asks for more than is left and is told so, keeping the draft.
      await rowButton(guestPage, "Ainda sem dono", "Caffe Latte S").click();
      const guestDialog = guestPage.getByRole("dialog", { name: "Caffe Latte S" });
      await expect(guestDialog.getByRole("button", { name: "Inteira", exact: true })).toHaveCount(0);
      await guestDialog.getByRole("button", { name: /^O resto/ }).click();
      await guestDialog.getByRole("button", { name: /^Peguei / }).click();
      await expect(guestDialog).toBeHidden({ timeout: ROOM_TIMEOUT });
      await expect(
        row(page, "Itens", "Caffe Latte S").getByText(/sobrando|Sem dono|incompleto/),
      ).toHaveCount(0, { timeout: ROOM_TIMEOUT });
    } finally {
      await guestContext.close();
    }
  });
});
