import QRCode from "qrcode";
import { devices, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { expect, loginInContext, test } from "../fixtures";
import { RECEIPT_PHOTO } from "../receipt-upload";

const ROOM_TIMEOUT = 10_000;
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

const THIRDS_AND_COOKIES: OcrItem[] = [
  { description: "Caffe Latte S", quantity: 1, unitPriceCents: 510, totalCents: 510 },
  { description: "Cookie", quantity: 7, unitPriceCents: 100, totalCents: 700 },
];

const THREE_JUICES: OcrItem[] = [
  { description: "Suco de laranja", quantity: 3, unitPriceCents: 900, totalCents: 2_700 },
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
    .getByRole("list", { name: "Itens" })
    .locator(":scope > li")
    .filter({ has: page.getByText(description, { exact: true }) });
}

async function pick(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name, exact: true }).click();
}

function footer(page: Page): Locator {
  return page.locator("footer");
}

function suaParte(page: Page): Locator {
  return footer(page).getByRole("button", { name: /ver cálculo$/ });
}

function railPerson(page: Page, name: string): Locator {
  return page
    .getByRole("region", { name: "Quem dividiu" })
    .getByRole("button", { name, exact: true });
}

async function openSplit(page: Page, description: string, owners: string): Promise<Locator> {
  await pick(page, `${description}, de ${owners}`);
  const panel = page.getByRole("group", { name: `Divisão de ${description}` });
  await expect(panel).toBeVisible();
  return panel;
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
        items: items.map((item) => ({ ...item, splitMode: "per_unit" })),
        serviceFeeBasisPoints: 0,
        fixedFeesCents: 0,
        totalCents,
      }),
    });
  });
}

async function waitForRoom(page: Page): Promise<void> {
  await page.waitForURL(/\/room\/[0-9a-f-]{36}/i, { timeout: 20_000 });
  await expect(page.getByTestId("room-scroll").locator('ul[aria-label="Itens"]')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Reconectando|Sem conexão/)).toBeHidden({
    timeout: 20_000,
  });
}

async function openRoom(page: Page, items: OcrItem[]): Promise<string> {
  await stubOcr(page, items);
  await page.goto("/app/bill/new?scan=true");
  await page.locator('input[type="file"]:not([capture])').setInputFiles(RECEIPT_PHOTO);
  await page.getByRole("button", { name: "Processar" }).click();
  await page.getByRole("button", { name: "Criar sala de divisão" }).click();
  await waitForRoom(page);

  const invite = page.getByRole("dialog", { name: "Chamar pra sala" });
  await expect(invite).toBeVisible();
  await invite.getByRole("button", { name: "Copiar link" }).click();
  await expect(invite.getByRole("button", { name: "Link copiado" })).toBeVisible();
  const invitation = await page.evaluate<string>("window.__copiedText ?? ''");
  await invite.getByRole("button", { name: "Fechar diálogo" }).click();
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

async function interceptRoomTopic(page: Page): Promise<() => void> {
  let closeTopic = (): void => {
    throw new Error("the page never joined a room topic");
  };
  await page.routeWebSocket(/\/realtime\//, (phone) => {
    const server = phone.connectToServer();
    phone.onMessage((message) => {
      const [joinRef, , topic, event] = JSON.parse(String(message)) as string[];
      if (event === "phx_join" && topic.startsWith("realtime:assignment:")) {
        closeTopic = () => phone.send(JSON.stringify([joinRef, joinRef, topic, "phx_close", {}]));
      }
      server.send(message);
    });
  });
  return () => closeTopic();
}

