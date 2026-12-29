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

const VOUCHER = {
  merchant: "Cantina da Praça",
  items: [
    { description: "Strogonoff", quantity: 1, unitPriceCents: 4_500, totalCents: 4_500, splitMode: "per_unit" },
    { description: "Feijoada", quantity: 1, unitPriceCents: 4_500, totalCents: 4_500, splitMode: "per_unit" },
    { description: "Parmegiana", quantity: 1, unitPriceCents: 3_999, totalCents: 3_999, splitMode: "per_unit" },
    { description: "Filé com fritas", quantity: 1, unitPriceCents: 4_999, totalCents: 4_999, splitMode: "per_unit" },
  ],
  printedSubtotalCents: 17_998,
  adjustments: [
    { label: "Cupom ALMOÇO25", kind: "discount", amountCents: 2_500, percentBasisPoints: 0 },
    { label: "Taxa de serviço", kind: "service_fee", amountCents: 199, percentBasisPoints: 0 },
  ],
  totalCents: 15_697,
};

test("saves a receipt with a voucher and keeps every share when only the name changes", async ({ loginAs, page, seed }) => {
  test.setTimeout(90_000);
  const [alba, bento, cida, davi] = await Promise.all([
    seed.createUser({ name: "Alba Prado" }),
    seed.createUser({ name: "Bento Moura" }),
    seed.createUser({ name: "Cida Rocha" }),
    seed.createUser({ name: "Davi Lemos" }),
  ]);
  const [second, third, last] = [
    { id: bento.id, button: "Bento" },
    { id: cida.id, button: "Cida" },
    { id: davi.id, button: "Davi" },
  ].sort((a, b) => (a.id < b.id ? -1 : 1));
  const group = await seed.createGroup(alba.id, [bento.id, cida.id, davi.id], "Almoço do escritório");
  await loginAs(alba, { navigate: false });
  const sharesOf = async (billId: string) => {
    const { current, participants } = await seed.getExpense(alba.id, billId);
    const shares = participants.map(({ user, shareCents }) => [user?.id, shareCents]);
    return { totalCents: current.totalCents, discountCents: current.discountCents, shares: Object.fromEntries(shares) };
  };
  const expected = {
    totalCents: 15_697,
    discountCents: 2_500,
    shares: { [alba.id]: 3_925, [second.id]: 3_925, [third.id]: 3_493, [last.id]: 4_354 },
  };

  await scanReceipt(page, `/app/bill/new?scan=true&groupId=${group.id}`, VOUCHER);
  await expect(page.getByRole("textbox", { name: "Cupom ALMOÇO25 (valor descontado em R$)" })).toHaveValue("25,00");
  await expect(page.getByText(/para bater com a nota|em relação à nota/)).toHaveCount(0);
  await page.getByRole("button", { name: "Dividir manualmente" }).click();
  for (const [dish, person] of [["Strogonoff", "Você"], ["Feijoada", second.button], ["Parmegiana", third.button], ["Filé com fritas", last.button]]) {
    await page.getByRole("group", { name: `Quem consumiu ${dish}` }).getByRole("button", { name: person }).click();
  }
  await page.getByRole("button", { name: "Salvar conta" }).click();

  await expect(page).toHaveURL(/\/app\/bill\/(?!new)[0-9a-f-]{36}$/, { timeout: 15_000 });
  await expect(page.getByText("Desconto", { exact: true })).toBeVisible();
  const billId = page.url().split("/").pop() ?? "";
  expect(await sharesOf(billId)).toEqual(expected);

  await page.getByRole("button", { name: "Editar conta" }).click();
  await page.getByRole("button", { name: /^Mudar Cantina da Praça,/ }).click();
  await page.getByRole("textbox", { name: "Nome da conta" }).fill("Almoço de sexta");
  await page.getByRole("button", { name: "Salvar alterações" }).click();

  await expect.poll(() => seed.expenseVersionNos(billId), { timeout: 20_000 }).toEqual([1, 2]);
  expect(await sharesOf(billId)).toEqual(expected);
});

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
