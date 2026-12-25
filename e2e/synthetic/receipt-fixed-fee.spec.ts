import { expect, test } from "../fixtures";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

const DELIVERY = {
  merchant: "Mercado da Lapa",
  items: [
    { description: "Arroz", quantity: 1, unitPriceCents: 3_147, totalCents: 3_147, splitMode: "shared" },
    { description: "Sabão", quantity: 1, unitPriceCents: 1_285, totalCents: 1_285, splitMode: "shared" },
  ],
  serviceFeeBasisPoints: 0,
  fixedFeesCents: 1_000,
  totalCents: 5_432,
};

test("saves a receipt with a delivery fee when whoever paid has no item", async ({ loginAs, page, seed }) => {
  const [iara, dante, quim] = await Promise.all([
    seed.createUser({ name: "Iara Prado" }),
    seed.createUser({ name: "Dante Moura" }),
    seed.createUser({ name: "Quim Rocha" }),
  ]);
  const group = await seed.createGroup(iara.id, [dante.id, quim.id], "Apê 71");
  await page.route("**/api/receipt/ocr", (route) => route.fulfill({ json: DELIVERY }));
  await loginAs(iara, { navigate: false });

  await page.goto(`/app/bill/new?scan=true&groupId=${group.id}`);
  await page.locator('input[type="file"]:not([capture])').setInputFiles({
    name: "recibo.png",
    mimeType: "image/png",
    buffer: TINY_PNG,
  });
  await page.getByRole("button", { name: "Processar" }).click();
  await page.getByRole("button", { name: "Dividir manualmente" }).click();
  await page.getByRole("group", { name: "Quem consumiu Arroz" }).getByRole("button", { name: "Dante" }).click();
  await page.getByRole("group", { name: "Quem consumiu Sabão" }).getByRole("button", { name: "Quim" }).click();
  await page.getByRole("button", { name: "Salvar conta" }).click();

  await expect(page).toHaveURL(/\/app\/bill\/(?!new)[0-9a-f-]{36}$/, { timeout: 15_000 });
  const balances = await seed.getBalances(iara.id, group.id);
  expect(Object.fromEntries(balances.map(({ participantId, netCents }) => [participantId, netCents]))).toEqual({
    [iara.id]: 5_432,
    [dante.id]: -3_647,
    [quim.id]: -1_785,
  });
});
