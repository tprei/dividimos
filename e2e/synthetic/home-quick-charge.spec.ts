import type { Locator } from "@playwright/test";
import { test, expect } from "../fixtures";

// toBeInViewport({ ratio: 1 }) is unreliable on WebKit: its IntersectionObserver
// trims 1/64 CSS px off an edge that rests on an integer pixel. Compare the
// rect with the visible viewport instead, allowing one device pixel.
async function sitsInsideViewport(locator: Locator) {
  return locator.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const viewport = window.visualViewport;
    if (!viewport) throw new Error("visualViewport is unavailable");
    const slack = 1 / window.devicePixelRatio;
    return (
      rect.top >= viewport.offsetTop - slack &&
      rect.left >= viewport.offsetLeft - slack &&
      rect.bottom <= viewport.offsetTop + viewport.height + slack &&
      rect.right <= viewport.offsetLeft + viewport.width + slack
    );
  });
}

test.describe("Home quick charge and Pix amount editing", () => {
  test("quick charge is a top-level home action gated on a Pix key", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({
      name: "Alice Home",
      pixKeyType: "email",
      pixKey: "alice-home@test.dividimos.local",
    });

    await loginAs(alice);
    const quickCharge = page.getByRole("button", { name: "Cobrar rápido" });
    await expect(quickCharge).toBeEnabled();
    await quickCharge.click();
    await expect(page.getByRole("heading", { name: "Cobrar rápido" })).toBeVisible();
  });

  test("the charge stays clear of its button and fits without scrolling once the QR appears", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({
      name: "Alice QR",
      pixKeyType: "email",
      pixKey: "alice-qr@test.dividimos.local",
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await loginAs(alice);
    const quickCharge = page.getByRole("button", { name: "Cobrar rápido" });
    await quickCharge.click();

    const surface = page.getByTestId("quick-charge-modal");
    const sitsClearOfButton = async () => {
      const [surfaceBox, buttonBox] = await Promise.all([
        surface.boundingBox(),
        quickCharge.boundingBox(),
      ]);
      return Boolean(
        surfaceBox &&
          buttonBox &&
          (surfaceBox.y + surfaceBox.height <= buttonBox.y ||
            surfaceBox.y >= buttonBox.y + buttonBox.height),
      );
    };
    await expect.poll(sitsClearOfButton).toBe(true);
    const sideRelativeToButton = async () => {
      const [surfaceBox, buttonBox] = await Promise.all([
        surface.boundingBox(),
        quickCharge.boundingBox(),
      ]);
      if (!surfaceBox || !buttonBox) throw new Error("surface or button lost its box");
      if (surfaceBox.x + surfaceBox.width <= buttonBox.x) return "inline-start";
      if (surfaceBox.y >= buttonBox.y + buttonBox.height) return "bottom";
      if (surfaceBox.y + surfaceBox.height <= buttonBox.y) return "top";
      return "overlap";
    };
    const initialSide = await sideRelativeToButton();

    await page.getByRole("button", { name: "Adicionar R$20", exact: true }).click();
    await page.getByRole("button", { name: "Gerar QR" }).click();
    await expect(page.getByRole("img", { name: /QR Pix de/ })).toBeVisible();

    await expect.poll(sitsClearOfButton).toBe(true);
    expect(await sideRelativeToButton()).toBe(initialSide);
    expect(await surface.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);
    const jaRecebi = page.getByRole("button", { name: "Já recebi" });
    const copiarCodigo = page.getByRole("button", { name: "Copiar código" });
    await expect.poll(() => sitsInsideViewport(jaRecebi)).toBe(true);
    await expect.poll(() => sitsInsideViewport(copiarCodigo)).toBe(true);
  });

  test("an amount the app cannot read is not charged until it is fixed", async ({
    page,
    seed,
    loginAs,
  }) => {
    const taina = await seed.createUser({
      name: "Tainá Buffet",
      pixKeyType: "email",
      pixKey: "taina-buffet@test.dividimos.local",
    });

    await loginAs(taina);
    await page.getByRole("button", { name: "Cobrar rápido" }).click();
    const surface = page.getByTestId("quick-charge-modal");
    const amount = surface.getByRole("textbox", { name: "Valor da cobrança" });
    const generate = surface.getByRole("button", { name: "Gerar QR" });

    await amount.pressSequentially("7,831.13");
    await expect(amount).toHaveValue("7,831.13");
    await expect(surface.getByRole("alert")).toHaveText("Escreva assim: 10,50. O máximo é R$ 999.999,99.");
    await expect(generate).toBeDisabled();

    await amount.fill("7.831,13");
    await expect(surface.getByRole("alert")).toBeHidden();
    await generate.click();
    await expect(surface.getByRole("img", { name: /QR Pix de R\$\s*7\.831,13/ })).toBeVisible();
  });

  test("a charge is recorded when the keyboard leaves a space after its description", async ({
    page,
    seed,
    loginAs,
  }) => {
    const dirce = await seed.createUser({
      name: "Dirce Tapioca",
      pixKeyType: "email",
      pixKey: "dirce-tapioca@test.dividimos.local",
    });

    await loginAs(dirce);
    await page.getByRole("button", { name: "Cobrar rápido" }).click();
    const surface = page.getByTestId("quick-charge-modal");
    await surface.getByRole("textbox", { name: "Valor da cobrança" }).fill("43,22");
    await surface.getByRole("textbox", { name: "Descrição (opcional)" }).pressSequentially("Tapioca da feira ");
    await surface.getByRole("button", { name: "Gerar QR" }).click();
    await expect(surface.getByRole("img", { name: /QR Pix de R\$\s*43,22/ })).toBeVisible({ timeout: 15_000 });
    await surface.getByRole("button", { name: "Já recebi" }).click();
    await expect(page.getByRole("heading", { name: "Pagamento recebido" })).toBeVisible({ timeout: 15_000 });

    await page.goto("/app/charges");
    await expect(page.getByText("Tapioca da feira", { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("Recebido", { exact: true })).toBeVisible();
  });

  test("a charge can be slid to and typed as an exact amount", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({
      name: "Alice Cobra",
      pixKeyType: "email",
      pixKey: "alice-cobra@test.dividimos.local",
    });
    const bob = await seed.createUser({ name: "Bob Deve" });
    const group = await seed.createGroup(alice.id, [bob.id], "Grupo Pix");
    await seed.createExpense(group.id, alice.id, [alice.id, bob.id], {
      title: "Jantar Pix",
      totalCents: 8150,
      expenseType: "single_amount",
    });

    await loginAs(alice);
    await page.getByRole("button", { name: /^Bob Deve, .*Grupo Pix, Cobrar$/ }).click();
    await page.getByRole("button", { name: "Cobrar via Pix" }).click();

    const dialog = page.getByRole("dialog", { name: "Cobrar Bob Deve" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("img", { name: /QR Pix de R\$\s*40,75/ })).toBeVisible();
    await dialog.getByRole("button", { name: "Mudar valor" }).click();
    await dialog.getByRole("button", { name: "Outro valor" }).click();

    // The ruler comes to rest on whole ticks, one every fifty centavos for a debt this size.
    const ruler = dialog.getByTestId("amount-ruler");
    await ruler.evaluate((node) => { node.scrollLeft -= 7 * 50; });
    const slider = dialog.getByRole("slider", { name: "Valor do pagamento" });
    await expect.poll(async () => Number(await slider.inputValue()) % 50).toBe(0);
    await expect.poll(async () => Number(await slider.inputValue())).toBeLessThan(4075);

    await dialog.getByRole("button", { name: /^Digitar outro valor/ }).click();
    const amountInput = dialog.getByRole("textbox", { name: "Valor do pagamento" });
    await expect(amountInput).toBeFocused();
    await amountInput.fill("20,37");
    await amountInput.press("Enter");

    await expect(dialog.getByRole("button", { name: /^Digitar outro valor, R\$\s*20,37/ })).toBeVisible();
    await expect(slider).toHaveValue("2037");
    await dialog.getByRole("button", { name: "Mostrar QR code" }).click();
    await expect(dialog.getByRole("img", { name: /QR Pix de R\$\s*20,37/ })).toBeVisible();
  });
});
