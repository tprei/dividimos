import { test, expect } from "../fixtures";

test.describe("Pix key dialog", () => {
  test("changing the key type keeps the dialog in place and saves the new key", async ({
    page,
    seed,
    loginAs,
    adminClient,
  }) => {
    const alice = await seed.createUser({
      name: "Alice Pix",
      pixKeyType: "email",
      pixKey: "alice-pix@test.dividimos.local",
    });

    await loginAs(alice, { navigate: false });
    await page.setViewportSize({ width: 390, height: 600 });
    await page.goto("/app/profile");
    await page.waitForLoadState("networkidle");

    await page.getByRole("button", { name: "Alterar chave" }).click();
    const dialog = page.getByRole("dialog", { name: "Chave Pix" });
    await expect(dialog).toBeVisible();
    await expect(page.getByRole("radio", { name: "E-mail" })).toBeChecked();

    const rect = () =>
      dialog.evaluate((node) => {
        const r = node.getBoundingClientRect();
        return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];
      });
    await dialog.evaluate(
      (node) =>
        new Promise<void>((resolve) => {
          let last = "";
          const tick = () => {
            const r = node.getBoundingClientRect();
            const key = `${Math.round(r.left)}:${Math.round(r.top)}:${Math.round(r.width)}:${Math.round(r.height)}`;
            if (key === last) resolve();
            else {
              last = key;
              requestAnimationFrame(tick);
            }
          };
          requestAnimationFrame(tick);
        }),
    );
    const before = await rect();

    await page.getByRole("radio", { name: "Telefone" }).click();
    await expect(page.getByRole("radio", { name: "Telefone" })).toBeChecked();
    expect(await rect()).toEqual(before);
    await expect(page.getByRole("combobox")).toHaveCount(0);
    await expect(page.getByRole("listbox")).toHaveCount(0);

    const readVault = async () =>
      adminClient.from("users").select("pix_ct").eq("id", alice.id).single();
    const { data: seeded } = await readVault();
    const sentBodies: string[] = [];
    page.on("request", (request) => {
      sentBodies.push(request.postData() ?? "");
    });

    await page.getByLabel("Chave", { exact: true }).fill("11999998888");
    await page.getByRole("button", { name: "Salvar" }).click();
    await expect(dialog).not.toBeVisible();
    await expect(
      page.getByText("Telefone", { exact: true }).filter({ visible: true }),
    ).toBeVisible();
    await expect.poll(async () => (await readVault()).data?.pix_ct).not.toBe(seeded?.pix_ct);
    const { data: saved } = await readVault();
    expect(saved?.pix_ct).toBeTruthy();
    expect(saved?.pix_ct).not.toBe(seeded?.pix_ct);
    expect(sentBodies.join("\n")).not.toContain("11999998888");
  });

  test("another user's profile page never shows the key or its hint", async ({
    page,
    seed,
    loginAs,
  }) => {
    const owner = await seed.createUser({
      name: "Carol Pix",
      pixKeyType: "email",
      pixKey: "carol-pix@test.dividimos.local",
    });
    const visitor = await seed.createUser({ name: "Dave Peek" });
    await loginAs(visitor, { navigate: false });

    await page.goto(`/u/${owner.handle}`);
    await expect(page.getByRole("heading", { name: "Carol Pix" })).toBeVisible();

    await expect(page.getByText(`@${owner.handle}`)).toBeVisible();
    // The public profile renders identity, never the key or its masked hint.
    await expect(page.getByText(/\*\*\*@/)).toHaveCount(0);
    await expect(page.getByText(/@hint/)).toHaveCount(0);
  });
});
