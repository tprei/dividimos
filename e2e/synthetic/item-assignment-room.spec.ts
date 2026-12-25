import {
  devices,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";
import { expect, test, type SyntheticFixtures } from "../fixtures";
import type { SeededUser } from "../seed-helper";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
const ROOM_TIMEOUT = 10_000;
const HOST_NAME = "Ana Sala";
const GUEST_A = "Bia";
const GUEST_B = "Caio";

function row(page: Page, item: string): Locator {
  return page
    .getByRole("list", { name: "Itens" })
    .locator(":scope > li")
    .filter({ has: page.getByText(item, { exact: true }) });
}

function button(page: Page, name: string | RegExp): Locator {
  return page.getByRole("button", { name, exact: true });
}

async function pick(page: Page, name: string | RegExp): Promise<void> {
  await button(page, name).click();
}

async function chooseTarget(page: Page, label: string): Promise<void> {
  await page
    .getByRole("region", { name: "De quem é?" })
    .getByRole("button", { name: `Marcar para ${label}`, exact: true })
    .click();
}

function unit(page: Page, item: string, position: string, owners: string): Locator {
  return button(page, `${item}, ${position}, ${owners}`);
}

async function waitForRoom(page: Page): Promise<void> {
  await page.waitForURL(/\/room\/[0-9a-f-]{36}/i, { timeout: 20_000 });
  await expect(page.locator('ul[aria-label="Itens"]')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Reconectando|Sem conexão/)).toBeHidden({ timeout: 20_000 });
}

async function joinRoom(page: Page, invitation: string, displayName: string): Promise<void> {
  const inviteUrl = new URL(invitation);
  await page.goto(`${inviteUrl.pathname}${inviteUrl.hash}`);
  await page.getByRole("textbox", { name: "Seu nome" }).fill(displayName);
  await page.getByRole("button", { name: "Entrar na sala" }).click();
  await waitForRoom(page);
}

async function observeRemote(
  testInfo: TestInfo,
  label: string,
  action: () => Promise<void>,
  remoteAssertion: () => Promise<void>,
): Promise<void> {
  const startedAt = performance.now();
  await action();
  await remoteAssertion();
  testInfo.annotations.push({
    type: "room-latency",
    description: `${label}: ${Math.round(performance.now() - startedAt)}ms`,
  });
}

function phoneContext(browser: Browser, model: "iPhone 13" | "Pixel 5") {
  const { defaultBrowserType, isMobile, ...screen } = devices[model];
  void defaultBrowserType;
  return browser.browserType().name() === "webkit"
    ? screen
    : { ...screen, isMobile };
}

const LEFTOVER_RECEIPT = {
  merchant: "Bar da sala",
  items: [
    { description: "Cervejas", quantity: 3, unitPriceCents: 2_000, totalCents: 6_000 },
    { description: "Petiscos", quantity: 2, unitPriceCents: 1_000, totalCents: 2_000 },
    { description: "Batata frita", quantity: 1, unitPriceCents: 3_000, totalCents: 3_000 },
  ],
  serviceFeeBasisPoints: 1_000,
  fixedFeesCents: 0,
  totalCents: 12_100,
};

const MATCHING_RECEIPT = {
  merchant: "Bar da sala",
  items: [
    { description: "Cerveja", quantity: 2, unitPriceCents: 1_200, totalCents: 2_400 },
    { description: "CERVEJA", quantity: 3, unitPriceCents: 1_200, totalCents: 3_600 },
    { description: "Batata frita", quantity: 1, unitPriceCents: 3_000, totalCents: 3_000 },
    { description: "Cerveja", quantity: 1, unitPriceCents: 1_400, totalCents: 1_400 },
  ],
  serviceFeeBasisPoints: 1_000,
  fixedFeesCents: 0,
  totalCents: 11_440,
};

const ROOM_RECEIPT = {
  merchant: "Bar da sala",
  items: [
    { description: "Cervejas", quantity: 3, unitPriceCents: 2_000, totalCents: 6_000 },
    { description: "Petisco", quantity: 8, unitPriceCents: 1_000, totalCents: 8_000 },
    { description: "Última cerveja", quantity: 1, unitPriceCents: 1_000, totalCents: 1_000 },
  ],
  serviceFeeBasisPoints: 1_000,
  fixedFeesCents: 1,
  totalCents: 16_501,
};