async function readQrModules(page: Page, size: number): Promise<number[]> {
  return page.evaluate((moduleCount) => {
    const shape = document
      .querySelector<SVGPathElement>('svg[role="img"][aria-label="QR code do convite"] path')
      ?.getAttribute("d");
    if (!shape) return [];
    const modules = new Array<number>(moduleCount * moduleCount).fill(0);
    for (const [, startText, rowText, lengthText] of shape.matchAll(/M(\d+) (\d+)h(\d+)v1H\d+z/g)) {
      const start = Number(startText);
      const row = Number(rowText);
      for (let column = start; column < start + Number(lengthText); column += 1) {
        modules[row * moduleCount + column] = 1;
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
    const inviteDialog = page.getByRole("dialog", { name: "Chamar pra sala" });
    await expect(inviteDialog.getByLabel("QR code do convite")).toBeVisible();
    const expected = QRCode.create(invitation, {}).modules;
    await expect
      .poll(() => readQrModules(page, expected.size), { timeout: ROOM_TIMEOUT })
      .toEqual(Array.from(expected.data, (bit) => (bit ? 1 : 0)));
    await inviteDialog.getByRole("button", { name: "Fechar diálogo" }).click();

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

      for (const name of ["Rui", "Bia"]) {
        await expect(railPerson(page, name)).toBeVisible({ timeout: ROOM_TIMEOUT });
      }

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
      await page.getByRole("dialog", { name: "Chamar pra sala" })
        .getByRole("button", { name: "Copiar link" })
        .click();
      expect(await page.evaluate<string>("window.__copiedText ?? ''")).toBe(invitation);
      await page
        .getByRole("dialog", { name: "Chamar pra sala" })
        .getByRole("button", { name: "Fechar diálogo" })
        .click();

      await pick(page, "Marcar Toast Bacon Egg");
      await pick(memberSession.page, "Marcar Caffe Latte S");
      await pick(page, "Fechar conta");
      await expect(
        page.getByRole("heading", { name: "Revisão" }),
      ).toBeVisible({ timeout: ROOM_TIMEOUT });
      const payerSection = page.getByRole("region", { name: /Quem pagou/ });
      await expect(payerSection).toContainText("Você");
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
      expect(membership.data?.status).toBe("accepted");
      await memberSession.page.getByRole("button", { name: "Ver conta" }).click();
      await memberSession.page.waitForURL(`**/app/bill/${expenseId}`, { timeout: 20_000 });
    } finally {
      await guestContext?.close();
    }
  });

  test("keeps showing a claimer their part once the host puts their account on the bill", async ({
    browser, context, loginAs, openContext, page, seed,
  }) => {
    const host = await seed.createUser({ name: "Odete Ramos" });
    const claimer = await seed.createUser({ name: "Ciro Nunes" });
    await recordClipboard(context);
    await loginAs(host, { navigate: false });
    const invitation = await openRoom(page, TWO_LINES);
    const roomPath = new URL(page.url()).pathname;

    const guestContext = await openContext(phoneContext(browser, "Pixel 5"));
    const guestPage = await guestContext.newPage();
    try {
      await joinAsGuest(guestPage, invitation, "Cirinho");
      await pick(guestPage, "Marcar Caffe Latte S");
      await expect(row(page, "Caffe Latte S").getByText("De Cirinho")).toHaveCount(1, { timeout: ROOM_TIMEOUT });
      await pick(page, "Marcar Toast Bacon Egg");
      await pick(page, "Fechar conta");
      await page.getByRole("button", { name: /^Registrar conta/ }).click({ timeout: ROOM_TIMEOUT });
      await expect(page.getByText("Conta registrada").first()).toBeVisible({ timeout: 20_000 });

      await loginInContext(guestContext, guestPage, claimer);
      await guestPage.goto(roomPath);
      await guestPage.getByRole("button", { name: "Vincular minha parte e ver conta" }).click({ timeout: 20_000 });
      await guestPage.waitForURL(/\/app\/bill\/[0-9a-f-]{36}$/, { timeout: 20_000 });
      const billPath = new URL(guestPage.url()).pathname;

      await page.goto(billPath);
      await page.getByRole("button", { name: "Editar conta" }).click({ timeout: 20_000 });
      await page.getByRole("button", { name: /^Divide/ }).click({ timeout: 20_000 });
      const people = page.getByRole("list", { name: "Quem participou" });
      await expect(people.getByRole("button", { name: "Ciro", exact: true })).toBeVisible({ timeout: 20_000 });
      await expect(people.getByRole("button", { name: "Cirinho", exact: true })).toHaveCount(0, { timeout: 20_000 });
      await page.getByRole("button", { name: "Outra pessoa" }).click();
      await page.getByRole("button", { name: "Adicionar Ciro Nunes" }).click();
      await page.getByRole("button", { name: "Salvar alterações" }).click();
      await expect(page).toHaveURL(new RegExp(`${billPath}$`), { timeout: 20_000 });
      const { current } = await seed.getExpense(host.id, billPath.split("/").at(-1) as string);
      expect(current.versionNo).toBe(2);
      expect(current.payload.participants).toContainEqual({ kind: "user", userId: claimer.id });

      await guestPage.goto(roomPath);
      await expect(guestPage.getByRole("region", { name: "Sua parte" })).toContainText(/R\$\s*5,10/, { timeout: 20_000 });
    } finally {
      await guestContext.close();
    }
  });

  test("lets a guest in after the signal drops while joining", async ({
    adminClient, browser, context, loginAs, openContext, page, seed,
  }) => {
    const host = await seed.createUser({ name: "Ana Sinal" });
    await recordClipboard(context);
    await loginAs(host, { navigate: false });
    const invitation = await openRoom(page, TWO_LINES);
    const roomId = new URL(page.url()).pathname.split("/").at(-1) as string;
    const { pathname, hash } = new URL(invitation);
    const tapContext = await openContext(phoneContext(browser, "iPhone 13"));
    const reloadContext = await openContext(phoneContext(browser, "Pixel 5"));

    const askOffline = async (guestContext: BrowserContext, name: string) => {
      const guestPage = await guestContext.newPage();
      await guestPage.goto(`${pathname}${hash}`);
      await guestPage.getByRole("textbox", { name: "Seu nome" }).fill(name);
      await guestContext.setOffline(true);
      await guestPage.getByRole("button", { name: "Entrar na sala" }).click();
      await expect(
        guestPage.getByText("Sem conexão. Você pode tentar de novo quando a internet voltar."),
      ).toBeVisible({ timeout: ROOM_TIMEOUT });
      await guestContext.setOffline(false);
      return guestPage;
    };

    try {
      const tapPage = await askOffline(tapContext, "Bia Sinal");
      await tapPage.getByRole("button", { name: "Entrar na sala" }).click();
      await waitForRoom(tapPage);

      const reloadPage = await askOffline(reloadContext, "Caio Sinal");
      reloadPage.on("dialog", (dialog) => void dialog.accept());
      await reloadPage.reload();
      await reloadPage.getByRole("textbox", { name: "Seu nome" }).fill("Caio Sinal");
      await reloadPage.getByRole("button", { name: "Entrar na sala" }).click();
      await waitForRoom(reloadPage);

      for (const name of ["Bia", "Caio"]) {
        await expect(railPerson(page, name)).toBeVisible({ timeout: ROOM_TIMEOUT });
      }
      const { data } = await adminClient
        .from("assignment_room_participants")
        .select("id")
        .eq("room_id", roomId);
      expect(data).toHaveLength(3);
    } finally {
      await Promise.all([tapContext.close(), reloadContext.close()]);
    }
  });

  test("shares a link that works after the signal drops while changing it", async ({
    browser, context, loginAs, openContext, page, seed,
  }) => {
    const host = await seed.createUser({ name: "Jussara Sinal" });
    await recordClipboard(context);
    await loginAs(host, { navigate: false });
    const invitation = await openRoom(page, TWO_LINES);
    await page.route("**/rest/v1/rpc/rotate_assignment_room_join", (route) => route.abort(), { times: 1 });

    await page.getByRole("button", { name: "Convidar" }).click();
    const invite = page.getByRole("dialog", { name: "Chamar pra sala" });
    await invite.getByRole("button", { name: "Novo link" }).click();
    await page
      .getByRole("alertdialog", { name: "Trocar o link?" })
      .getByRole("button", { name: "Trocar link" })
      .click();
    const copy = invite.getByRole("button", { name: /^(Copiar link|Link copiado)$/ });
    const copied = async () => {
      await copy.click();
      return page.evaluate<string>("window.__copiedText ?? ''");
    };
    await expect.poll(copied, { timeout: ROOM_TIMEOUT }).not.toBe(invitation);
    const replacement = await copied();
    await invite.getByRole("button", { name: "Fechar diálogo" }).click();

    const guestContext = await openContext(phoneContext(browser, "iPhone 13"));
    try {
      await joinAsGuest(await guestContext.newPage(), replacement, "Otávio Sinal");
      await expect(railPerson(page, "Otávio")).toBeVisible({ timeout: ROOM_TIMEOUT });
    } finally {
      await guestContext.close();
    }
  });

  test("lets a removed guest back in with the new link while the room is still on screen", async ({
    browser, context, loginAs, openContext, page, seed,
  }) => {
    const host = await seed.createUser({ name: "Genivaldo Reis" });
    await recordClipboard(context);
    await loginAs(host, { navigate: false });
    const invitation = await openRoom(page, TWO_LINES);
    const guestContext = await openContext(phoneContext(browser, "Pixel 5"));
    try {
      const guestPage = await guestContext.newPage();
      await joinAsGuest(guestPage, invitation, "Zulmira Volta");

      await page.getByRole("button", { name: /^Zulmira, R\$\s*0,00 mais opções$/ }).click();
      await pick(page, "Tirar da sala");
      await page
        .getByRole("alertdialog", { name: "Tirar Zulmira da sala?" })
        .getByRole("button", { name: "Tirar", exact: true })
        .click();
      await expect(guestPage.getByRole("heading", { name: "Não dá pra abrir essa sala" })).toBeVisible({
        timeout: ROOM_TIMEOUT,
      });
      await expect(page.getByRole("button", { name: /Zulmira/ })).toHaveCount(0, { timeout: ROOM_TIMEOUT });

      await page.getByRole("button", { name: "Convidar" }).click();
      const invite = page.getByRole("dialog", { name: "Chamar pra sala" });
      await invite.getByRole("button", { name: "Copiar link" }).click();
      await expect(invite.getByRole("button", { name: "Link copiado" })).toBeVisible();
      const replacement = await page.evaluate<string>("window.__copiedText ?? ''");
      expect(replacement).not.toBe(invitation);
      await invite.getByRole("button", { name: "Fechar diálogo" }).click();

      const { pathname, hash } = new URL(replacement);
      await guestPage.evaluate((link) => window.location.replace(link), `${pathname}${hash}`);
      await guestPage.getByRole("textbox", { name: "Seu nome" }).fill("Zulmira Volta");
      await guestPage.getByRole("button", { name: "Entrar na sala" }).click();
      await waitForRoom(guestPage);
      await expect(railPerson(page, "Zulmira")).toBeVisible({ timeout: ROOM_TIMEOUT });
    } finally {
      await guestContext.close();
    }
  });

  test("shows the host what guests pick after the server closes the room's live channel", async ({
    browser, context, loginAs, openContext, page, seed,
  }) => {
    const host = await seed.createUser({ name: "Jurema Falcão" });
    await recordClipboard(context);
    const closeRoomTopic = await interceptRoomTopic(page);
    await loginAs(host, { navigate: false });
    const invitation = await openRoom(page, TWO_LINES);
    const guestContext = await openContext(phoneContext(browser, "Pixel 5"));
    try {
      const guestPage = await guestContext.newPage();
      await joinAsGuest(guestPage, invitation, "Nivaldo Reabre");
      await expect(railPerson(page, "Nivaldo")).toBeVisible({ timeout: ROOM_TIMEOUT });

      closeRoomTopic();

      for (const description of ["Caffe Latte S", "Toast Bacon Egg"]) {
        await pick(guestPage, `Marcar ${description}`);
        await expect(row(page, description).getByText("De Nivaldo")).toHaveCount(1, { timeout: ROOM_TIMEOUT });
      }
    } finally {
      await guestContext.close();
    }
  });

  test("goes back to live after the host loses one read of the room", async ({
    browser, context, loginAs, openContext, page, seed,
  }) => {
    const host = await seed.createUser({ name: "Rosalva Teles" });
    await recordClipboard(context);
    await loginAs(host, { navigate: false });
    const invitation = await openRoom(page, TWO_LINES);
    const guestContext = await openContext(phoneContext(browser, "Pixel 5"));
    try {
      const guestPage = await guestContext.newPage();
      await joinAsGuest(guestPage, invitation, "Nilton Queda");
      await expect(railPerson(page, "Nilton")).toBeVisible({ timeout: ROOM_TIMEOUT });
      let readsLost = 0;
      await page.route(
        "**/rest/v1/rpc/get_assignment_room",
        (route) => {
          readsLost += 1;
          return route.abort("connectionfailed");
        },
        { times: 1 },
      );

      await pick(guestPage, "Marcar Caffe Latte S");

      await expect(row(page, "Caffe Latte S").getByText("De Nilton")).toHaveCount(1, { timeout: ROOM_TIMEOUT });
      expect(readsLost).toBe(1);
      await expect(page.getByText("Reconectando…")).toBeHidden({ timeout: ROOM_TIMEOUT });
    } finally {
      await guestContext.close();
    }
  });

  test("lets the host record the bill from another phone that opened their own link", async ({
    context, loginAs, newSession, page, seed,
  }) => {
    const host = await seed.createUser({ name: "Iracema Duarte" });
    await recordClipboard(context);
    await loginAs(host, { navigate: false });
    const { pathname, hash } = new URL(await openRoom(page, TWO_LINES));

    const { page: otherPhone } = await newSession(host);
    await otherPhone.goto(`${pathname}${hash}`);
    await otherPhone.getByRole("button", { name: "Entrar na sala" }).click();
    await waitForRoom(otherPhone);
    await otherPhone.reload();
    await waitForRoom(otherPhone);

    await pick(otherPhone, "Marcar Toast Bacon Egg");
    await pick(otherPhone, "Marcar Caffe Latte S");
    await pick(otherPhone, "Fechar conta");
    await expect(otherPhone.getByRole("heading", { name: "Revisão" })).toBeVisible({ timeout: ROOM_TIMEOUT });
    await otherPhone.getByRole("button", { name: /^Registrar conta/ }).click();
    for (const phone of [otherPhone, page]) {
      await expect(phone.getByText("Conta registrada").first()).toBeVisible({ timeout: 20_000 });
    }
  });

  test("keeps the sliders panel within a phone viewport", async ({
    browser, context, loginAs, openContext, page, seed,
  }) => {
    const host = await seed.createUser({ name: "Ana Simetria" });
    await page.setViewportSize({ width: 360, height: 740 });
    await recordClipboard(context);
    await loginAs(host, { navigate: false });
    const invitation = await openRoom(page, TWO_LINES);
    const guestContext = await openContext(phoneContext(browser, "iPhone 13"));
    const guestPage = await guestContext.newPage();
    try {
      await joinAsGuest(guestPage, invitation, "Bia Simetria");
      await pick(page, "Marcar Toast Bacon Egg");
      await pick(guestPage, "Marcar Toast Bacon Egg");

      const panel = await openSplit(page, "Toast Bacon Egg", "você e Bia");
      await panel.getByRole("slider", { name: "Sua parte em Toast Bacon Egg" }).fill("70");
      await expect(row(guestPage, "Toast Bacon Egg")).toContainText(/você\s*R\$\s*2,07/, { timeout: ROOM_TIMEOUT });
      const level = panel.getByRole("button", { name: "Dividir igual" });
      await level.scrollIntoViewIfNeeded();
      await expect(level).toBeInViewport();
      const box = await panel.boundingBox();
      expect(box).not.toBeNull();
      if (box) {
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(360);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0);
      await level.click();
      await expect(level).toHaveCount(0);
      await expect(row(guestPage, "Toast Bacon Egg")).toContainText(/você\s*R\$\s*3,45/, { timeout: ROOM_TIMEOUT });
    } finally {
      await guestContext.close();
    }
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
    const unowned = footer(page).getByText("Sem dono", { exact: true });
    await expect(unowned).toBeInViewport();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    await page.getByRole("button", { name: "Convidar" }).click();
    await page
      .getByRole("dialog", { name: "Chamar pra sala" })
      .getByRole("button", { name: "Fechar diálogo" })
      .click();
    await pick(page, "Marcar Item longo número 1");
    await expect(page.getByRole("button", { name: "Tirar Item longo número 1", exact: true })).toBeVisible();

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

  test("shares one item between two people with one tap each", async ({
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

      await pick(guestPage, "Marcar Toast Bacon Egg");
      await expect(row(page, "Toast Bacon Egg").getByText("De Bia")).toHaveCount(1, { timeout: ROOM_TIMEOUT });
      await pick(page, "Marcar Toast Bacon Egg");

      await expect(page.getByRole("button", { name: /^Você, R\$\s*3,45 ver cálculo$/ })).toBeVisible();
      await expect(row(guestPage, "Toast Bacon Egg")).toContainText(/você\s*R\$\s*3,45/, { timeout: ROOM_TIMEOUT });
      await expect(suaParte(guestPage)).toHaveAccessibleName(/R\$\s*3,45 ver cálculo/);
      await expect(footer(page)).toContainText(/Sem dono\s*R\$\s*5,10/);

      await pick(page, "Abrir Toast Bacon Egg");
      await railPerson(page, "Você").click();
      await expect(suaParte(guestPage)).toHaveAccessibleName(/R\$\s*6,90 ver cálculo/, { timeout: ROOM_TIMEOUT });
      await expect(footer(page)).toContainText(/Sem dono\s*R\$\s*5,10/);
    } finally {
      await guestContext.close();
    }
  });

  test("keeps a third exact and refuses the last unit twice", async ({
    adminClient,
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
    const invitation = await openRoom(page, THIRDS_AND_COOKIES);
    const roomId = new URL(page.url()).pathname.split("/").at(-1) as string;
    const cookieClaims = async (ticks: number) => {
      const { data } = await adminClient
        .from("assignment_room_claims")
        .select("participant_id")
        .eq("room_id", roomId)
        .eq("ticks", ticks);
      return data?.length ?? 0;
    };

    const guestContext = await openContext(phoneContext(browser, "iPhone 13"));
    const secondContext = await openContext(phoneContext(browser, "Pixel 5"));
    const guestPage = await guestContext.newPage();
    const secondPage = await secondContext.newPage();
    try {
      await joinAsGuest(guestPage, invitation, "Bia Terço");
      await joinAsGuest(secondPage, invitation, "Caio Terço");
      await expect(railPerson(page, "Caio")).toBeVisible({ timeout: ROOM_TIMEOUT });

      await railPerson(page, "Todos").click();
      await pick(page, "Dividir Caffe Latte S entre todos");
      for (const phone of [guestPage, secondPage]) {
        await expect(suaParte(phone)).toHaveAccessibleName(/R\$\s*1,70 ver cálculo/, { timeout: ROOM_TIMEOUT });
      }
      await railPerson(page, "Todos").click();

      for (let cookie = 0; cookie < 6; cookie += 1) await pick(page, "Somar 1 Cookie");
      const hostCount = row(page, "Cookie").getByRole("status");
      await expect(hostCount).toHaveText("6");
      await expect.poll(() => cookieClaims(720_000), { timeout: ROOM_TIMEOUT }).toBe(1);
      await expect(row(guestPage, "Cookie").getByText("De Ana")).toHaveCount(1, { timeout: ROOM_TIMEOUT });

      const { promise: claimHeld, resolve: releaseClaim } = Promise.withResolvers<void>();
      await guestPage.route("**/rest/v1/rpc/set_assignment_room_claim", async (route) => {
        await claimHeld;
        await route.continue();
      });
      await pick(guestPage, "Somar 1 Cookie");
      await expect(row(guestPage, "Cookie").getByRole("status")).toHaveText("1");
      await pick(page, "Somar 1 Cookie");
      await expect(hostCount).toHaveText("7");
      await expect.poll(() => cookieClaims(840_000), { timeout: ROOM_TIMEOUT }).toBe(1);
      releaseClaim();

      await expect(guestPage.getByText("Alguém pegou antes de você.")).toBeVisible({ timeout: ROOM_TIMEOUT });
      await expect(row(guestPage, "Cookie").getByRole("status")).toHaveCount(0);
      await pick(guestPage, "Cookie: todas as unidades já têm dono");
      await expect(guestPage.getByText("Todas as unidades já têm dono.")).toBeVisible();
      await expect(suaParte(guestPage)).toHaveAccessibleName(/R\$\s*1,70 ver cálculo/);
      await expect(footer(page)).toContainText(/Total\s*R\$\s*12,10/);
    } finally {
      await Promise.all([guestContext.close(), secondContext.close()]);
    }
  });

  test("shows the guide to a guest on a new phone and not again after they skip it", async ({
    browser, context, loginAs, openContext, page, seed,
  }) => {
    const host = await seed.createUser({ name: "Ana Guia" });
    await recordClipboard(context);
    await loginAs(host, { navigate: false });
    const invitation = await openRoom(page, TWO_LINES);
    const guestContext = await openContext(phoneContext(browser, "Pixel 5"), { roomGuideUnseen: true });
    try {
      const guestPage = await guestContext.newPage();
      await joinAsGuest(guestPage, invitation, "Bia Guia");
      const guide = guestPage.getByRole("dialog", { name: "Como funciona" });
      await expect(
        guide.getByRole("heading", { name: "Toque no que você consumiu" }),
      ).toBeVisible({ timeout: ROOM_TIMEOUT });
      await guide.getByRole("button", { name: "Pular", exact: true }).click();
      await expect(guide).toBeHidden();

      await pick(guestPage, "Marcar Toast Bacon Egg");
      await expect(row(page, "Toast Bacon Egg").getByText("De Bia")).toHaveCount(1, { timeout: ROOM_TIMEOUT });
      await pick(guestPage, "Desfazer");
      await expect(row(page, "Toast Bacon Egg").getByText("De Bia")).toHaveCount(0, { timeout: ROOM_TIMEOUT });

      await guestPage.reload();
      await waitForRoom(guestPage);
      await pick(guestPage, "Marcar Toast Bacon Egg");
      await expect(guide).toHaveCount(0);
    } finally {
      await guestContext.close();
    }
  });

  test("undoes a repeat in one step and keeps the unit that was shared before it", async ({
    browser, context, loginAs, openContext, page, seed,
  }) => {
    const host = await seed.createUser({ name: "Ana Desfaz" });
    await recordClipboard(context);
    await loginAs(host, { navigate: false });
    const invitation = await openRoom(page, THREE_JUICES);
    const guestContext = await openContext(phoneContext(browser, "iPhone 13"));
    const secondContext = await openContext(phoneContext(browser, "Pixel 5"));
    try {
      const guestPage = await guestContext.newPage();
      await joinAsGuest(guestPage, invitation, "Bia Desfaz");
      await joinAsGuest(await secondContext.newPage(), invitation, "Caio Desfaz");
      const juice = (position: number, owners: string) =>
        guestPage.getByRole("button", { name: `Suco de laranja, ${position} de 3, ${owners}`, exact: true });

      await railPerson(page, "Bia").click();
      await railPerson(page, "Caio").click();
      await pick(page, "Dividir 1 Suco de laranja entre todos");
      await expect(juice(1, "de Ana, você e Caio")).toBeVisible({ timeout: ROOM_TIMEOUT });

      await pick(page, "Repetir em todos os 3 itens");
      for (const position of [2, 3]) {
        await expect(juice(position, "de Ana, você e Caio")).toBeVisible({ timeout: ROOM_TIMEOUT });
      }

      await pick(page, "Desfazer");
      for (const position of [2, 3]) {
        await expect(juice(position, "sem dono")).toBeVisible({ timeout: ROOM_TIMEOUT });
      }
      await expect(juice(1, "de Ana, você e Caio")).toBeVisible();
    } finally {
      await Promise.all([guestContext.close(), secondContext.close()]);
    }
  });
});
