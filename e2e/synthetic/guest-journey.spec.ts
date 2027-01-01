import { speakBill } from "../fake-speech";
import { test, expect } from "../fixtures";

test.use({ actionTimeout: 15_000 });

test("a guest goes from a new bill to their own account", async ({ newSession, seed }) => {
  test.setTimeout(240_000);
  const marina = await seed.createUser({ name: "Marina Costa" });
  const bia = await seed.createUser({ name: "Bia Rocha" });
  const joao = await seed.createUser({ name: "João Prado" });
  const group = await seed.createGroup(marina.id, [bia.id], "Casa em Floripa");
  const { page, context } = await newSession(marina);
  await page.addInitScript(() => {
    navigator.clipboard.writeText = async (text) => {
      window.__copiedText = text;
    };
  });
  const guestDebt = async () =>
    (await seed.getBalances(marina.id, group.id)).filter(({ kind }) => kind === "guest").map(({ netCents }) => netCents);

  await test.step("adds a guest to a new bill", async () => {
    await page.goto(`/app/bill/new?groupId=${group.id}&title=Churrasco&amount=9000`);
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: /^Com Casa em Floripa/ }).click();
    await page.getByRole("button", { name: "Novo convidado" }).click();
    await page.getByRole("textbox", { name: "Novo convidado" }).fill("João");
    await page.getByRole("button", { name: "Adicionar", exact: true }).click();
    await page.getByRole("button", { name: "Continuar com 2 pessoas" }).click();
    await page.getByRole("button", { name: "Salvar conta" }).click();
    await expect(page.getByRole("heading", { name: "Conta salva" })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("button", { name: "Mandar link pra João" })).toBeVisible();
    expect(await guestDebt()).toEqual([-3000]);
  });

  await test.step("splits with the same guest from the chat", async () => {
    await page.goto(`/app/groups/${group.id}/chat`);
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Adicionar", exact: true }).click();
    await page.getByRole("button", { name: "Dividir conta", exact: true }).click();
    const sheet = page.getByTestId("quick-split-sheet");
    await sheet.getByRole("textbox", { name: "Nome da conta" }).fill("Gelo");
    await sheet.getByRole("textbox", { name: "Valor total" }).fill("15,00");
    await expect(sheet.getByRole("list", { name: "Quem consumiu" }).getByRole("button", { name: /João/ }))
      .toHaveAttribute("aria-pressed", "true");
    await sheet.getByTestId("quick-split-confirm").click();
    await expect(page.getByTestId("event-expense-card").filter({ hasText: "Gelo" })).toBeVisible({ timeout: 15_000 });
    expect(await guestDebt()).toEqual([-3500]);
  });

  await test.step("speaks a bill and recognises the guest", async () => {
    await speakBill(context, "Uber com o João 24 reais", {
      title: "Uber", amountCents: 2400,
      participants: [{ spokenName: "João", matchedHandle: null, confidence: "low" }],
    });
    await page.goto(`/app/bill/new?groupId=${group.id}`);
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Falar", exact: true }).click();
    await page.getByRole("button", { name: "Gravar conta" }).click();
    const review = page.getByRole("region", { name: "Confira sua conta" });
    await expect(review).toContainText("Convidado existente", { timeout: 10_000 });
    await page.getByRole("button", { name: "Confirmar" }).click();
    await expect(page.getByRole("button", { name: /^Divide/ })).toContainText("João");
    await page.getByRole("button", { name: "Salvar conta" }).click();
    await expect(page).toHaveURL(/\/app\/bill\/(?!new)[0-9a-f-]{36}$/, { timeout: 20_000 });
    expect(await guestDebt()).toEqual([-4700]);
  });

  await test.step("records that the guest paid everything", async () => {
    await page.goto(`/app/groups/${group.id}`);
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: /^Recebi do convidado/ }).click();
    const sheet = page.getByTestId("group-payment-sheet");
    await sheet.getByTestId("group-payment-confirm").click();
    await expect(sheet).toBeHidden({ timeout: 15_000 });
    expect(await guestDebt()).toEqual([]);
  });

  const bills = await Promise.all((await seed.expenseIds(group.id)).map((id) => seed.getExpense(marina.id, id)));
  const [churrasco, gelo, uber] = ["Churrasco", "Gelo", "Uber"].map(
    (title) => bills.find(({ current }) => current.title === title)?.expense.id,
  );
  await test.step("deletes a bill the guest already paid, and corrects the payment", async () => {
    await page.goto(`/app/bill/${churrasco}`);
    await page.getByRole("button", { name: "Mais opções" }).click({ timeout: 20_000 });
    await page.getByRole("button", { name: "Excluir conta" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText(
      /João já pagou\s*R\$\s47,00.*Você devolve\s*R\$\s30,00.*Pagamento fica em\s*R\$\s17,00/,
    );
    await dialog.getByRole("button", { name: "Excluir conta" }).click();
    await expect(dialog).toBeHidden({ timeout: 20_000 });
    expect(await guestDebt()).toEqual([]);
  });

  await test.step("makes a bill cheaper than what the guest paid, and corrects the payment", async () => {
    await page.goto(`/app/bill/${uber}`);
    await page.getByRole("button", { name: "Editar conta" }).click({ timeout: 20_000 });
    await page.getByRole("button", { name: /^Mudar Uber/ }).click();
    await page.getByRole("textbox", { name: "Valor total" }).fill("12,00");
    await page.getByRole("button", { name: "OK", exact: true }).click();
    await page.getByRole("button", { name: "Salvar alterações" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText(
      /João já pagou\s*R\$\s17,00.*Você devolve\s*R\$\s6,00.*Pagamento fica em\s*R\$\s11,00/,
    );
    await dialog.getByRole("button", { name: "Salvar" }).click();
    await expect(page).toHaveURL(new RegExp(`/app/bill/${uber}$`), { timeout: 20_000 });
    expect(await guestDebt()).toEqual([]);
  });

  const link = await test.step("copies the guest's link", async () => {
    await page.goto(`/app/bill/${gelo}`);
    await page.getByRole("button", { name: "Convidar João" }).click({ timeout: 20_000 });
    await page.getByRole("button", { name: /Gerar link/ }).click();
    await page.getByRole("button", { name: "Copiar link" }).click();
    const copied = await page.evaluate(() => window.__copiedText);
    if (copied === undefined) throw new Error("the invite copied no link");
    const { pathname, hash } = new URL(copied);
    return `${pathname}${hash}`;
  });

  await test.step("claims every bill of the guest at once", async () => {
    const { page: claimPage } = await newSession(joao);
    await claimPage.goto(link);
    await claimPage.getByRole("button", { name: "Confirmar minha parte" }).waitFor({ timeout: 20_000 });
    await claimPage.getByRole("button", { name: "Confirmar minha parte" }).click();
    await claimPage.waitForURL(/\/app\//, { timeout: 20_000 });
    await claimPage.waitForLoadState("networkidle");
    await claimPage.goto(`/app/groups/${group.id}`);
    await claimPage.waitForLoadState("networkidle");
    const balances = await seed.getBalances(marina.id, group.id);
    expect(balances.filter(({ kind }) => kind === "guest")).toEqual([]);
    expect(balances.map(({ participantId }) => participantId)).not.toContain(joao.id);
    await page.goto(`/app/groups/${group.id}`);
    await page.waitForLoadState("networkidle");
  });
});
