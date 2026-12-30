import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";
import { RECEIPT_PHOTO } from "../receipt-upload";

// The worker answers the phone's post, so it has to run here.
test.use({ serviceWorkers: "allow" });
test.skip(({ browserName }) => browserName !== "chromium", "Only Chrome hands an image from another app to a web app.");

/** Posts the image the way Chrome does when the person picks Dividimos in the phone's share menu. */
async function shareFromAnotherApp(page: Page): Promise<void> {
  await page.goto("/privacy");
  await page.evaluate(async (photo) => {
    await navigator.serviceWorker.ready;
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (link === null) throw new Error("the page has no manifest");
    const { action, method, enctype, params } = (await (await fetch(link.href)).json()).share_target;
    const bytes = Uint8Array.from(atob(photo.base64), (char) => char.charCodeAt(0));
    const files = new DataTransfer();
    files.items.add(new File([bytes], photo.name, { type: photo.mimeType }));
    const input = Object.assign(document.createElement("input"), { type: "file", name: params.files[0].name, files: files.files });
    const form = Object.assign(document.createElement("form"), { action, method, enctype });
    form.append(input);
    document.body.append(form);
    form.submit();
  }, { base64: RECEIPT_PHOTO.buffer.toString("base64"), name: RECEIPT_PHOTO.name, mimeType: RECEIPT_PHOTO.mimeType });
  await expect(page.getByRole("img", { name: "Imagem que você compartilhou" })).toBeVisible({ timeout: 15_000 });
}

test("registers the Pix of a comprovante shared by the bank's app", async ({ page, seed, loginAs }) => {
  const alice = await seed.createUser({ name: "Alice Manda" });
  const bob = await seed.createUser({ name: "Bob Recebe" });
  const group = await seed.createGroup(alice.id, [bob.id], "Grupo do comprovante");
  await seed.createExpense(group.id, bob.id, [alice.id, bob.id], {
    title: "Churrasco",
    totalCents: 10_000,
    expenseType: "single_amount",
  });
  await loginAs(alice, { navigate: false });

  await shareFromAnotherApp(page);
  await page.getByRole("button", { name: /^Eu mandei um Pix para/ }).click();
  await page.getByRole("button", { name: /Bob Recebe/ }).click();
  await page.getByTestId("group-payment-confirm").click();

  await expect(page.getByRole("heading", { name: "Pagamento registrado" })).toBeVisible({ timeout: 15_000 });
  const ids = await seed.settlementIds(group.id);
  expect(ids).toHaveLength(1);
  expect(await seed.getSettlement(alice.id, group.id, ids[0])).toEqual({
    id: ids[0], fromKind: "user", fromId: alice.id, toUserId: bob.id, amountCents: 5_000, voided: false,
  });

  await page.getByRole("button", { name: "Fechar" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await page.goto("/app/share");
  await expect(page).toHaveURL(/\/app$/);
});

test("reads the bill of a screenshot shared by another app", async ({ page, seed, loginAs }) => {
  const alice = await seed.createUser({ name: "Alice Pede" });
  await loginAs(alice, { navigate: false });
  await page.route("**/api/receipt/ocr", (route) => route.fulfill({
    json: {
      merchant: "Lanchonete da Praia",
      items: [{ description: "Combo família", quantity: 1, unitPriceCents: 9_000, totalCents: 9_000, splitMode: "shared" }],
      printedSubtotalCents: 9_000,
      adjustments: [],
      totalCents: 9_000,
    },
  }));

  await shareFromAnotherApp(page);
  await page.getByRole("button", { name: /^Uma conta/ }).click();

  await expect(page.getByRole("button", { name: "Dividir manualmente" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Combo família")).toBeVisible();
});
