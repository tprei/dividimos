import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";

async function holdRequests(page: Page, held: (url: URL) => boolean): Promise<() => Promise<void>> {
  const { promise, resolve } = Promise.withResolvers<void>();
  await page.route(held, async (route) => {
    await promise;
    await route.continue();
  });
  return async () => {
    resolve();
    await page.unrouteAll({ behavior: "wait" });
  };
}

const backend = (url: URL) => url.pathname.startsWith("/rest/v1/rpc/");

test.describe("Loading states", () => {
  test("a link opened without saved data shows that screen's skeleton until the first answer", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Espera" });
    const bob = await seed.createUser({ name: "Bob Espera" });
    const group = await seed.createGroup(alice.id, [bob.id], "Viagem lenta");
    await loginAs(alice, { navigate: false });
    const release = await holdRequests(page, backend);

    await page.goto(`/app/groups/${group.id}`);
    await expect(page.getByRole("status", { name: "Carregando grupo" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Navegação principal" })).toBeVisible();
    await page.goto(`/app/conversations/${bob.id}`);
    await expect(page.getByRole("status", { name: "Carregando mensagens" })).toBeVisible();
    await expect(page.getByText("Nenhuma mensagem")).toHaveCount(0);

    await release();
    await expect(page.getByRole("status", { name: "Carregando mensagens" })).toHaveCount(0);
  });

  test("a chat that cannot load offers a retry and keeps the message box at the bottom", async ({ page, seed, loginAs }) => {
    const alice = await seed.createUser({ name: "Alice Queda" });
    const bob = await seed.createUser({ name: "Bob Queda" });
    await seed.createDmGroup(alice, bob);
    await loginAs(alice, { navigate: false });
    await page.goto(`/app/conversations/${bob.id}`);
    const message = page.getByRole("textbox", { name: "Mensagem", exact: true });
    await expect(message).toBeVisible();

    await page.route("**/rpc/get_ledger_conversation", (route) => route.abort());
    await page.reload();

    await expect(page.getByText("Não foi possível carregar")).toBeVisible();
    const bottom = await message.evaluate((element) => innerHeight - element.getBoundingClientRect().bottom);
    expect(bottom).toBeLessThan(160);
  });

  test("a slow tap on a group shows the group's skeleton, and going back returns to the list", async ({ page, seed, loginAs }) => {
    const alice = await seed.createUser({ name: "Alice Toque" });
    const group = await seed.createGroup(alice.id, [], "Churrasco lento");
    await loginAs(alice, { navigate: false });
    const release = await holdRequests(
      page,
      (url) => url.pathname.startsWith(`/app/groups/${group.id}`) && url.searchParams.has("_rsc"),
    );
    await page.goto("/app/groups");
    const row = page.getByRole("link", { name: /Churrasco lento/ });
    await expect(row).toBeVisible();

    await row.click();
    await expect(page.getByRole("status", { name: "Carregando grupo" })).toBeVisible();
    await expect(row).toBeHidden();

    await page.getByRole("button", { name: "Voltar" }).click();
    await expect(row).toBeVisible();
    await expect(page).toHaveURL("/app/groups");
    await row.click();
    await expect(page.getByRole("status", { name: "Carregando grupo" })).toBeVisible();

    await release();
    await expect(page.getByRole("heading", { name: "Churrasco lento", level: 1 })).toBeVisible();
  });
});