const SINGLE_RECEIPT = {
  merchant: "Bar da sala",
  items: [{ description: "Petisco", quantity: 1, unitPriceCents: 3_000, totalCents: 3_000 }],
  serviceFeeBasisPoints: 0,
  fixedFeesCents: 0,
  totalCents: 3_000,
};

type Receipt = typeof MATCHING_RECEIPT;

function receiptLine(page: Page, description: string): Locator {
  return page.getByRole("button", { name: `Editar ${description}`, exact: true });
}

function footer(page: Page): Locator {
  return page.locator("footer");
}

function doneToggle(page: Page): Locator {
  return page.getByRole("button", { name: "Já escolhi tudo", exact: true });
}

function suaParte(page: Page): Locator {
  return footer(page).getByRole("button", { name: /ver cálculo$/ });
}

function railPerson(page: Page, name: string): Locator {
  return page
    .getByRole("region", { name: "De quem é?" })
    .getByRole("button", { name: new RegExp(`^(Marcar para ${name}$|${name},)`) });
}

async function openRoomFor(
  page: Page,
  context: BrowserContext,
  host: SeededUser,
  loginAs: SyntheticFixtures["loginAs"],
  receipt: Receipt,
  modes: "per_unit" | "shared" = "per_unit",
): Promise<string> {
  await openReceiptReview(page, context, host, loginAs, receipt, modes);
  return createRoomFromReview(page);
}

async function openReceiptReview(
  page: Page,
  context: BrowserContext,
  host: SeededUser,
  loginAs: SyntheticFixtures["loginAs"],
  receipt: Receipt,
  modes: "per_unit" | "shared" = "per_unit",
): Promise<void> {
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
  await page.route("**/api/receipt/ocr", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(receipt),
    });
  });
  await page.route("**/api/receipt/split-modes", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ modes: receipt.items.map(() => modes) }),
    });
  });

  await loginAs(host, { navigate: false });
  await page.goto("/app/bill/new?scan=true");
  await page.locator('input[type="file"]:not([capture])').setInputFiles({
    name: "recibo.png",
    mimeType: "image/png",
    buffer: TINY_PNG,
  });
  await page.getByRole("button", { name: "Processar" }).click();
  await expect(page.getByRole("button", { name: "Criar sala de divisão" })).toBeVisible({
    timeout: 20_000,
  });
}

async function createRoomFromReview(page: Page): Promise<string> {
  await page.getByRole("button", { name: "Criar sala de divisão" }).click();
  await waitForRoom(page);

  const inviteDialog = page.getByRole("dialog", { name: "Chamar pra sala" });
  await expect(inviteDialog).toBeVisible();
  await inviteDialog.getByRole("button", { name: "Copiar link" }).click();
  await expect(inviteDialog.getByRole("button", { name: "Link copiado" })).toBeVisible();
  const invitation = await page.evaluate<string>("window.__copiedText ?? ''");
  await inviteDialog.getByRole("button", { name: "Fechar diálogo" }).click();
  await expect(inviteDialog).toBeHidden();
  return invitation;
}

