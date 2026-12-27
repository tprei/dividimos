import { test, expect } from "../fixtures";
import { expectRpcIdle } from "../network-idle";

test.describe("New group", () => {
  test("a group whose answer was lost is made once and opens on the next tap", async ({
    page,
    seed,
    loginAs,
    adminClient,
  }) => {
    const zuleide = await seed.createUser({ name: "Zuleide Sinal" });
    const neighbours = await seed.createGroup(zuleide.id, [], "Vizinhos do 302");
    await loginAs(zuleide, { navigate: false });
    await page.goto("/app/groups");
    await expect(page.getByRole("link", { name: /Vizinhos do 302/ })).toBeVisible({ timeout: 15000 });
    await expectRpcIdle(page, { quietMs: 2000 });
    await page.route("**/rest/v1/rpc/create_group", async (route) => {
      const response = await route.fetch();
      await response.body();
      await route.abort("connectionfailed");
    }, { times: 1 });

    await page.getByRole("button", { name: "Novo grupo", exact: true }).click();
    await page.getByRole("textbox", { name: "Nome do grupo" }).fill("Quadra do Benê");
    const create = page.getByRole("button", { name: "Criar grupo", exact: true });
    await create.click();
    await expect(page.getByText("Não deu para falar com o servidor. Tente de novo.")).toBeVisible({ timeout: 15000 });
    await create.click();

    await expect(page).toHaveURL(/\/app\/groups\/[0-9a-f-]{36}/, { timeout: 15000 });
    await expect(page.getByRole("heading", { name: "Quadra do Benê", level: 1 })).toBeVisible({ timeout: 15000 });
    const { data: groups } = await adminClient.from("groups").select("id").eq("creator_id", zuleide.id);
    const openedId = new URL(page.url()).pathname.split("/").at(-1);
    expect(groups?.map(({ id }) => id).sort()).toEqual([neighbours.id, openedId].sort());
  });
});
