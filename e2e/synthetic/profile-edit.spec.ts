import { test, expect } from "../fixtures";

test.describe("Editing the profile on a bad signal", () => {
  test("the old name typed back after a lost answer is the one other people see", async ({
    page,
    seed,
    loginAs,
    newSession,
  }) => {
    const firmino = await seed.createUser({ name: "Firmino Rocha" });
    const zuleide = await seed.createUser({ name: "Zuleide Matos" });
    await loginAs(firmino, { navigate: false });
    await page.goto("/app/profile");
    await page.getByRole("button", { name: "Editar perfil" }).click();
    const name = page.getByRole("textbox", { name: "Nome" });

    await page.route("**/rest/v1/rpc/update_profile", async (route) => {
      const response = await route.fetch();
      await response.body();
      await route.abort("connectionfailed");
    }, { times: 1 });
    await name.fill("Firmino Rocha Neto");
    await name.press("Enter");
    await expect(page.getByRole("button", { name: "Tentar de novo" })).toBeVisible();

    await name.fill("Firmino Rocha");
    await page.getByRole("button", { name: "Pronto" }).click();
    await expect(page.getByRole("heading", { name: "Firmino Rocha", exact: true })).toBeVisible();

    const { page: friend } = await newSession(zuleide);
    await friend.goto(`/u/${firmino.handle}`);
    await expect(friend.getByRole("heading", { name: "Firmino Rocha", exact: true })).toBeVisible();
  });
});
