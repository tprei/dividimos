import type { Page } from "@playwright/test";
import { test, expect } from "../fixtures";

const LOCKED_GROUP_TITLE = "Acesso pendente";
const EXPENSE_TITLE = "Conta antes da desconexão";

async function expectGroupHistory(page: Page): Promise<void> {
  const sections = page.getByRole("radiogroup", { name: "Seções do grupo" });
  await expect(sections).toBeVisible({ timeout: 30000 });
  await sections.getByText("Contas", { exact: true }).click();
  await expect(page.getByText(EXPENSE_TITLE, { exact: true })).toBeVisible({ timeout: 30000 });
  await expect(page.getByText(LOCKED_GROUP_TITLE)).toHaveCount(0);
}

test.describe("Device security", () => {
  test("disconnecting another device ends its session and keeps this device's group history", async ({
    seed,
    newSession,
    adminClient,
  }) => {
    test.setTimeout(150_000);
    const ana = await seed.createUser({ name: "Ana Segura" });
    const group = await seed.createGroup(ana.id, [], "Grupo seguro");
    await seed.createExpense(group.id, ana.id, [ana.id], { title: EXPENSE_TITLE, totalCents: 2_500 });
    const phone = await seed.createDeviceSession(ana);
    const tablet = await seed.createDeviceSession(ana);
    await seed.registerDevice(phone, "Celular da Ana");
    const tabletDeviceId = await seed.registerDevice(tablet, "Tablet da Ana");
    const { page: tabletPage } = await newSession(tablet);
    await tabletPage.goto(`/app/groups/${group.id}`);
    await expectGroupHistory(tabletPage);
    const { page } = await newSession(phone);

    await page.goto("/app/settings");
    const section = page.getByRole("region", { name: "Segurança" });
    await expect(section.getByRole("listitem").filter({ hasText: "Celular da Ana" })).toContainText("Este aparelho", {
      timeout: 30000,
    });
    await section.getByRole("button", { name: "Desconectar Tablet da Ana" }).click();
    await page.getByRole("button", { name: "Desconectar", exact: true }).click();
    await expect(section.getByText("Tablet da Ana")).toHaveCount(0, { timeout: 30000 });
    await expect(section.getByText("Sem backup")).toBeVisible();
    await expect(section.getByRole("alert")).toHaveCount(0);

    const { error: denied } = await seed.sessionClient(tablet).rpc("list_my_devices");
    expect(denied?.message).toBe("session_revoked");
    expect(await seed.deviceRowFor(tablet)).toEqual({ id: tabletDeviceId, revoked_at: expect.any(String) });
    const generation = (ana.accountKeys?.generation ?? 0) + 1;
    const { data: keys } = await adminClient
      .from("account_keys")
      .select("generation, endorsement")
      .eq("user_id", ana.id)
      .is("superseded_at", null);
    expect(keys).toEqual([{ generation, endorsement: expect.any(String) }]);
    const { data: wraps } = await adminClient
      .from("keyring_wraps")
      .select("epoch")
      .eq("group_id", group.id)
      .eq("recipient_id", ana.id)
      .eq("recipient_generation", generation);
    expect(wraps).toEqual([{ epoch: 1 }]);

    await page.goto(`/app/groups/${group.id}`);
    await expectGroupHistory(page);
    await page.reload();
    await expectGroupHistory(page);
  });

  test("disconnecting another device keeps the Pix key it changed last, for the owner and for who pays them", async ({
    seed,
    newSession,
  }) => {
    test.setTimeout(150_000);
    const ana = await seed.createUser({ name: "Ana Recebe", pixKey: "antiga@exemplo.com", pixKeyType: "email" });
    const bruno = await seed.createUser({ name: "Bruno Paga" });
    const group = await seed.createGroup(ana.id, [bruno.id], "Grupo do Pix");
    await seed.createExpense(group.id, ana.id, [ana.id, bruno.id], { title: "Jantar", totalCents: 9_042 });
    const newPhone = await seed.createDeviceSession(ana);
    const oldPhone = await seed.createDeviceSession(ana);
    await seed.registerDevice(newPhone, "Celular novo");
    await seed.registerDevice(oldPhone, "Celular antigo");

    const { page } = await newSession(newPhone);
    await page.goto("/app/settings");
    const section = page.getByRole("region", { name: "Segurança" });
    await expect(section.getByRole("button", { name: "Desconectar Celular antigo" })).toBeVisible({ timeout: 30000 });

    const { page: oldPage } = await newSession(oldPhone);
    await oldPage.goto("/app/profile");
    await oldPage.getByRole("button", { name: "Alterar chave" }).click({ timeout: 30000 });
    const dialog = oldPage.getByRole("dialog", { name: "Chave Pix" });
    await dialog.getByRole("textbox", { name: "Chave" }).fill("atual@exemplo.com");
    await dialog.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(dialog).toBeHidden({ timeout: 15000 });

    await section.getByRole("button", { name: "Desconectar Celular antigo" }).click();
    await page.getByRole("button", { name: "Desconectar", exact: true }).click();
    await expect(section.getByText("Celular antigo")).toHaveCount(0, { timeout: 30000 });

    await page.goto("/app/profile");
    await expect(page.getByText("a***l@exemplo.com")).toBeVisible({ timeout: 15000 });

    const { page: brunoPage } = await newSession(bruno);
    await brunoPage.goto(`/app/groups/${group.id}`);
    await brunoPage.getByRole("region", { name: "Seu saldo" }).getByRole("button", { name: /^Pagar/ }).click({ timeout: 30000 });
    const pay = brunoPage.getByRole("dialog", { name: "Pagar Ana Recebe" });
    await expect(pay.getByRole("button", { name: /^Copiar Pix de R\$\s45,21$/ })).toBeEnabled({ timeout: 15000 });
  });
});