test.describe("Assignment room multi-client acceptance", () => {
  test.setTimeout(600_000);

  test("feels like everyone's using the same client", async ({
    adminClient,
    browser,
    context,
    loginAs,
    openContext,
    page,
    seed,
  }, testInfo) => {
    const host = await seed.createUser({ name: HOST_NAME });
    let guestAContext: BrowserContext | null = null;
    let guestBContext: BrowserContext | null = null;

    try {
      const invitation = await openRoomFor(page, context, host, loginAs, ROOM_RECEIPT);
      const roomId = new URL(page.url()).pathname.split("/").at(-1);
      if (!roomId || !/^[0-9a-f-]{36}$/i.test(roomId)) {
        throw new Error(`room id missing from url: ${page.url()}`);
      }
      expect(invitation).toMatch(new RegExp(`/room/${roomId}#armj1_`));
      await expect(page.getByRole("button", { name: "Convidar" })).toBeVisible();
      await expect(railPerson(page, "Você")).toHaveAttribute("aria-pressed", "true");

      guestAContext = await openContext({
        ...phoneContext(browser, "iPhone 13"),
        colorScheme: "light",
      });
      guestBContext = await openContext({
        ...phoneContext(browser, "Pixel 5"),
        colorScheme: "dark",
      });
      const guestAPage = await guestAContext.newPage();
      const guestBPage = await guestBContext.newPage();
      await joinRoom(guestAPage, invitation, GUEST_A);
      await expect(railPerson(page, GUEST_A)).toBeVisible({ timeout: ROOM_TIMEOUT });
      await joinRoom(guestBPage, invitation, GUEST_B);
      await expect(railPerson(page, GUEST_B)).toBeVisible({ timeout: ROOM_TIMEOUT });
      for (const guest of [guestAPage, guestBPage]) {
        await expect(guest.getByRole("region", { name: "De quem é?" })).toHaveCount(0);
        await expect(guest.getByRole("button", { name: "Convidar" })).toHaveCount(0);
      }

      await test.step("the host gives an item to everyone and takes it back", async () => {
        await chooseTarget(page, "todos");
        await pick(page, "Marcar Última cerveja para todos");
        for (const guest of [guestAPage, guestBPage]) {
          await expect(button(guest, "Tirar Última cerveja")).toBeVisible({ timeout: ROOM_TIMEOUT });
        }
        await pick(page, "Tirar Última cerveja de todos");
        for (const guest of [guestAPage, guestBPage]) {
          await expect(button(guest, "Marcar Última cerveja")).toBeVisible({ timeout: ROOM_TIMEOUT });
        }
        await chooseTarget(page, "você");
      });

      await test.step("one tap claims a unit and the other screens follow", async () => {
        await observeRemote(
          testInfo,
          "claim",
          async () => {
            await pick(guestAPage, "Somar 1 Cervejas");
            await pick(guestAPage, "Somar 1 Cervejas");
          },
          async () => {
            await expect(unit(page, "Cervejas", "2 de 3", "de Bia")).toBeVisible({ timeout: ROOM_TIMEOUT });
          },
        );
        await expect(unit(guestBPage, "Cervejas", "2 de 3", "de Bia")).toBeVisible({ timeout: ROOM_TIMEOUT });
        await pick(guestBPage, "Somar 1 Cervejas");
        await expect(unit(page, "Cervejas", "3 de 3", "de Caio")).toBeVisible({ timeout: ROOM_TIMEOUT });

        await observeRemote(
          testInfo,
          "undo",
          () => unit(guestAPage, "Cervejas", "2 de 3", "de você").click(),
          async () => {
            await expect(unit(page, "Cervejas", "2 de 3", "sem dono")).toBeVisible({ timeout: ROOM_TIMEOUT });
          },
        );

        await unit(guestAPage, "Cervejas", "3 de 3", "de Caio").click();
        await expect(unit(page, "Cervejas", "3 de 3", "de Bia e Caio")).toBeVisible({ timeout: ROOM_TIMEOUT });
        await expect(unit(guestBPage, "Cervejas", "3 de 3", "de Bia e você")).toBeVisible({ timeout: ROOM_TIMEOUT });
      });

      await test.step("the host marks a counted item for a guest", async () => {
        await chooseTarget(page, GUEST_A);
        await pick(page, "Somar 1 Petisco para Bia");
        await pick(page, "Somar 1 Petisco para Bia");
        await expect(row(guestAPage, "Petisco").getByRole("status")).toHaveText("2", { timeout: ROOM_TIMEOUT });
        await pick(page, "Tirar 1 Petisco de Bia");
        await expect(row(guestAPage, "Petisco").getByRole("status")).toHaveText("1", { timeout: ROOM_TIMEOUT });
        await chooseTarget(page, "você");
        await pick(page, "Somar 1 Petisco");
        await expect(row(page, "Petisco").getByRole("status")).toHaveText("1");
      });

      await test.step("the host adjusts a shared item without saving", async () => {
        await pick(page, "Marcar Última cerveja");
        await expect(row(guestAPage, "Última cerveja").getByText("De Ana")).toHaveCount(1, { timeout: ROOM_TIMEOUT });
        await pick(guestAPage, "Marcar Última cerveja");
        await pick(page, "Dividir Última cerveja em partes diferentes");
        await page.getByRole("slider", { name: "Parte de Você em Última cerveja" }).fill("70");
        await expect(row(page, "Última cerveja").getByRole("status")).toHaveText("Salvo", { timeout: ROOM_TIMEOUT });
        await expect(row(guestAPage, "Última cerveja")).toContainText(/você\s*R\$\s*3,00/, { timeout: ROOM_TIMEOUT });
      });

      await expect
        .poll(() =>
          guestAPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        )
        .toBe(true);
      expect(
        await guestBPage.evaluate(() => window.matchMedia("(prefers-color-scheme: dark)").matches),
      ).toBe(true);
      await guestBPage.goto("/");
      await expect(guestBPage).not.toHaveURL(/\/room\//, { timeout: ROOM_TIMEOUT });
      await guestBPage.goto(new URL(invitation).pathname);
      await waitForRoom(guestBPage);
      await expect(unit(guestBPage, "Cervejas", "3 de 3", "de Bia e você")).toBeVisible();

      await guestBContext.setOffline(true);
      await chooseTarget(page, GUEST_A);
      await railPerson(page, GUEST_A).click();
      await pick(page, "Tirar da sala");
      await page
        .getByRole("alertdialog", { name: "Tirar Bia da sala?" })
        .getByRole("button", { name: "Tirar", exact: true })
        .click();
      await expect(railPerson(page, GUEST_A)).toHaveCount(0, { timeout: ROOM_TIMEOUT });
      await expect(
        guestAPage.getByRole("heading", { name: "Não dá pra abrir essa sala" }),
      ).toBeVisible({ timeout: ROOM_TIMEOUT });
      await expect(railPerson(page, "Você")).toHaveAttribute("aria-pressed", "true");
      await expect(footer(page)).toContainText("Sem dono");
      await expect(button(page, "Fechar conta")).toHaveCount(0);

      await guestBContext.setOffline(false);
      await waitForRoom(guestBPage);
      await expect(unit(guestBPage, "Cervejas", "3 de 3", "de você")).toBeVisible({
        timeout: ROOM_TIMEOUT,
      });

      await pick(page, "Dividir o resto por 2");
      await expect(button(page, "Fechar conta")).toBeEnabled({ timeout: ROOM_TIMEOUT });
      await expect(footer(page)).toContainText(/Total\s*R\$\s*165,01/);

      await observeRemote(
        testInfo,
        "close",
        () => pick(page, "Fechar conta"),
        async () => {
          await expect(guestBPage.getByText(/está fechando a conta/)).toBeVisible({
            timeout: ROOM_TIMEOUT,
          });
          await expect(guestBPage.getByRole("button", { name: /Cervejas|Petisco|Última cerveja/ })).toHaveCount(0);
        },
      );

      await page.getByRole("button", { name: "Corrigir escolhas" }).click();
      await pick(page, "Voltar à revisão");
      const payerSection = page.getByRole("region", { name: /Quem pagou/ });
      await expect(payerSection).toContainText("Você pagou");

      let droppedFinalizeResponse = false;
      await page.route("**/rest/v1/rpc/finalize_assignment_room", async (route) => {
        if (droppedFinalizeResponse) {
          await route.continue();
          return;
        }
        droppedFinalizeResponse = true;
        const response = await route.fetch();
        await response.body();
        await route.abort("connectionfailed");
      });
      await page.getByRole("button", { name: /^Registrar conta/ }).click();
      const registered = page.getByText("Conta registrada").first();
      const retry = page.getByRole("button", { name: /^Registrar conta/ });
      await expect(registered.or(retry)).toBeVisible({ timeout: 20_000 });
      if (!(await registered.isVisible())) {
        await retry.click({ timeout: ROOM_TIMEOUT }).catch(() => undefined);
      }
      await expect(registered).toBeVisible({ timeout: 20_000 });
      await expect(guestBPage.getByText(/encerrou a sala/).first()).toBeVisible({
        timeout: ROOM_TIMEOUT,
      });
      expect(droppedFinalizeResponse).toBe(true);

      const roomRow = await adminClient
        .from("assignment_rooms")
        .select("ledger_expense_id,status")
        .eq("id", roomId)
        .single();
      expect(roomRow.data?.status).toBe("finalized");
      const expenseId = roomRow.data?.ledger_expense_id;
      if (typeof expenseId !== "string") throw new Error("Finalized room has no expense");
      const { expense, current } = await seed.getExpense(host.id, expenseId);
      expect(expense.status).toBe("active");
      expect(current).toMatchObject({
        totalCents: 16_501,
        serviceFeeBasisPoints: 1_000,
        fixedFeeCents: 1,
      });
      const { payload } = current;
      expect(payload.items.map((item) => [item.description, item.quantityMilliunits])).toEqual([
        ["Cervejas", 3_000],
        ["Petisco", 8_000],
        ["Última cerveja", 1_000],
      ]);
      expect(payload.items.reduce((sum, item) => sum + item.totalPriceCents, 0)).toBe(15_000);
      expect(payload.shares.reduce((sum, cents) => sum + cents, 0)).toBe(16_501);
      expect(payload.payers.reduce((sum, payer) => sum + payer.amountCents, 0)).toBe(16_501);

      const balances = await seed.getBalances(host.id, expense.groupId);
      expect(balances.reduce((sum, row) => sum + row.netCents, 0)).toBe(0);

      const editedPayload = {
        ...payload,
        items: payload.items.map((item, index) =>
          index === 0 ? { ...item, description: "Cervejas geladas" } : item,
        ),
      };
      const { roomKey, bill, participantIndexes } = await seed.roomInitialBill(host.id, roomId);
      const editedBill = {
        ...bill,
        items: bill.items.map((item, index) =>
          index === 0 ? { ...item, description: "Cervejas geladas" } : item,
        ),
      };
      await observeRemote(
        testInfo,
        "edit",
        async () => {
          await seed.editRoomExpense(host.id, {
            roomId,
            roomKey,
            bill: editedBill,
            participantIndexes,
            write: {
              kind: "edit",
              input: {
                groupId: expense.groupId,
                expenseId,
                expectedVersionNo: current.versionNo,
                header: {
                  occurredOn: current.occurredOn,
                  title: current.title,
                  merchantName: current.merchantName,
                  expenseType: current.expenseType,
                  totalCents: current.totalCents,
                  serviceFeeBasisPoints: current.serviceFeeBasisPoints,
                  fixedFeeCents: current.fixedFeeCents,
                  receiptAccessKey: current.receiptAccessKey,
                },
                payload: editedPayload,
              },
            },
          });
        },
        async () => {
          for (const surface of [page, guestBPage]) {
            await expect(
              surface.getByLabel("Por pessoa").getByText("Cervejas geladas", { exact: true }).first(),
            ).toBeVisible({
              timeout: ROOM_TIMEOUT,
            });
          }
        },
      );

      await testInfo.attach("assignment-room-final", {
        body: await page.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
    } finally {
      await Promise.allSettled([
        guestAContext?.close() ?? Promise.resolve(),
        guestBContext?.close() ?? Promise.resolve(),
      ]);
    }
  });

  test("divides the leftovers and tracks who finished", async ({
    browser,
    context,
    loginAs,
    openContext,
    page,
    seed,
  }) => {
    const host = await seed.createUser({ name: HOST_NAME });
    let guestAContext: BrowserContext | null = null;
    let guestBContext: BrowserContext | null = null;

    try {
      const invitation = await openRoomFor(page, context, host, loginAs, LEFTOVER_RECEIPT);
      guestAContext = await openContext({
        ...phoneContext(browser, "iPhone 13"),
        colorScheme: "light",
      });
      guestBContext = await openContext({
        ...phoneContext(browser, "Pixel 5"),
        colorScheme: "dark",
      });
      const guestAPage = await guestAContext.newPage();
      const guestBPage = await guestBContext.newPage();
      await joinRoom(guestAPage, invitation, GUEST_A);
      await joinRoom(guestBPage, invitation, GUEST_B);

      await pick(guestAPage, "Somar 1 Cervejas");
      await pick(guestAPage, "Somar 1 Cervejas");
      await expect(unit(guestBPage, "Cervejas", "2 de 3", "de Bia")).toBeVisible({ timeout: ROOM_TIMEOUT });
      await pick(guestBPage, "Somar 1 Cervejas");
      await pick(guestAPage, "Somar 1 Petiscos");
      await expect(footer(page)).toContainText(/Sem dono\s*R\$\s*44,00/, { timeout: ROOM_TIMEOUT });
      await expect(button(page, "Dividir o resto por 3")).toBeVisible();

      await doneToggle(guestAPage).click();
      await expect(doneToggle(guestAPage)).toHaveAttribute("aria-pressed", "true");
      await expect(guestAPage.getByText(/fecha a conta quando todo mundo terminar/)).toBeVisible();
      await expect(railPerson(page, GUEST_A)).toHaveAccessibleDescription("Já escolheu tudo", { timeout: ROOM_TIMEOUT });

      await unit(guestAPage, "Petiscos", "1 de 2", "de você").click();
      await expect(doneToggle(guestAPage)).toHaveAttribute("aria-pressed", "false");
      await expect(railPerson(page, GUEST_A)).toHaveAccessibleDescription("", { timeout: ROOM_TIMEOUT });
      await expect(footer(page)).toContainText(/Sem dono\s*R\$\s*55,00/, { timeout: ROOM_TIMEOUT });

      await doneToggle(guestAPage).click();
      await doneToggle(guestBPage).click();
      await expect(railPerson(page, GUEST_A)).toHaveAccessibleDescription("Já escolheu tudo", { timeout: ROOM_TIMEOUT });
      await expect(railPerson(page, GUEST_B)).toHaveAccessibleDescription("Já escolheu tudo", { timeout: ROOM_TIMEOUT });

      await expect(suaParte(guestAPage)).toHaveAccessibleName(/R\$\s*44,00 ver cálculo/, { timeout: ROOM_TIMEOUT });
      await expect(suaParte(guestBPage)).toHaveAccessibleName(/R\$\s*22,00 ver cálculo/, { timeout: ROOM_TIMEOUT });

      await pick(page, "Dividir o resto por 3");
      await expect(page.getByText("O resto foi dividido entre todos.")).toBeVisible({ timeout: ROOM_TIMEOUT });
      await pick(page, "Desfazer");
      await expect(footer(page)).toContainText(/Sem dono\s*R\$\s*55,00/, { timeout: ROOM_TIMEOUT });
      await expect(suaParte(guestAPage)).toHaveAccessibleName(/R\$\s*44,00 ver cálculo/, { timeout: ROOM_TIMEOUT });
      await expect(suaParte(guestBPage)).toHaveAccessibleName(/R\$\s*22,00 ver cálculo/, { timeout: ROOM_TIMEOUT });

      await pick(page, "Dividir o resto por 3");
      await expect(button(page, "Fechar conta")).toBeEnabled({ timeout: ROOM_TIMEOUT });
      await expect(footer(page)).toContainText(/Total\s*R\$\s*121,00/);
      await expect(suaParte(guestAPage)).toHaveAccessibleName(/R\$\s*62,33 ver cálculo/, { timeout: ROOM_TIMEOUT });
      await expect(suaParte(guestBPage)).toHaveAccessibleName(/R\$\s*40,32 ver cálculo/, { timeout: ROOM_TIMEOUT });
    } finally {
      await Promise.allSettled([
        guestAContext?.close() ?? Promise.resolve(),
        guestBContext?.close() ?? Promise.resolve(),
      ]);
    }
  });

  test("gives each person a unit when two add one at the same time", async ({
    browser,
    context,
    loginAs,
    openContext,
    page,
    seed,
  }) => {
    const host = await seed.createUser({ name: HOST_NAME });
    const invitation = await openRoomFor(page, context, host, loginAs, LEFTOVER_RECEIPT);
    const guestAContext = await openContext(phoneContext(browser, "iPhone 13"));
    const guestBContext = await openContext(phoneContext(browser, "Pixel 5"));

    try {
      const guestAPage = await guestAContext.newPage();
      const guestBPage = await guestBContext.newPage();
      await joinRoom(guestAPage, invitation, GUEST_A);
      await joinRoom(guestBPage, invitation, GUEST_B);

      const { promise: savesHeld, resolve: releaseSaves } = Promise.withResolvers<void>();
      for (const guest of [guestAPage, guestBPage]) {
        await guest.route("**/rest/v1/rpc/set_assignment_room_share_member", async (route) => {
          await savesHeld;
          await route.continue();
        });
        await pick(guest, "Somar 1 Cervejas");
        await expect(unit(guest, "Cervejas", "1 de 3", "de você")).toBeVisible();
      }
      releaseSaves();

      for (const guest of [guestAPage, guestBPage]) {
        await expect(suaParte(guest)).toHaveAccessibleName(/R\$\s*22,00 ver cálculo/, { timeout: ROOM_TIMEOUT });
      }
      await expect(page.getByRole("button", { name: /^Cervejas, \d de 3, de (Bia|Caio)$/ })).toHaveCount(2, {
        timeout: ROOM_TIMEOUT,
      });
      await expect(unit(page, "Cervejas", "3 de 3", "sem dono")).toBeVisible();
    } finally {
      await Promise.allSettled([guestAContext.close(), guestBContext.close()]);
    }
  });

  test("stops the division when the leftovers changed", async ({
    browser,
    context,
    loginAs,
    openContext,
    page,
    seed,
  }) => {
    const host = await seed.createUser({ name: HOST_NAME });
    let guestAContext: BrowserContext | null = null;
    let guestBContext: BrowserContext | null = null;

    try {
      const invitation = await openRoomFor(page, context, host, loginAs, LEFTOVER_RECEIPT);
      guestAContext = await openContext({
        ...phoneContext(browser, "iPhone 13"),
        colorScheme: "light",
      });
      guestBContext = await openContext({
        ...phoneContext(browser, "Pixel 5"),
        colorScheme: "dark",
      });
      const guestAPage = await guestAContext.newPage();
      const guestBPage = await guestBContext.newPage();
      await joinRoom(guestAPage, invitation, GUEST_A);
      await joinRoom(guestBPage, invitation, GUEST_B);

      await pick(guestAPage, "Somar 1 Cervejas");
      await pick(guestAPage, "Somar 1 Cervejas");
      await pick(guestBPage, "Somar 1 Petiscos");
      await expect(footer(page)).toContainText(/Sem dono\s*R\$\s*66,00/, { timeout: ROOM_TIMEOUT });

      const { promise: hostSaveHeld, resolve: releaseHostSave } = Promise.withResolvers<void>();
      await page.route("**/rest/v1/rpc/set_assignment_room_share_member", async (route) => {
        await hostSaveHeld;
        await route.continue();
      });
      await pick(page, "Somar 1 Cervejas");
      await pick(page, "Dividir o resto por 3");
      await expect(button(page, "Dividindo…")).toBeVisible();

      await pick(guestBPage, "Marcar Batata frita");
      await expect(row(page, "Batata frita").getByText("De Caio")).toHaveCount(1, { timeout: ROOM_TIMEOUT });
      releaseHostSave();

      await expect(page.getByText("A sala mudou. Confira o que está sem dono.")).toBeVisible({ timeout: ROOM_TIMEOUT });
      await expect(footer(page)).toContainText(/Sem dono\s*R\$\s*11,00/);
      await expect(button(page, "Dividir o resto por 3")).toBeEnabled();
    } finally {
      await Promise.allSettled([
        guestAContext?.close() ?? Promise.resolve(),
        guestBContext?.close() ?? Promise.resolve(),
      ]);
    }
  });

  test("goes back to equal parts when someone joins an uneven item", async ({
    browser,
    context,
    loginAs,
    openContext,
    page,
    seed,
  }) => {
    const host = await seed.createUser({ name: HOST_NAME });
    let guestAContext: BrowserContext | null = null;
    let guestBContext: BrowserContext | null = null;

    try {
      const invitation = await openRoomFor(page, context, host, loginAs, SINGLE_RECEIPT, "shared");
      guestAContext = await openContext({
        ...phoneContext(browser, "iPhone 13"),
        colorScheme: "light",
      });
      guestBContext = await openContext({
        ...phoneContext(browser, "Pixel 5"),
        colorScheme: "dark",
      });
      const guestAPage = await guestAContext.newPage();
      const guestBPage = await guestBContext.newPage();
      await joinRoom(guestAPage, invitation, GUEST_A);
      await joinRoom(guestBPage, invitation, GUEST_B);
      const biaRow = row(guestAPage, "Petisco");
      const caioRow = row(guestBPage, "Petisco");

      await pick(guestAPage, "Marcar Petisco");
      await expect(row(page, "Petisco").getByText("De Bia")).toHaveCount(1, { timeout: ROOM_TIMEOUT });
      await pick(guestBPage, "Marcar Petisco");
      await expect(biaRow).toContainText(/você\s*R\$\s*15,00/, { timeout: ROOM_TIMEOUT });

      await pick(page, "Dividir Petisco em partes diferentes");
      await page.getByRole("slider", { name: "Parte de Bia em Petisco" }).fill("70");
      await expect(row(page, "Petisco").getByRole("status")).toHaveText("Salvo", { timeout: ROOM_TIMEOUT });
      await expect(biaRow).toContainText(/você\s*R\$\s*21,00/, { timeout: ROOM_TIMEOUT });
      await expect(caioRow).toContainText(/você\s*R\$\s*9,00/, { timeout: ROOM_TIMEOUT });

      await pick(page, "Marcar Petisco");
      await expect(biaRow).toContainText(/você\s*R\$\s*10,00/, { timeout: ROOM_TIMEOUT });
      await expect(caioRow).toContainText(/você\s*R\$\s*10,00/);
      await expect(button(page, "Dividir igual")).toHaveCount(0);

      await pick(guestBPage, "Tirar Petisco");
      await expect(biaRow).toContainText(/você\s*R\$\s*15,00/, { timeout: ROOM_TIMEOUT });
      await page.getByRole("slider", { name: "Parte de Você em Petisco" }).fill("60");
      await expect(biaRow).toContainText(/você\s*R\$\s*12,00/, { timeout: ROOM_TIMEOUT });

      await pick(guestBPage, "Petisco já está dividido");
      await expect(guestBPage.getByText(/Esse item já está dividido\. Peça pra .+ incluir você\./)).toBeVisible();
    } finally {
      await Promise.allSettled([
        guestAContext?.close() ?? Promise.resolve(),
        guestBContext?.close() ?? Promise.resolve(),
      ]);
    }
  });

  test("combines matching receipt lines before creating the room", async ({
    context,
    loginAs,
    page,
    seed,
  }) => {
    const host = await seed.createUser({ name: HOST_NAME });
    await openReceiptReview(page, context, host, loginAs, MATCHING_RECEIPT);

    const prompt = page.getByRole("region", { name: "Combinar itens?", exact: true });
    await expect(prompt).toBeVisible();
    await prompt.getByRole("button", { name: "Combinar", exact: true }).click();
    await expect(prompt).toHaveCount(0);

    const combinedToggle = page.getByRole("button", { name: "2 pedidos combinados", exact: true });
    await expect(combinedToggle).toBeVisible();
    await expect(page.getByText(/^5\s*×\s*R\$\s*12,00$/)).toBeVisible();
    await expect(receiptLine(page, "Cerveja")).toHaveCount(2);
    await expect(receiptLine(page, "Cerveja").filter({ hasText: /R\$\s*60,00/ })).toHaveCount(1);

    await combinedToggle.click();
    const originals = page
      .getByRole("list", { name: "Pedidos na nota", exact: true })
      .getByRole("listitem");
    await expect(originals).toHaveCount(2);
    await expect(originals.nth(0)).toContainText(/Cerveja\s*2\s*×\s*R\$\s*12,00\s*R\$\s*24,00/);
    await expect(originals.nth(1)).toContainText(/CERVEJA\s*3\s*×\s*R\$\s*12,00\s*R\$\s*36,00/);

    await page.getByRole("button", { name: "Separar", exact: true }).click();
    await expect(combinedToggle).toBeHidden();
    await expect(receiptLine(page, "Cerveja").filter({ hasText: /R\$\s*24,00/ })).toHaveCount(1);
    await expect(receiptLine(page, "CERVEJA").filter({ hasText: /R\$\s*36,00/ })).toHaveCount(1);
    await expect(page.getByText(/^2\s*×\s*R\$\s*12,00$/)).toBeVisible();
    await expect(page.getByText(/^3\s*×\s*R\$\s*12,00$/)).toBeVisible();
    await expect(prompt).toHaveCount(0);

    const quietCombine = page.getByRole("button", { name: "Combinar os 2 pedidos", exact: true });
    await expect(quietCombine).toBeVisible();
    await quietCombine.click();
    await expect(combinedToggle).toBeVisible();
    await expect(page.getByText(/^5\s*×\s*R\$\s*12,00$/)).toBeVisible();

    await expect(
      page.getByRole("button", { name: "Criar sala de divisão", exact: true }),
    ).toBeEnabled();
    await createRoomFromReview(page);

    const rows = page.getByRole("list", { name: "Itens" }).locator(":scope > li");
    await expect(rows).toHaveCount(3);
    const combinedItem = rows.filter({ hasText: /5\s*×\s*R\$\s*12,00/ });
    await expect(combinedItem.getByRole("button", { name: /^Cerveja, \d de 5, sem dono$/ })).toHaveCount(5);
    await expect(rows.filter({ hasText: /R\$\s*14,00/ }).getByRole("button", { name: "Marcar Cerveja" })).toHaveCount(1);
  });
});
