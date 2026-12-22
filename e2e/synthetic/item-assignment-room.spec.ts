import { devices } from "@playwright/test";
import type { Browser, BrowserContext, Locator, Page, TestInfo } from "@playwright/test";
import { expect, test } from "../fixtures";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
const ROOM_TIMEOUT = 5_000;
const HOST_NAME = "Ana Sala";
const GUEST_A = "Bia";
const GUEST_B = "Caio";

// Board rows live in named lists, so every helper scopes to the list plus the
// item row instead of relying on DOM order.
type RoomList = "Itens" | "Ainda sem dono" | "Minha parte";

function itemCard(page: Page, list: RoomList, description: string): Locator {
  return page
    .getByRole("region", { name: list })
    .locator("li[data-item-id]")
    .filter({ has: page.getByText(description, { exact: true }) });
}

function rowButton(page: Page, list: RoomList, description: string): Locator {
  if (list === "Itens") {
    return itemCard(page, list, description).getByRole("button", {
      name: description,
      exact: true,
    });
  }
  return itemCard(page, list, description).getByRole("button", {
    name: new RegExp(`(Escolher quantidade de|Editar escolhas de) ${description}`),
  });
}

async function waitForRoom(page: Page): Promise<void> {
  // Creating a room opens the invitation over the board, and a modal takes the
  // background out of the accessibility tree, so this waits on text.
  await page.waitForURL(/\/room\/[0-9a-f-]{36}/i, { timeout: 20_000 });
  await expect(page.getByText("Bar da sala").first()).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByText("Reconectando.", { exact: false })).toBeHidden({
    timeout: 20_000,
  });
}

async function claimQuantity(
  page: Page,
  list: RoomList,
  description: string,
  quantity: string,
): Promise<void> {
  if (list === "Itens") {
    const card = itemCard(page, "Itens", description);
    const toggle = card.getByRole("button", { name: description, exact: true });
    if ((await toggle.getAttribute("aria-expanded")) === "false") {
      await toggle.click();
    }
    const editor = card.getByRole("form", { name: `Dividir ${description}` });
    await editor.getByRole("radio", { name: "Ajustar" }).click();
    const self = editor.getByRole("button", { name: "Você", exact: true });
    if ((await self.getAttribute("aria-pressed")) === "false") await self.click();
    const slider = editor.getByRole("slider", { name: "Parte de Você" });
    if ((await slider.getAttribute("max")) === "100") {
      await editor.getByRole("button", { name: "Limpar" }).click();
      await editor.getByRole("radio", { name: "Igual" }).click();
      await self.click();
    } else {
      await slider.press("Home");
      for (let unit = 0; unit < Number(quantity); unit += 1) await slider.press("ArrowRight");
    }
    await editor.getByRole("button", { name: "Salvar divisão" }).click();
    await expect(editor).toBeHidden({ timeout: ROOM_TIMEOUT });
    return;
  }
  await rowButton(page, list, description).click();
  const dialog = page.getByRole("dialog", { name: description });
  const option =
    quantity === "1"
      ? (await dialog.getByRole("button", { name: "Inteira", exact: true }).isVisible())
        ? dialog.getByRole("button", { name: "Inteira", exact: true })
        : dialog.getByRole("button", { name: "1", exact: true })
      : dialog.getByRole("button", { name: quantity, exact: true });
  await option.click();
  await dialog.getByRole("button", { name: /^Peguei / }).click();
  await expect(dialog).toBeHidden({ timeout: ROOM_TIMEOUT });
}

// A production build copies the canonical production origin, so guests join
// through the same path and fragment on the server under test.
function localInvitation(invitation: string): string {
  const url = new URL(invitation);
  return `${url.pathname}${url.hash}`;
}

