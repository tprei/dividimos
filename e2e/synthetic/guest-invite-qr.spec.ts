import { test, expect } from "../fixtures";

test.describe("Guest invite can be scanned", () => {
  test("offers a QR code alongside the link actions", async ({ page, seed, loginAs }) => {
    const { users: [alice], group } = await seed.createGroupOf("Grupo Convidado", "Alice Anfitriã");
    const expense = await seed.createGuestExpense(group.id, alice.id, {
      title: "Café com convidado",
      guestName: "Jj",
      hostShareCents: 2500,
      guestShareCents: 2500,
    });

    await loginAs(alice);
    await page.goto(`/app/bill/${expense.id}`);

    await page.getByRole("button", { name: /^Convidar/ }).click();
    await page.getByRole("button", { name: /Gerar link/ }).click();

    // The claim URL is drawn, never printed: the app's own reader at /auth
    // decodes this exact payload.
    await expect(page.getByRole("img", { name: "QR code do convite de Jj" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Copiar link" })).toBeVisible();
  });
});
