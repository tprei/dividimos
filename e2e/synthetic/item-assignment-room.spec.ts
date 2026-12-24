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

type RoomSection = "Por unidade" | "Compartilhado";

function itemRow(page: Page, section: RoomSection, description: string): Locator {
  return page
    .getByRole("region", { name: section })
    .locator("li")
    .filter({ has: page.getByText(description, { exact: true }) });
}

function stepper(page: Page, description: string): Locator {
  return itemRow(page, "Por unidade", description).getByRole("group", {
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
  return itemRow(page, "Por unidade", description).getByRole("group", {
    name: `${description}: parte de uma unidade`,
  });
}

async function claimUnits(page: Page, description: string, units: number): Promise<void> {
  const plus = stepper(page, description).getByRole("button", {
    name: "Aumentar uma unidade",
  });
  for (let unit = 1; unit <= units; unit += 1) {
    await plus.click();
    await expect(quantityButton(page, description, String(unit))).toBeVisible({
      timeout: ROOM_TIMEOUT,
    });
  }
}

async function openEditor(page: Page, description: string): Promise<Locator> {
  await itemRow(page, "Por unidade", description)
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

async function hostClaimUnits(
  page: Page,
  description: string,
  units: number | "inteira" | "resto",
): Promise<void> {
  const editor = await openEditor(page, description);
  await editor.getByRole("radio", { name: "Ajustar" }).click();
  await selectSelf(editor);
  const slider = editor.getByRole("slider", { name: "Parte de Você" });
  if (units === "inteira") {
    await slider.press("End");
  } else if (units === "resto") {
    await editor.getByRole("button", { name: "Resto para Você" }).click();
  } else {
    await slider.press("Home");
    for (let unit = 0; unit < units; unit += 1) await slider.press("ArrowRight");
  }
  await editor.getByRole("button", { name: "Salvar divisão" }).click();
  await expect(editor).toBeHidden({ timeout: ROOM_TIMEOUT });
}

async function hostRelease(page: Page, description: string): Promise<void> {
  const editor = await openEditor(page, description);
  await editor.getByRole("button", { name: "Limpar" }).click();
  await editor.getByRole("button", { name: "Liberar item" }).click();
  await expect(editor).toBeHidden({ timeout: ROOM_TIMEOUT });
}

async function waitForRoom(page: Page): Promise<void> {
  await page.waitForURL(/\/room\/[0-9a-f-]{36}/i, { timeout: 20_000 });
  await expect(page.getByText("Bar da sala").first()).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByText("Reconectando.", { exact: false })).toBeHidden({
    timeout: 20_000,
  });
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

function receiptLine(page: Page, description: string): Locator {
  return page.getByRole("button", { name: `Editar ${description}`, exact: true });
}

function leftoverRow(page: Page, description: string): Locator {
  return page
    .getByRole("region", { name: "Itens restantes" })
    .locator("li")
    .filter({ has: page.getByText(description, { exact: true }) });
}

function personChip(page: Page, displayName: string): Locator {
  return page
    .getByRole("group", { name: "Dividir igualmente entre" })
    .getByRole("button", { name: displayName, exact: true });
}

function doneToggle(page: Page): Locator {
  return page.getByRole("button", { name: "Já escolhi tudo", exact: true });
}

function suaParte(page: Page): Locator {
  return page.locator("footer").getByRole("button", { name: /ver cálculo$/ });
}

async function openLeftoverReview(page: Page): Promise<void> {
  const review = page.getByRole("button", { name: "Revisar 2 pendências", exact: true });
  await expect(review).toBeVisible({ timeout: ROOM_TIMEOUT });
  await review.click();
  await expect(page.getByRole("region", { name: "Itens restantes" })).toBeVisible();
}

async function openReceiptReview(
  page: Page,
  context: BrowserContext,
  host: SeededUser,
  loginAs: SyntheticFixtures["loginAs"],
  receipt: typeof LEFTOVER_RECEIPT,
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
      body: JSON.stringify({ modes: receipt.items.map(() => "per_unit") }),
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
  await expect(page.getByRole("heading", { name: "Recibo" })).toBeVisible({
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

async function createLeftoverRoom(
  page: Page,
  context: BrowserContext,
  host: SeededUser,
  loginAs: SyntheticFixtures["loginAs"],
): Promise<string> {
  await openReceiptReview(page, context, host, loginAs, LEFTOVER_RECEIPT);
  return createRoomFromReview(page);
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
        body: JSON.stringify({
          merchant: "Bar da sala",
          items: [
            {
              description: "Cervejas",
              quantity: 3,
              unitPriceCents: 2_000,
              totalCents: 6_000,
            },
            {
              description: "Petisco",
              quantity: 3,
              unitPriceCents: 1_000,
              totalCents: 3_000,
            },
            {
              description: "Última cerveja",
              quantity: 1,
              unitPriceCents: 1_000,
              totalCents: 1_000,
            },
          ],
          serviceFeeBasisPoints: 1_000,
          fixedFeesCents: 1,
          totalCents: 11_001,
        }),
      });
    });
    await page.route("**/api/receipt/split-modes", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ modes: ["per_unit", "per_unit", "per_unit"] }),
      });
    });

    try {
      await loginAs(host, { navigate: false });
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
      const createRoom = page.getByRole("button", { name: "Criar sala de divisão" });
      await expect(createRoom).toBeEnabled();
      await createRoom.click();
      await waitForRoom(page);

      const roomId = new URL(page.url()).pathname.split("/").at(-1);
      if (!roomId || !/^[0-9a-f-]{36}$/i.test(roomId)) {
        throw new Error(`room id missing from url: ${page.url()}`);
      }
      const inviteDialog = page.getByRole("dialog", { name: "Chamar pra sala" });
      await expect(inviteDialog).toBeVisible();
      await inviteDialog.getByRole("button", { name: "Copiar link" }).click();
      await expect(inviteDialog.getByRole("button", { name: "Link copiado" })).toBeVisible();
      const invitation = await page.evaluate<string>(
        "window.__copiedText ?? ''",
      );
      expect(invitation).toMatch(new RegExp(`/room/${roomId}#armj1_`));
      await inviteDialog.getByRole("button", { name: "Fechar diálogo" }).click();
      await expect(inviteDialog).toBeHidden();
      await expect(page.getByRole("button", { name: "Convidar" })).toBeVisible();
      await expect(page.getByRole("region", { name: "Na sala" }).getByRole("button", { name: HOST_NAME })).toBeVisible();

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
      await expect(
        page.getByRole("region", { name: "Na sala" }).getByRole("button", { name: GUEST_A, exact: true }),
      ).toBeVisible({ timeout: ROOM_TIMEOUT });
      await joinRoom(guestBPage, invitation, GUEST_B);

      for (const roomPage of [page, guestAPage, guestBPage]) {
        const roster = roomPage.getByRole("region", { name: "Na sala" });
        if (roomPage === page) {
          await expect(roster.getByRole("button", { name: HOST_NAME })).toBeVisible({
            timeout: ROOM_TIMEOUT,
          });
        }
        await expect(roster.getByRole(roomPage === page ? "button" : "listitem", { name: HOST_NAME, exact: true })).toBeVisible({
          timeout: ROOM_TIMEOUT,
        });
        await expect(roster.getByRole(roomPage === page ? "button" : "listitem", { name: GUEST_A, exact: true })).toBeVisible({
          timeout: ROOM_TIMEOUT,
        });
        await expect(roster.getByRole(roomPage === page ? "button" : "listitem", { name: GUEST_B, exact: true })).toBeVisible({
          timeout: ROOM_TIMEOUT,
        });
      }

      await test.step("the host divides an unowned item among everyone", async () => {
        const editor = await openEditor(page, "Última cerveja");
        await editor.getByRole("button", { name: "Todos" }).click();
        await editor.getByRole("button", { name: "Salvar divisão" }).click();
        await expect(editor).toBeHidden({ timeout: ROOM_TIMEOUT });
        for (const guest of [guestAPage, guestBPage]) {
          await expect(quantityButton(guest, "Última cerveja", "um terço")).toBeVisible({
            timeout: ROOM_TIMEOUT,
          });
        }
        await hostRelease(page, "Última cerveja");
        for (const guest of [guestAPage, guestBPage]) {
          await expect(quantityButton(guest, "Última cerveja", "0")).toBeVisible({
            timeout: ROOM_TIMEOUT,
          });
        }
      });

      await test.step("feels like everyone's using the same client", async () => {
        await observeRemote(
          testInfo,
          "claim",
          () => claimUnits(guestAPage, "Cervejas", 2),
          async () => {
            await expect(
              itemRow(page, "Por unidade", "Cervejas").getByText("1 sem dono"),
            ).toBeVisible({ timeout: ROOM_TIMEOUT });
          },
        );
        await expect(quantityButton(guestAPage, "Cervejas", "2")).toBeVisible();

        await claimUnits(guestBPage, "Cervejas", 1);
        await expect(quantityButton(guestBPage, "Cervejas", "1")).toBeVisible({
          timeout: ROOM_TIMEOUT,
        });
        await expect(
          itemRow(page, "Por unidade", "Cervejas").getByText(/sem dono/),
        ).toHaveCount(0, { timeout: ROOM_TIMEOUT });

        await observeRemote(
          testInfo,
          "undo",
          () => stepper(guestAPage, "Cervejas").getByRole("button", { name: "Diminuir uma unidade" }).click(),
          async () => {
            await expect(
              itemRow(page, "Por unidade", "Cervejas").getByText("1 sem dono"),
            ).toBeVisible({ timeout: ROOM_TIMEOUT });
          },
        );
        await expect(quantityButton(guestAPage, "Cervejas", "1")).toBeVisible();

        const petiscoParts = await openParts(guestAPage, "Petisco");
        await expect(petiscoParts.getByRole("button", { name: "Metade" })).toBeEnabled();
        await hostClaimUnits(page, "Petisco", 1);
        await expect(
          petiscoParts.getByRole("button", { name: "Metade" }),
        ).toBeEnabled({ timeout: ROOM_TIMEOUT });
        await petiscoParts.getByRole("button", { name: "Metade" }).click();
        await expect(quantityButton(guestAPage, "Petisco", "metade")).toBeVisible({
          timeout: ROOM_TIMEOUT,
        });
        await expect(
          itemRow(guestAPage, "Por unidade", "Petisco").getByText("Você paga"),
        ).toBeVisible({ timeout: ROOM_TIMEOUT });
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
      await expect(quantityButton(guestBPage, "Cervejas", "1")).toBeVisible();

      const lastBeer = await adminClient
        .from("assignment_room_items")
        .select("id")
        .eq("room_id", roomId)
        .order("ordinal", { ascending: false })
        .limit(1)
        .single();
      const lastBeerId = lastBeer.data?.id;
      if (typeof lastBeerId !== "string") {
        throw new Error("room has no item rows");
      }

      const { promise: caioClaimHeld, resolve: releaseCaioClaim } =
        Promise.withResolvers<void>();
      await guestBPage.route("**/rest/v1/rpc/set_assignment_room_claim", async (route) => {
        await caioClaimHeld;
        await route.continue().catch(() => undefined);
      });

      await stepper(guestBPage, "Última cerveja")
        .getByRole("button", { name: "Pegar o item inteiro" })
        .click();
      await stepper(guestAPage, "Última cerveja")
        .getByRole("button", { name: "Pegar o item inteiro" })
        .click();
      await expect
        .poll(async () => {
          const { data } = await adminClient
            .from("assignment_room_claims")
            .select("participant_id")
            .eq("room_id", roomId)
            .eq("item_id", lastBeerId);
          return data?.length ?? 0;
        }, { timeout: ROOM_TIMEOUT })
        .toBe(1);
      await expect(quantityButton(guestAPage, "Última cerveja", "1")).toBeVisible({
        timeout: ROOM_TIMEOUT,
      });

      releaseCaioClaim();
      await expect(
        stepper(guestBPage, "Última cerveja").getByRole("button", { name: "Pegar o item inteiro" }),
      ).toBeDisabled({ timeout: ROOM_TIMEOUT });
      await expect
        .poll(async () => {
          const { data } = await adminClient
            .from("assignment_room_claims")
            .select("participant_id")
            .eq("room_id", roomId)
            .eq("item_id", lastBeerId);
          return data?.length ?? 0;
        }, { timeout: ROOM_TIMEOUT })
        .toBe(1);
      await guestBPage.unroute("**/rest/v1/rpc/set_assignment_room_claim");
      await expect(itemRow(guestBPage, "Por unidade", "Última cerveja").getByRole("alert")).toHaveCount(0);
      await expect(
        guestBPage.getByText(/Alguém pegou antes de você|Não está mais disponível/),
      ).toHaveCount(0);

      await guestBContext.setOffline(true);
      const roster = page.getByRole("region", { name: "Na sala" });
      await roster.getByRole("button", { name: GUEST_A }).click();
      await page.getByRole("button", { name: /^Remover (e liberar|da sala)/ }).click();
      await expect(roster.getByRole("button", { name: GUEST_A })).toHaveCount(0, {
        timeout: ROOM_TIMEOUT,
      });
      await expect(
        guestAPage.getByRole("heading", { name: "Convite inválido ou acesso expirado" }),
      ).toBeVisible({ timeout: ROOM_TIMEOUT });
      await expect(page.getByRole("button", { name: /^Revisar \d+ pendências?$/ })).toBeVisible();
      await expect(page.getByRole("button", { name: /^Encerrar sala/ })).toHaveCount(0);

      await guestBContext.setOffline(false);
      await waitForRoom(guestBPage);
      await expect(quantityButton(guestBPage, "Cervejas", "1")).toBeVisible({
        timeout: ROOM_TIMEOUT,
      });

      await hostClaimUnits(page, "Cervejas", 2);
      await hostClaimUnits(page, "Petisco", "resto");
      await hostClaimUnits(page, "Última cerveja", "inteira");
      await expect(page.getByRole("button", { name: "Encerrar sala", exact: true })).toBeEnabled({
        timeout: ROOM_TIMEOUT,
      });

      await observeRemote(
        testInfo,
        "close",
        () => page.getByRole("button", { name: "Encerrar sala", exact: true }).click(),
        async () => {
          await expect(guestBPage.getByText("Aguardando confirmação")).toBeVisible({
            timeout: ROOM_TIMEOUT,
          });
          await expect(quantityButton(guestBPage, "Cervejas", "1")).toBeDisabled({
            timeout: ROOM_TIMEOUT,
          });
        },
      );

      await page.getByRole("button", { name: "Corrigir escolhas" }).click();
      await page.getByRole("button", { name: "Voltar", exact: true }).click();
      const payerSection = page.getByRole("region", { name: /Quem pagou/ });
      await expect(payerSection).toBeVisible();
      await payerSection.getByRole("button").filter({ hasText: HOST_NAME }).click();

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
        totalCents: 11_001,
        serviceFeeBasisPoints: 1_000,
        fixedFeeCents: 1,
      });
      const { payload } = current;
      expect(payload.items.reduce((sum, item) => sum + item.totalPriceCents, 0)).toBe(10_000);
      expect(payload.shares.reduce((sum, cents) => sum + cents, 0)).toBe(11_001);
      expect(payload.payers.reduce((sum, payer) => sum + payer.amountCents, 0)).toBe(11_001);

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
            const ownRow = surface.getByRole("button", { name: surface === page ? /Você/ : /Ana Sala/ });
            if ((await ownRow.getAttribute("aria-expanded")) === "false") {
              await ownRow.click();
            }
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
      const invitation = await createLeftoverRoom(page, context, host, loginAs);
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

      await claimUnits(guestAPage, "Cervejas", 2);
      await claimUnits(guestBPage, "Cervejas", 1);
      await claimUnits(guestAPage, "Petiscos", 1);
      await expect(page.getByRole("button", { name: "Revisar 2 pendências", exact: true })).toBeVisible({ timeout: ROOM_TIMEOUT });
      await expect(page.getByRole("status").filter({ hasText: "Faltam Bia e Caio" })).toBeVisible({ timeout: ROOM_TIMEOUT });

      await doneToggle(guestAPage).click();
      await expect(doneToggle(guestAPage)).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByRole("status").filter({ hasText: "Falta Caio" })).toBeVisible({ timeout: ROOM_TIMEOUT });
      await expect(page.getByRole("img", { name: "Já escolheram: Bia", exact: true })).toBeVisible({ timeout: ROOM_TIMEOUT });

      await stepper(guestAPage, "Petiscos").getByRole("button", { name: "Diminuir uma unidade" }).click();
      await expect(doneToggle(guestAPage)).toHaveAttribute("aria-pressed", "false");
      await expect(page.getByRole("status").filter({ hasText: "Faltam Bia e Caio" })).toBeVisible({ timeout: ROOM_TIMEOUT });

      await doneToggle(guestAPage).click();
      await expect(page.getByRole("status").filter({ hasText: "Falta Caio" })).toBeVisible({ timeout: ROOM_TIMEOUT });
      await doneToggle(guestBPage).click();
      await expect(page.getByRole("status").filter({ hasText: "Todos já escolheram" })).toBeVisible({ timeout: ROOM_TIMEOUT });
      await expect(page.getByRole("img", { name: "Já escolheram: Bia e Caio", exact: true })).toBeVisible({ timeout: ROOM_TIMEOUT });

      await expect(suaParte(guestAPage)).toHaveAccessibleName(/R\$\s*44,00 ver cálculo/, { timeout: ROOM_TIMEOUT });
      await expect(suaParte(guestBPage)).toHaveAccessibleName(/R\$\s*22,00 ver cálculo/, { timeout: ROOM_TIMEOUT });

      await openLeftoverReview(page);
      const petiscos = leftoverRow(page, "Petiscos");
      const batata = leftoverRow(page, "Batata frita");
      await expect(petiscos.getByRole("checkbox")).toBeChecked();
      await expect(petiscos).toContainText("Sobrou 2 de 2");
      await expect(batata.getByRole("checkbox")).toBeChecked();
      await expect(batata).toContainText("Sobrou 1 de 1");
      await expect(page.getByText("Escolha quem divide.", { exact: true }).first()).toBeVisible();
      const dividir = page.getByRole("button", { name: "Dividir", exact: true });
      await expect(dividir).toBeDisabled();

      await personChip(page, GUEST_A).click();
      await personChip(page, GUEST_B).click();
      await expect(personChip(page, GUEST_A)).toHaveAttribute("aria-pressed", "true");
      await expect(personChip(page, GUEST_B)).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByText("Os itens restantes ficam", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: /R\$\s*27,50 ver cálculo/ }).click();
      const breakdown = page.getByRole("dialog", { name: /Cálculo de R\$\s*27,50/ });
      await expect(breakdown).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(breakdown).toBeHidden();

      await expect(dividir).toBeEnabled();
      await dividir.click();
      await expect(page.getByRole("region", { name: "Itens restantes" })).toBeHidden({ timeout: ROOM_TIMEOUT });
      await expect(page.getByRole("button", { name: /^Revisar \d+ pendências?$/ })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Encerrar sala", exact: true })).toBeEnabled({ timeout: ROOM_TIMEOUT });

      await expect(suaParte(guestAPage)).toHaveAccessibleName(/R\$\s*71,50 ver cálculo/, { timeout: ROOM_TIMEOUT });
      await expect(suaParte(guestBPage)).toHaveAccessibleName(/R\$\s*49,50 ver cálculo/, { timeout: ROOM_TIMEOUT });
    } finally {
      await Promise.allSettled([
        guestAContext?.close() ?? Promise.resolve(),
        guestBContext?.close() ?? Promise.resolve(),
      ]);
    }
  });

  test("updates the leftover review when a guest claims a listed item", async ({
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
      const invitation = await createLeftoverRoom(page, context, host, loginAs);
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

      await claimUnits(guestAPage, "Cervejas", 2);
      await claimUnits(guestBPage, "Cervejas", 1);
      await claimUnits(guestAPage, "Petiscos", 1);
      await openLeftoverReview(page);
      await personChip(page, GUEST_A).click();
      await personChip(page, GUEST_B).click();

      const petiscos = leftoverRow(page, "Petiscos");
      const batata = leftoverRow(page, "Batata frita");
      await expect(petiscos).toContainText("Sobrou 1 de 2");
      await expect(batata).toContainText("Sobrou 1 de 1");
      await expect(page.getByRole("button", { name: /R\$\s*22,00 ver cálculo/ })).toBeVisible();

      await stepper(guestBPage, "Batata frita").getByRole("button", { name: "Pegar o item inteiro" }).click();

      const notice = page.getByRole("status").filter({ hasText: "Caio pegou a Batata frita que sobrou" });
      await expect(notice).toBeVisible({ timeout: ROOM_TIMEOUT });
      await expect(batata).toHaveCount(0);
      await expect(petiscos.getByRole("checkbox")).toBeChecked();
      await expect(petiscos).toContainText("Sobrou 1 de 2");
      await expect(page.getByRole("button", { name: /R\$\s*5,50 ver cálculo/ })).toBeVisible({ timeout: ROOM_TIMEOUT });
      await expect(notice).toBeHidden({ timeout: ROOM_TIMEOUT });
    } finally {
      await Promise.allSettled([
        guestAContext?.close() ?? Promise.resolve(),
        guestBContext?.close() ?? Promise.resolve(),
      ]);
    }
  });

  test("moves a shared item between guests and per unit", async ({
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
        body: JSON.stringify({
          merchant: "Bar da sala",
          items: [
            {
              description: "Petisco",
              quantity: 1,
              unitPriceCents: 3_000,
              totalCents: 3_000,
            },
          ],
          serviceFeeBasisPoints: 0,
          fixedFeesCents: 0,
          totalCents: 3_000,
        }),
      });
    });
    await page.route("**/api/receipt/split-modes", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ modes: ["shared"] }),
      });
    });

    try {
      await loginAs(host, { navigate: false });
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

      const inviteDialog = page.getByRole("dialog", { name: "Chamar pra sala" });
      await expect(inviteDialog).toBeVisible();
      await inviteDialog.getByRole("button", { name: "Copiar link" }).click();
      await expect(inviteDialog.getByRole("button", { name: "Link copiado" })).toBeVisible();
      const invitation = await page.evaluate<string>(
        "window.__copiedText ?? ''",
      );
      await inviteDialog.getByRole("button", { name: "Fechar diálogo" }).click();
      await expect(inviteDialog).toBeHidden();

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

      await expect(page.getByRole("region", { name: "Compartilhado" })).toBeVisible();
      await expect(page.getByRole("region", { name: "Por unidade" })).toHaveCount(0);

      const biaRow = itemRow(guestAPage, "Compartilhado", "Petisco");
      const caioRow = itemRow(guestBPage, "Compartilhado", "Petisco");
      await expect(biaRow.getByText("Se entrar, você paga")).toBeVisible({ timeout: ROOM_TIMEOUT });
      await expect(biaRow.getByRole("button", { name: "R$ 30,00 ver cálculo" })).toBeVisible();

      await biaRow.getByRole("button", { name: "Entrar" }).click();
      await expect(biaRow.getByText("Você paga")).toBeVisible({ timeout: ROOM_TIMEOUT });
      await expect(biaRow.getByRole("button", { name: "R$ 30,00 ver cálculo" })).toBeVisible();

      await caioRow.getByRole("button", { name: "Entrar" }).click();
      await expect(caioRow.getByText("Você paga")).toBeVisible({ timeout: ROOM_TIMEOUT });
      await expect(biaRow.getByRole("button", { name: "R$ 15,00 ver cálculo" })).toBeVisible({
        timeout: ROOM_TIMEOUT,
      });
      await expect(caioRow.getByRole("button", { name: "R$ 15,00 ver cálculo" })).toBeVisible();
      await expect(
        itemRow(page, "Compartilhado", "Petisco").getByRole("button", { name: "R$ 15,00 ver cálculo" }),
      ).toBeVisible({ timeout: ROOM_TIMEOUT });

      await caioRow.getByRole("button", { name: "Sair" }).click();
      await expect(biaRow.getByRole("button", { name: "R$ 30,00 ver cálculo" })).toBeVisible({
        timeout: ROOM_TIMEOUT,
      });
      await expect(caioRow.getByRole("button", { name: "Entrar" })).toBeVisible({
        timeout: ROOM_TIMEOUT,
      });

      await caioRow.getByRole("button", { name: "Entrar" }).click();
      await expect(biaRow.getByRole("button", { name: "R$ 15,00 ver cálculo" })).toBeVisible({
        timeout: ROOM_TIMEOUT,
      });

      await itemRow(page, "Compartilhado", "Petisco")
        .getByRole("button", { name: "Mais opções de Petisco" })
        .click();
      await page.getByRole("button", { name: "Mudar para Por unidade" }).click();
      const notice = page.getByRole("status").filter({ hasText: /Petisco virou por unidade/ });
      const undo = page.getByRole("button", { name: "Desfazer" });
      await expect(notice).toBeVisible({ timeout: ROOM_TIMEOUT });
      await expect(undo).toBeVisible();
      await expect(page.getByRole("region", { name: "Compartilhado" })).toHaveCount(0);
      await expect(page.getByRole("region", { name: "Por unidade" })).toBeVisible();
      for (const guest of [guestAPage, guestBPage]) {
        await expect(quantityButton(guest, "Petisco", "metade")).toBeVisible({
          timeout: ROOM_TIMEOUT,
        });
      }

      await undo.click();
      await expect(page.getByRole("region", { name: "Compartilhado" })).toBeVisible({
        timeout: ROOM_TIMEOUT,
      });
      await expect(page.getByRole("region", { name: "Por unidade" })).toHaveCount(0);
      await expect(biaRow.getByText("Você paga")).toBeVisible({ timeout: ROOM_TIMEOUT });
      await expect(caioRow.getByText("Você paga")).toBeVisible({ timeout: ROOM_TIMEOUT });
      await expect(biaRow.getByRole("button", { name: "R$ 15,00 ver cálculo" })).toBeVisible({
        timeout: ROOM_TIMEOUT,
      });
      await expect(caioRow.getByRole("button", { name: "R$ 15,00 ver cálculo" })).toBeVisible();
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

    const perUnit = page.getByRole("region", { name: "Por unidade" }).getByRole("listitem");
    await expect(perUnit).toHaveCount(3);
    const combinedItem = perUnit.filter({ hasText: /R\$\s*60,00/ });
    await expect(combinedItem).toContainText(/5\s*×\s*R\$\s*12,00/);
    await expect(perUnit.filter({ hasText: /R\$\s*14,00/ })).toContainText(/1\s*×\s*R\$\s*14,00/);
  });
});
