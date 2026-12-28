import { test, expect } from "../../fixtures";
import { look, proof } from "../../loop";

test("joining a guest's part with Rui's keeps Ana's part", async ({ page, seed, loginAs, newSession }) => {
  test.setTimeout(150_000);
  const ana = await seed.createUser({ name: "Ana Souza" });
  const rui = await seed.createUser({ name: "Rui Melo" });
  const group = await seed.createGroup(ana.id, [rui.id], "Churrasco de sábado");
  const bill = await seed.createExpense(group.id, ana.id, [ana.id], {
    title: "Parte da Ana: R$ 99,00",
    totalCents: 30000,
    participants: [
      { kind: "user", userId: ana.id },
      { kind: "guest", guestId: null, displayName: "Ruizinho" },
    ],
    shares: [20000, 10000],
    payers: [{ participantIndex: 0, amountCents: 30000 }],
  });
  const recorded = await seed.getExpense(ana.id, bill.id);
  const guestId = recorded.participants.find(({ guest }) => guest?.displayName === "Ruizinho")?.guest?.id;
  if (!guestId) throw new Error("the bill has no guest");
  const { token, linkKey } = await seed.createGuestClaimToken(ana.id, group.id, guestId);

  await loginAs(ana, { navigate: false });
  await page.goto(`/app/bill/${bill.id}`);
  await page.getByRole("button", { name: "Editar conta" }).click({ timeout: 20_000 });
  await page.getByRole("button", { name: /^Divide/ }).click({ timeout: 20_000 });
  await page.getByRole("button", { name: "Outra pessoa" }).click();
  await page.getByRole("button", { name: "Adicionar Rui Melo" }).click();
  await page
    .getByRole("radiogroup", { name: "Como dividir: Quem consumiu" })
    .getByText("%", { exact: true })
    .click();
  const percent = (name: string) => page.getByRole("textbox", { name: `Percentual que ${name} consumiu` });
  await percent("Ana Souza").fill("33");
  await percent("Ruizinho").fill("33");
  await percent("Ruizinho").blur();
  await expect(percent("Ana Souza")).toHaveValue("33");
  await expect(percent("Rui Melo")).toHaveValue("34");
  await look(page, "1-ana-sets-33-33-34");

  const { page: ruiPage } = await newSession(rui);
  await ruiPage.goto(`/claim#${token}~${linkKey}`);
  await look(ruiPage, "2-rui-opens-the-guest-link");
  await ruiPage.getByRole("button", { name: "Confirmar minha parte" }).click({ timeout: 20_000 });
  await ruiPage.waitForURL(new RegExp(`/app/bill/${bill.id}`), { timeout: 20_000 });

  const people = page.getByRole("list", { name: "Quem consumiu" });
  await expect(people.getByText("Ruizinho")).toHaveCount(0, { timeout: 20_000 });
  await look(page, "3-ana-after-the-claim");
  await page.getByRole("button", { name: "Salvar alterações" }).click();
  await expect(page).toHaveURL(new RegExp(`/app/bill/${bill.id}$`), { timeout: 20_000 });
  await expect.poll(async () => (await seed.getExpense(ana.id, bill.id)).current.versionNo).toBe(2);

  await ruiPage.goto(`/app/bill/${bill.id}`);
  await expect(ruiPage.getByLabel("Parte de Ana Souza nessa conta")).not.toContainText("200,00", { timeout: 20_000 });
  await ruiPage.waitForLoadState("networkidle");

  await proof(ruiPage, "Ana keeps R$ 99,00 and Rui has R$ 201,00", async () => {
    await expect(ruiPage.getByLabel("Parte de Ana Souza nessa conta")).toContainText("99,00");
    await expect(ruiPage.getByLabel("Parte de Rui Melo nessa conta")).toContainText("201,00");
  });
});
