import type { BrowserContext, Page } from "@playwright/test";
import { test, expect } from "../fixtures";

async function recordWhatsApp(context: BrowserContext, page: Page) {
  const requests: { url: string; referrer: string | null }[] = [];
  await context.route(
    (url) => url.hostname === "wa.me" || url.hostname.endsWith("whatsapp.com"),
    async (route) => {
      const request = route.request();
      requests.push({ url: request.url(), referrer: await request.headerValue("referer") });
      return route.fulfill({ contentType: "text/html", body: "<title>WhatsApp</title>" });
    },
  );
  // The real clipboard write stays, so a write the browser refuses fails the
  // test; headless browsers have no share sheet, so that one only records.
  // Page-scoped: popups open at about:blank, where navigator.clipboard is undefined.
  await page.addInitScript(() => {
    const write = navigator.clipboard.writeText.bind(navigator.clipboard);
    navigator.clipboard.writeText = (text: string) =>
      write(text).then(() => {
        window.__copiedText = text;
      });
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: (data: ShareData) => {
        window.__sharedUrl = data.url;
        return Promise.resolve();
      },
    });
  });
  return requests;
}

test.describe("Keyed links reach WhatsApp without their key on the wire", () => {
  test("guest and group links go through the clipboard or the share sheet", async ({
    page,
    context,
    seed,
    loginAs,
    isMobile,
    baseURL,
  }) => {
    const alice = await seed.createUser({ name: "Alice Anfitriã" });
    const group = await seed.createGroup(alice.id, [], "Grupo com chave");
    const expense = await seed.createExpense(group.id, alice.id, [alice.id], {
      title: "Café com convidado",
      totalCents: 5000,
      expenseType: "single_amount",
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "guest", guestId: null, displayName: "Jj" },
      ],
      shares: [2500, 2500],
      payers: [{ participantIndex: 0, amountCents: 5000 }],
    });
    if (!isMobile) {
      // The Chromium headless shell denies clipboard writes even in a focused tap.
      await context.grantPermissions(["clipboard-write"], { origin: baseURL });
    }
    const requests = await recordWhatsApp(context, page);
    const handedOver = () =>
      page.evaluate((mobile) => (mobile ? window.__sharedUrl : window.__copiedText), isMobile);

    await loginAs(alice);
    await page.goto(`/app/bill/${expense.id}`);
    await page.getByRole("button", { name: /^Convidar/ }).click();
    await page.getByRole("button", { name: /Gerar link/ }).click();
    await page.getByRole("button", { name: "Enviar no WhatsApp" }).click();
    await expect.poll(handedOver).toMatch(/\/claim#gst1_[\w-]{43}~[\w-]{43}$/);

    await page.goto(`/app/groups/${group.id}`);
    await page.getByRole("radio", { name: "Membros" }).click();
    await page.getByRole("button", { name: "Compartilhar link e QR code do grupo" }).click();
    await expect(page.getByText("Desativar link")).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Enviar pelo WhatsApp" }).click();
    await expect.poll(handedOver).toMatch(/\/join\/[\w-]+#[\w-]{43}$/);

    if (isMobile) {
      expect(requests).toEqual([]);
    } else {
      await expect(page.getByText("Mensagem copiada, é só colar no WhatsApp")).toBeVisible();
      await expect.poll(() => requests).toEqual([
        { url: "https://wa.me/", referrer: null },
        { url: "https://wa.me/", referrer: null },
      ]);
    }
  });
});
