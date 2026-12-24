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
  const invite = page.getByRole("dialog", { name: "Sala de itens" });
  await invite.getByRole("button", { name: "Entrar na sala" }).click();
  await expect(invite).toBeHidden();
}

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
  await memberPage.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(memberPage.getByRole("button", { name: "Sair", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Encerrar sala", exact: true }).click();
  await expect(page.getByRole("region", { name: "Quadro final" }).getByRole("button", { name: /Nádia Couto/ })).toBeVisible();
  await page.getByRole("button", { name: /^Registrar conta/ }).click();

  await expect(page.getByText("Conta registrada").first()).toBeVisible({ timeout: 20_000 });
  await memberPage.getByRole("button", { name: "Ver conta" }).click();
  await memberPage.waitForURL(/\/app\/bill\//);
  expect(await seed.getBalances(member.id, group.id)).toEqual(expect.arrayContaining([
    expect.objectContaining({ participantId: host.id, netCents: 3_708 }),
    expect.objectContaining({ participantId: member.id, netCents: -3_708 }),
  ]));
});
