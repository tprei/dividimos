import { expect, test } from "../fixtures";
import { scanReceipt } from "../receipt-upload";

const DELIVERY = {
  merchant: "Mercado da Lapa",
  items: [
    { description: "Arroz", quantity: 1, unitPriceCents: 3_147, totalCents: 3_147, splitMode: "shared" },
    { description: "Sabão", quantity: 1, unitPriceCents: 1_285, totalCents: 1_285, splitMode: "shared" },
  ],
  printedSubtotalCents: 4_432,
  adjustments: [{ label: "Taxa de entrega", kind: "delivery_fee", amountCents: 1_000, percentBasisPoints: 0 }],
  totalCents: 5_432,
};

const SNACK_BAR = {
  merchant: "Lanchonete da Praia",
  items: [
    { description: "Combo família", quantity: 1, unitPriceCents: 9_000, totalCents: 9_000, splitMode: "shared" },
    { description: "Brinde", quantity: 1, unitPriceCents: 1, totalCents: 1, splitMode: "shared" },
  ],
  printedSubtotalCents: 9_001,
  adjustments: [{ label: "Serviço 10%", kind: "service_fee", amountCents: 900, percentBasisPoints: 1_000 }],
  totalCents: 9_901,
};

test("saves a receipt with a delivery fee when whoever paid has no item", async ({ loginAs, page, seed }) => {
  const [iara, dante, quim] = await Promise.all([
    seed.createUser({ name: "Iara Prado" }),
    seed.createUser({ name: "Dante Moura" }),
    seed.createUser({ name: "Quim Rocha" }),
  ]);
  const group = await seed.createGroup(iara.id, [dante.id, quim.id], "Apê 71");
  await loginAs(iara, { navigate: false });

  await scanReceipt(page, `/app/bill/new?scan=true&groupId=${group.id}`, DELIVERY);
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

test("saves a receipt whose one-cent freebie is divided between everyone", async ({ loginAs, page, seed }) => {
  const [noemi, davi, rute] = await Promise.all([
    seed.createUser({ name: "Noemi Prado" }),
    seed.createUser({ name: "Davi Lemos" }),
    seed.createUser({ name: "Rute Sales" }),
  ]);
  const group = await seed.createGroup(noemi.id, [davi.id, rute.id], "Praia");
  await loginAs(noemi, { navigate: false });

  await scanReceipt(page, `/app/bill/new?scan=true&groupId=${group.id}`, SNACK_BAR);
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
