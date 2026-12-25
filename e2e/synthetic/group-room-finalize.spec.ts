import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

const RECEIPT = {
  merchant: "Bar do Tonho",
  items: [{ description: "Torresmo", quantity: 1, unitPriceCents: 3_371, totalCents: 3_371 }],
  serviceFeeBasisPoints: 1_000,
  fixedFeesCents: 0,
  totalCents: 3_708,
};

async function openGroupRoom(page: Page, groupId: string): Promise<void> {
  await page.route("**/api/receipt/ocr", (route) => route.fulfill({ json: RECEIPT }));
  await page.route("**/api/receipt/split-modes", (route) => route.fulfill({ json: { modes: ["shared"] } }));
  await page.goto(`/app/bill/new?scan=true&groupId=${groupId}`);
  await page.locator('input[type="file"]:not([capture])').setInputFiles({
    name: "recibo.png",
    mimeType: "image/png",
    buffer: TINY_PNG,
  });
  await page.getByRole("button", { name: "Processar" }).click();
  await page.getByRole("button", { name: "Criar sala de divisão" }).click();
  const invite = page.getByRole("dialog", { name: "Chamar pra sala" });
  await invite.getByRole("button", { name: "Fechar diálogo" }).click();
  await expect(invite).toBeHidden();
}

test("the phone that disconnects the one that opened a room still records it and deletes an earlier room bill", async ({ newSession, seed }) => {
  test.setTimeout(180_000);
  const [host, member] = await Promise.all([
    seed.createUser({ name: "Ximena Barroso" }),
    seed.createUser({ name: "Otávio Lins" }),
  ]);
  const group = await seed.createGroup(host.id, [member.id], "Rancho em Brotas");
  const oldSession = await seed.createDeviceSession(host);
  const newPhoneSession = await seed.createDeviceSession(host);
  await seed.registerDevice(oldSession, "Celular antigo");
  await seed.registerDevice(newPhoneSession, "Celular novo");
  const { page: oldPage } = await newSession(oldSession);
  const { page: memberPage } = await newSession(member);

  const chooseTorresmo = async () => {
    await memberPage.goto(`/app/groups/${group.id}`);
    await memberPage.getByRole("button", { name: "Marcar meus itens" }).click();
    await memberPage.getByRole("button", { name: "Marcar Torresmo", exact: true }).click();
    await expect(memberPage.getByRole("button", { name: "Tirar Torresmo", exact: true })).toBeVisible();
  };
  const record = async (hostPage: Page) => {
    await hostPage.getByRole("button", { name: "Fechar conta", exact: true }).click({ timeout: 20_000 });
    await hostPage.getByRole("button", { name: /^Registrar conta/ }).click({ timeout: 15_000 });
    await expect(hostPage.getByText("Conta registrada").first()).toBeVisible({ timeout: 20_000 });
  };

  await openGroupRoom(oldPage, group.id);
  await chooseTorresmo();
  await record(oldPage);
  const [earlierBill] = await seed.expenseIds(group.id);
  await openGroupRoom(oldPage, group.id);
  await chooseTorresmo();
  const roomPath = new URL(oldPage.url()).pathname;

  const { page: newPhone } = await newSession(newPhoneSession);
  await newPhone.goto("/app/settings");
  const section = newPhone.getByRole("region", { name: "Segurança" });
  await section.getByRole("button", { name: "Desconectar Celular antigo" }).click({ timeout: 30_000 });
  await newPhone.getByRole("button", { name: "Desconectar", exact: true }).click();
  await expect(section.getByText("Celular antigo")).toHaveCount(0, { timeout: 30_000 });

  await newPhone.goto(roomPath);
  await record(newPhone);
  await newPhone.goto(`/app/bill/${earlierBill}`);
  await newPhone.getByRole("button", { name: "Mais opções" }).click({ timeout: 20_000 });
  await newPhone.getByRole("button", { name: "Excluir conta" }).click();
  await newPhone.getByRole("button", { name: "Excluir", exact: true }).click();

  await expect.poll(() => seed.expenseVersionNos(earlierBill), { timeout: 20_000 }).toEqual([1, 2]);
  expect(await seed.getBalances(member.id, group.id)).toEqual(expect.arrayContaining([
    expect.objectContaining({ participantId: host.id, netCents: 3_708 }),
    expect.objectContaining({ participantId: member.id, netCents: -3_708 }),
  ]));
});

test("records a room opened in an existing group", async ({ loginAs, newSession, page, seed }) => {
  test.setTimeout(90_000);
  const [host, member] = await Promise.all([
    seed.createUser({ name: "Ivo Sampaio" }),
    seed.createUser({ name: "Nádia Couto" }),
  ]);
  const group = await seed.createGroup(host.id, [member.id], "Vizinhos do 302");
  await loginAs(host, { navigate: false });
  await openGroupRoom(page, group.id);

  const { page: memberPage } = await newSession(member);
  await memberPage.goto(`/app/groups/${group.id}`);
  await memberPage.getByRole("button", { name: "Marcar meus itens" }).click();
  await memberPage.getByRole("button", { name: "Marcar Torresmo", exact: true }).click();

  await expect(page.getByRole("button", { name: "Fechar conta", exact: true })).toBeVisible({ timeout: 20_000 });
  await memberPage.reload();
  await expect(memberPage.getByRole("button", { name: "Tirar Torresmo", exact: true })).toBeVisible({ timeout: 15_000 });

  await page.getByRole("button", { name: "Fechar conta", exact: true }).click({ timeout: 20_000 });
  await expect(page.getByRole("heading", { name: "Revisão" })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: /^Registrar conta/ }).click();

  await expect(page.getByText("Conta registrada").first()).toBeVisible({ timeout: 20_000 });
  await memberPage.getByRole("button", { name: "Ver conta" }).click();
  await memberPage.waitForURL(/\/app\/bill\//);
  expect(await seed.getBalances(member.id, group.id)).toEqual(expect.arrayContaining([
    expect.objectContaining({ participantId: host.id, netCents: 3_708 }),
    expect.objectContaining({ participantId: member.id, netCents: -3_708 }),
  ]));
});
