import { expect, test } from "../fixtures";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

const SNACK_BAR = {
  merchant: "Lanchonete da Praia",
  items: [
    { description: "Combo família", quantity: 1, unitPriceCents: 9_000, totalCents: 9_000, splitMode: "shared" },
    { description: "Brinde", quantity: 1, unitPriceCents: 1, totalCents: 1, splitMode: "shared" },
  ],
  serviceFeeBasisPoints: 1_000,
  fixedFeesCents: 0,
  totalCents: 9_901,
};

test("saves a receipt whose one-cent freebie is divided between everyone", async ({ loginAs, page, seed }) => {
  const [noemi, davi, rute] = await Promise.all([
    seed.createUser({ name: "Noemi Prado" }),
    seed.createUser({ name: "Davi Lemos" }),
    seed.createUser({ name: "Rute Sales" }),
  ]);
  const group = await seed.createGroup(noemi.id, [davi.id, rute.id], "Praia");
  await page.route("**/api/receipt/ocr", (route) => route.fulfill({ json: SNACK_BAR }));
  await loginAs(noemi, { navigate: false });

  await page.goto(`/app/bill/new?scan=true&groupId=${group.id}`);
  await page.locator('input[type="file"]:not([capture])').setInputFiles({
    name: "recibo.png",
    mimeType: "image/png",
    buffer: TINY_PNG,
  });
  await page.getByRole("button", { name: "Processar" }).click();
  await page.getByRole("button", { name: "Dividir manualmente" }).click();
  await page.getByRole("button", { name: "Tudo igual pra todos" }).click();
  await page.getByRole("button", { name: "Salvar conta" }).click();

  await expect(page).toHaveURL(/\/app\/bill\/(?!new)[0-9a-f-]{36}$/, { timeout: 15_000 });
  const balances = await seed.getBalances(noemi.id, group.id);
  expect(Object.fromEntries(balances.map(({ participantId, netCents }) => [participantId, netCents]))).toEqual({
    [noemi.id]: 6_600,
    [davi.id]: -3_300,
    [rute.id]: -3_300,
  });
});