async function joinRoom(page: Page, invitation: string, displayName: string): Promise<void> {
  await page.goto(localInvitation(invitation));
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

test.describe("Assignment room multi-client acceptance", () => {
  test.setTimeout(600_000);
  test("feels like everyone's using the same client", async ({
    adminClient,
    browser,
    context,
    isMobile,
    loginAs,
    openContext,
    page,
    seed,
  }, testInfo) => {
    const host = await seed.createUser({ name: HOST_NAME });
    let guestAContext: BrowserContext | null = null;
    let guestBContext: BrowserContext | null = null;

    // WebKit rejects the clipboard permissions Chromium grants, so record what
    // the app copies instead of reading the real clipboard.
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
      expect(roomId).toMatch(/^[0-9a-f-]{36}$/i);
      // Creating the room presents the invitation on arrival; the header
      // trigger keeps it reachable without scrolling.
      const inviteDialog = page.getByRole("dialog", { name: "Sala de itens" });
      await expect(inviteDialog).toBeVisible();
      await inviteDialog.getByRole("button", { name: "Copiar link" }).click();
      await expect(inviteDialog.getByRole("button", { name: "Link copiado" })).toBeVisible();
      const invitation = await page.evaluate<string>(
        "window.__copiedText ?? ''",
      );
      expect(invitation).toMatch(new RegExp(`/room/${roomId}#armj1_`));
      await inviteDialog.getByRole("button", { name: "Entrar na sala" }).click();
      await expect(inviteDialog).toBeHidden();
      await expect(page.getByRole("button", { name: "Convidar" })).toBeVisible();
      await expect(page.getByRole("region", { name: "Na sala" }).getByRole("button", { name: HOST_NAME })).toBeVisible();

      // The people who scan the QR are on phones, so the joiners run on the
      // real iPhone and Pixel descriptors instead of an invented viewport.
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
        } else {
          await expect(roster.getByText("3 pessoas na sala")).toBeVisible({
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
        const card = itemCard(page, "Itens", "Última cerveja");
        await card.getByRole("button", { name: "Última cerveja", exact: true }).click();
        const editor = card.getByRole("form", { name: "Dividir Última cerveja" });
        await editor.getByRole("button", { name: "Todos" }).click();
        await editor.getByRole("button", { name: "Salvar divisão" }).click();
        await expect(editor).toBeHidden({ timeout: ROOM_TIMEOUT });
        for (const guest of [guestAPage, guestBPage]) {
          await expect(itemCard(guest, "Minha parte", "Última cerveja").getByText("⅓", { exact: true }))
            .toBeVisible({ timeout: ROOM_TIMEOUT });
        }
        await card.getByRole("button", { name: "Última cerveja", exact: true }).click();
        await editor.getByRole("button", { name: "Limpar" }).click();
        await editor.getByRole("button", { name: "Liberar item" }).click();
        await expect(editor).toBeHidden({ timeout: ROOM_TIMEOUT });
        for (const guest of [guestAPage, guestBPage]) {
          await expect(itemCard(guest, "Minha parte", "Última cerveja")).toHaveCount(0);
        }
      });

      await test.step("feels like everyone's using the same client", async () => {
        await observeRemote(
          testInfo,
          "claim",
          async () => {
            await claimQuantity(guestAPage, "Ainda sem dono", "Cervejas", "2");
            await expect(
              itemCard(guestAPage, "Minha parte", "Cervejas").getByText("2 de 3"),
            ).toBeVisible();
          },
          async () => {
            await expect(
              itemCard(page, "Itens", "Cervejas").getByText("1 sobrando"),
            ).toBeVisible({ timeout: ROOM_TIMEOUT });
            // Asking for more than the room still holds is refused before any
            // request leaves the phone, and the draft stays put.
            const remoteDialog = guestBPage.getByRole("dialog", { name: "Cervejas" });
            await rowButton(guestBPage, "Ainda sem dono", "Cervejas").click();
            await expect(remoteDialog.getByRole("button", { name: "2", exact: true })).toHaveCount(0);
            await expect(
              remoteDialog.getByRole("button", { name: "Escolha uma quantidade" }),
            ).toBeDisabled();
            await remoteDialog.getByRole("button", { name: "Fechar diálogo" }).click();
          },
        );

        await claimQuantity(guestBPage, "Ainda sem dono", "Cervejas", "1");
        await expect(
          itemCard(page, "Itens", "Cervejas").getByText(/sobrando|Sem dono|incompleto/),
        ).toHaveCount(0, { timeout: ROOM_TIMEOUT });

        await observeRemote(
          testInfo,
          "undo",
          () => claimQuantity(guestAPage, "Minha parte", "Cervejas", "1"),
          async () => {
            await expect(
              itemCard(page, "Itens", "Cervejas").getByText("1 sobrando"),
            ).toBeVisible({ timeout: ROOM_TIMEOUT });
          },
        );

        const guestBPetisco = itemCard(guestBPage, "Ainda sem dono", "Petisco");
        await guestBPetisco
          .getByRole("button", { name: "Escolher quantidade de Petisco" })
          .click();
        const petiscoDialog = guestBPage.getByRole("dialog", { name: "Petisco" });
        const optionTwo = petiscoDialog.getByRole("button", { name: "2", exact: true });
        // A claim landing elsewhere in the room must not throw away what this
        // person is choosing, and must not submit it either.
        await optionTwo.click();
        await expect(optionTwo).toHaveAttribute("aria-pressed", "true");
        await claimQuantity(page, "Itens", "Cervejas", "1");
        await expect(optionTwo).toBeVisible({ timeout: ROOM_TIMEOUT });
        await expect(optionTwo).toHaveAttribute("aria-pressed", "true");
        await expect(petiscoDialog.getByRole("button", { name: /^Peguei / })).toBeEnabled();
        const optionOne = petiscoDialog.getByRole("button", { name: "1", exact: true });
        await optionOne.click();
        await petiscoDialog.getByRole("button", { name: /^Peguei / }).click();
        await expect(
          itemCard(guestBPage, "Minha parte", "Petisco").getByText("1 de 3"),
        ).toBeVisible({ timeout: ROOM_TIMEOUT });

        await itemCard(guestBPage, "Minha parte", "Petisco")
          .getByRole("button", { name: "Escolher quantidade de Petisco" })
          .click();
        await expect(petiscoDialog.getByRole("button", { name: "1", exact: true })).toHaveAttribute(
          "aria-pressed",
          "true",
        );
        await petiscoDialog.getByRole("button", { name: "2", exact: true }).click();
        await guestBPage.keyboard.press("Escape");
        await guestBPage
          .getByRole("alertdialog", { name: "Descartar esta escolha não salva?" })
          .getByRole("button", { name: "Descartar", exact: true })
          .click();
        await expect(petiscoDialog).toBeHidden();
        const reopenPetisco = itemCard(guestBPage, "Minha parte", "Petisco").getByRole(
          "button",
          { name: "Escolher quantidade de Petisco" },
        );
        // Dismissing the editor hands focus back to the row that opened it.
        // Touch profiles deliberately skip that, so a focus ring never appears
        // after a tap; there the row only has to be reachable again.
        if (isMobile) {
          await expect(reopenPetisco).toBeVisible();
        } else {
          await expect(reopenPetisco).toBeFocused();
        }
        await reopenPetisco.click();
        await expect(
          petiscoDialog.getByRole("button", { name: "1", exact: true }),
        ).toHaveAttribute("aria-pressed", "true", { timeout: ROOM_TIMEOUT });
        await petiscoDialog.getByRole("button", { name: "Fechar diálogo" }).click();

        // Caio already holds one of the three, so the host's third leaves one.
        await claimQuantity(page, "Itens", "Petisco", "1");
        await expect(
          itemCard(page, "Itens", "Petisco").getByText("1 sobrando"),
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
      await expect(
        itemCard(guestBPage, "Minha parte", "Petisco").getByText("1 de 3"),
      ).toBeVisible();

      // Caio lines up the last unit while Bia takes it first. Only one claim
      // may land, and Caio must be told rather than silently overwriting it.
      const lastBeerCard = itemCard(page, "Itens", "Última cerveja");
      const lastBeerId = await lastBeerCard.getAttribute("data-item-id");
      if (!lastBeerId) throw new Error("Última cerveja has no item id on the host board");

      const finalDialogB = guestBPage.getByRole("dialog", { name: "Última cerveja" });
      await rowButton(guestBPage, "Ainda sem dono", "Última cerveja").click();
      await finalDialogB.getByRole("button", { name: "Inteira", exact: true }).click();

      await rowButton(guestAPage, "Ainda sem dono", "Última cerveja").click();
      const finalDialogA = guestAPage.getByRole("dialog", { name: "Última cerveja" });
      await finalDialogA.getByRole("button", { name: "Inteira", exact: true }).click();
      await finalDialogA.getByRole("button", { name: /^Peguei / }).click();
      await expect
        .poll(
          async () => {
            const { data } = await adminClient
              .from("assignment_room_claims")
              .select("participant_id")
              .eq("room_id", roomId as string)
              .eq("item_id", lastBeerId);
            return data?.length ?? 0;
          },
          { timeout: ROOM_TIMEOUT },
        )
        .toBe(1);

      await expect(finalDialogB.getByRole("alert")).toBeVisible({ timeout: ROOM_TIMEOUT });
      await expect(
        finalDialogB.getByRole("button", { name: "Escolha uma quantidade" }),
      ).toBeDisabled();
      await guestBPage.keyboard.press("Escape");
      await expect(finalDialogB).toBeHidden({ timeout: ROOM_TIMEOUT });

      await guestBContext.setOffline(true);
      const roster = page.getByRole("region", { name: "Na sala" });
      await roster.getByRole("button", { name: GUEST_A }).click();
      await page.getByRole("button", { name: /^Remover (· libera|da sala)/ }).click();
      await expect(roster.getByRole("button", { name: GUEST_A })).toHaveCount(0, {
        timeout: ROOM_TIMEOUT,
      });
      const removedState = guestAPage.getByRole("heading", {
        name: "Convite inválido ou acesso expirado",
      });
      await expect(removedState).toBeVisible({ timeout: ROOM_TIMEOUT });
      await expect(page.getByRole("button", { name: /^Encerrar sala/ })).toBeDisabled();

      const reconnectStartedAt = performance.now();
      await guestBContext.setOffline(false);
      await waitForRoom(guestBPage);
      testInfo.annotations.push({
        type: "room-reconnect",
        description: `topic rotation recovery: ${Math.round(performance.now() - reconnectStartedAt)}ms; transport: Supabase private broadcast`,
      });
      const backgroundTab = await guestBContext.newPage();
      await backgroundTab.bringToFront();
      await guestBPage.bringToFront();
      await backgroundTab.close();
      await waitForRoom(guestBPage);
      await expect(
        itemCard(guestBPage, "Minha parte", "Petisco").getByText("1 de 3"),
      ).toBeVisible();

      await claimQuantity(page, "Itens", "Cervejas", "2");
      await claimQuantity(page, "Itens", "Petisco", "2");

      // Caio releases his beer from his own phone while the room is still open.
      const guestBBeerDialog = guestBPage.getByRole("dialog", { name: "Cervejas" });
      const releaseBeer = rowButton(guestBPage, "Minha parte", "Cervejas");
      await expect(releaseBeer).toBeEnabled({ timeout: ROOM_TIMEOUT });
      await releaseBeer.click();
      await guestBBeerDialog.getByRole("button", { name: /^Remover (minha escolha|escolha de)/ }).click();
      await guestBBeerDialog.getByRole("button", { name: /^Tirar · libera/ }).click();
      await expect(guestBBeerDialog).toBeHidden({ timeout: ROOM_TIMEOUT });
      await expect(
        itemCard(guestBPage, "Ainda sem dono", "Cervejas").getByText(/Restam 1 de 3/),
      ).toBeVisible({ timeout: ROOM_TIMEOUT });
      // The freed unit reaches the host only by sync, and claiming three fails
      // while the host board still shows nothing available.
      await expect(
        itemCard(page, "Itens", "Cervejas").getByText("1 sobrando"),
      ).toBeVisible({ timeout: ROOM_TIMEOUT });
      await claimQuantity(page, "Itens", "Cervejas", "3");
      await expect(itemCard(guestBPage, "Ainda sem dono", "Cervejas")).toHaveCount(0);

      const closeChoices = page.getByRole("button", { name: /^Encerrar sala/ });
      if (!(await closeChoices.isEnabled())) {
        await claimQuantity(page, "Itens", "Última cerveja", "1");
      }
      await expect(closeChoices).toBeEnabled({ timeout: ROOM_TIMEOUT });
      await observeRemote(
        testInfo,
        "close",
        () => page.getByRole("button", { name: /^Encerrar sala/ }).click(),
        async () => {
          await expect(guestBPage.getByText("Aguardando confirmação")).toBeVisible({
            timeout: ROOM_TIMEOUT,
          });
          await expect(
            itemCard(guestBPage, "Minha parte", "Petisco").getByRole("button", {
              name: "Escolher quantidade de Petisco",
            }),
          ).toBeDisabled();
        },
      );

      // The host reviews the room and can return to the review without reopening
      // admissions; closed-room corrections stay host-only.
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
      // The dropped response either surfaces a retry or the room already shows
      // the registered bill via realtime recovery; both end registered.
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
        .eq("id", roomId as string)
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
      const { roomKey, bill, participantIndexes } = await seed.roomInitialBill(host.id, roomId as string);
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
            roomId: roomId as string,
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
              surface.getByLabel("Por pessoa").getByText("Cervejas geladas", { exact: true }),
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
});
