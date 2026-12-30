import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";

async function nameAndTotal(page: Page, title: string, amount: string): Promise<void> {
  await page.getByRole("textbox", { name: "Nome da conta" }).fill(title);
  await page.getByRole("textbox", { name: "Valor total" }).fill(amount);
  await page.getByRole("button", { name: "OK", exact: true }).click();
}

async function changeBill(page: Page, bill: { id: string; title: string }, title: string, amount: string): Promise<void> {
  await page.goto(`/app/bill/${bill.id}`);
  await page.getByRole("button", { name: "Editar conta" }).click({ timeout: 20_000 });
  await page.getByRole("button", { name: new RegExp(`^Mudar ${bill.title},`) }).click();
  await nameAndTotal(page, title, amount);
  await page.getByRole("button", { name: "Salvar alterações" }).click();
}

test("a guest goes through a trip as one person, and is on every bill with an account at the end", async ({ newSession, seed }) => {
  test.setTimeout(180_000);
  const ana = await seed.createUser({ name: "Ana Itamambuca" });
  const bia = await seed.createUser({ name: "Bia Itamambuca" });
  const joao = await seed.createUser({ name: "João Itamambuca" });
  const group = await seed.createGroup(ana.id, [bia.id], "Praia no feriado");
  const { id: marketId } = await seed.createExpense(group.id, ana.id, [ana.id], {
    title: "Mercado",
    totalCents: 9000,
    participants: [
      { kind: "user", userId: ana.id },
      { kind: "user", userId: bia.id },
      { kind: "guest", guestId: null, displayName: "Joca" },
    ],
  });
  const peopleOn = async (expenseId: string) => (await seed.getExpense(ana.id, expenseId)).current.payload.participants;
  const guest = (await peopleOn(marketId))[2];
  if (guest.kind !== "guest" || guest.guestId === null) throw new Error("the first bill has no guest");
  const firstDayLink = await seed.createGuestClaimToken(ana.id, group.id, guest.guestId);

  const { page } = await newSession(ana);
  await page.goto(`/app/bill/new?groupId=${group.id}`);
  await nameAndTotal(page, "Gasolina", "60,00");
  await expect(page.getByRole("button", { name: /^Com.*Praia no feriado/ })).toContainText("3 pessoas");
  await page.getByRole("button", { name: "Salvar conta" }).click();
  await expect(page).toHaveURL(/\/app\/bill\/(?!new)[0-9a-f-]{36}$/, { timeout: 20_000 });
  const gasId = page.url().split("/").pop() ?? "";
  expect(await peopleOn(gasId)).toContainEqual(guest);

  await page.goto(`/app/groups/${group.id}`);
  await page.getByRole("button", { name: /^Recebi do convidado: Joca, R\$\s*50,00$/ }).click({ timeout: 20_000 });
  await page.getByTestId("group-payment-confirm").click();
  await expect(page.getByTestId("group-payment-sheet")).toBeHidden({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: /Joca/ })).toHaveCount(0);

  await changeBill(page, { id: marketId, title: "Mercado" }, "Mercado", "30,00");
  const correction = page.getByRole("alertdialog", { name: "Joca já pagou mais que isso" });
  await expect(correction).toContainText(/Joca devia só R\$\s*30,00, e já te pagou R\$\s*50,00\. Devolva R\$\s*20,00/);
  await correction.getByRole("button", { name: "Corrigir e salvar" }).click();
  await expect(page).toHaveURL(new RegExp(`/app/bill/${marketId}$`), { timeout: 20_000 });
  const biaOwes = { participantId: bia.id, netCents: -3000 };
  expect(await seed.getBalances(ana.id, group.id)).toEqual([
    expect.objectContaining({ participantId: ana.id, netCents: 3000 }), expect.objectContaining(biaOwes),
  ]);

  const { page: phone } = await newSession(joao);
  await phone.goto(`/claim#${firstDayLink.token}~${firstDayLink.linkKey}`);
  await expect(phone.getByText("Te colocaram em 2 contas como Joca.")).toBeVisible({ timeout: 20_000 });
  await expect(phone.getByText("Mercado")).toHaveCount(0);
  await phone.getByRole("button", { name: "Confirmar minha parte" }).click();
  await phone.waitForURL(new RegExp(`/app/groups/${group.id}`), { timeout: 20_000 });

  await changeBill(phone, { id: gasId, title: "Gasolina" }, "Gasolina e pedágio", "90,00");
  await expect(phone).toHaveURL(new RegExp(`/app/bill/${gasId}$`), { timeout: 20_000 });
  const everybody = [ana, bia, joao].map(({ id }) => ({ kind: "user", userId: id }));
  expect(await peopleOn(gasId)).toEqual(everybody);
  expect(await seed.getBalances(ana.id, group.id)).toEqual(expect.arrayContaining([
    expect.objectContaining({ participantId: joao.id, netCents: -1000 }),
    expect.objectContaining({ participantId: bia.id, netCents: -4000 }),
  ]));
});
