import type { Page } from "@playwright/test";
import { test, expect } from "../fixtures";
import { answerGoogleSignIn } from "../google-sign-in";
import { INTRO_SEEN_COOKIE } from "../../src/account/domain/intro-visit";

async function answerWhat(page: Page, title: string, amount: string) {
  await page.goto("/app/bill/new");
  const name = page.getByRole("textbox", { name: "Nome da conta" });
  await name.fill(title);
  await name.press("Enter");
  const total = page.getByRole("textbox", { name: "Valor total" });
  await expect(total).toBeFocused();
  await total.fill(amount);
  await page.getByRole("button", { name: "OK", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Com quem?" })).toBeVisible();
}

async function addGuest(page: Page, name: string) {
  await page.getByRole("textbox", { name: "Adicionar pessoas" }).fill(name);
  await page.getByRole("button", { name: `Adicionar ${name} como convidado`, exact: true }).click();
}

async function leaveKeeping(page: Page) {
  await page.getByRole("button", { name: "Fechar" }).click();
  await page.getByRole("button", { name: "Sair e guardar" }).click();
  await expect(page).toHaveURL(/\/app$/);
}

const banner = (page: Page, title: string) => page.getByRole("status", { name: `Rascunho ${title}` });

test.describe("Bill draft", () => {
  test("a new bill starts empty after an edit was left open", async ({ page, seed, loginAs }) => {
    const alice = await seed.createUser({ name: "Alice Edita" });
    const bob = await seed.createUser({ name: "Bob Divide" });
    const group = await seed.createGroup(alice.id, [bob.id], "Quadra de quinta");
    const recorded = await seed.createExpense(group.id, alice.id, [alice.id], {
      title: "Aluguel da quadra",
      totalCents: 9000,
      expenseType: "single_amount",
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "user", userId: bob.id },
        { kind: "guest", guestId: null, displayName: "Zeca" },
      ],
      shares: [3000, 3000, 3000],
      payers: [{ participantIndex: 0, amountCents: 9000 }],
    });
    await loginAs(alice, { navigate: false });

    await page.goto(`/app/bill/${recorded.id}`);
    await page.getByRole("button", { name: "Editar conta" }).click();
    const editing = page.getByRole("button", { name: /^Mudar Aluguel da quadra,/ });
    await expect(editing).toBeVisible();
    await page.getByRole("button", { name: "Fechar" }).click();
    await page.getByRole("button", { name: "Sair e guardar" }).click();
    await expect(page).toHaveURL(new RegExp(`/app/bill/${recorded.id}$`));

    await page.goto(`/app/bill/new?groupId=${group.id}`);
    await expect(banner(page, "Aluguel da quadra")).toBeVisible({ timeout: 10000 });
    await page.getByRole("textbox", { name: "Nome da conta" }).fill("Água de coco");
    await page.getByRole("textbox", { name: "Valor total" }).fill("20,00");
    await page.getByRole("button", { name: "OK", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Descartar a edição de «Aluguel da quadra»?" })).toBeVisible();
    await page.getByRole("button", { name: "Descartar rascunho" }).click();

    await expect(page.getByRole("button", { name: /^Com.*Quadra de quinta/ })).toBeVisible();
    await expect(page.getByText("Zeca")).toHaveCount(0);
    await page.getByRole("button", { name: "Salvar conta" }).click();
    await expect(page).toHaveURL(/\/app\/bill\/(?!new)[0-9a-f-]{36}$/, { timeout: 15000 });

    const created = await seed.getExpense(alice.id, page.url().split("/").pop() ?? "");
    expect(created.current).toMatchObject({ title: "Água de coco", totalCents: 2000 });
    expect(created.participants.map(({ kind, shareCents }) => ({ kind, shareCents }))).toEqual([
      { kind: "user", shareCents: 1000 },
      { kind: "user", shareCents: 1000 },
    ]);
    const untouched = await seed.getExpense(alice.id, recorded.id);
    expect(untouched.current).toMatchObject({ versionNo: 1, title: "Aluguel da quadra", totalCents: 9000 });
  });

  test("changes left in an edit are still there when the bill is edited again", async ({ page, seed, loginAs }) => {
    const alice = await seed.createUser({ name: "Alice Rodízio" });
    const bob = await seed.createUser({ name: "Bob Rodízio" });
    const group = await seed.createGroup(alice.id, [bob.id], "Rodízio de sexta");
    const recorded = await seed.createExpense(group.id, alice.id, [alice.id, bob.id], {
      title: "Rodízio de massas",
      totalCents: 18646,
    });
    await loginAs(alice, { navigate: false });

    await page.goto(`/app/bill/${recorded.id}`);
    await page.getByRole("button", { name: "Editar conta" }).click();
    await page.getByRole("button", { name: /^Mudar Rodízio de massas,/ }).click();
    await page.getByRole("textbox", { name: "Valor total" }).fill("214,08");
    await page.getByRole("button", { name: "OK", exact: true }).click();
    await page.getByRole("button", { name: "Fechar" }).click();
    await page.getByRole("button", { name: "Sair e guardar" }).click();
    await expect(page).toHaveURL(new RegExp(`/app/bill/${recorded.id}$`));

    await page.getByRole("button", { name: "Editar conta" }).click();
    await expect(page.getByRole("heading", { name: "Descartar a edição de «Rodízio de massas»?" })).toBeVisible();
    await page.getByRole("button", { name: "Manter rascunho" }).click();
    await expect(page.getByRole("button", { name: /^Mudar Rodízio de massas, .*R\$\s214,08$/ })).toBeVisible();
    await page.getByRole("button", { name: "Salvar alterações" }).click();
    await expect(page).toHaveURL(new RegExp(`/app/bill/${recorded.id}$`), { timeout: 15000 });

    const edited = await seed.getExpense(alice.id, recorded.id);
    expect(edited.current).toMatchObject({ versionNo: 2, totalCents: 21408 });
    expect(edited.participants.map(({ shareCents }) => shareCents)).toEqual([10704, 10704]);
  });

  test("a draft open in two tabs is recorded once, in one new group", async ({ page, context, seed, loginAs }) => {
    const alice = await seed.createUser({ name: "Alice Duas Abas" });
    const bob = await seed.createUser({ name: "Bob Tenda" });
    const carla = await seed.createUser({ name: "Carla Tenda" });
    await seed.createGroup(alice.id, [bob.id, carla.id], "Vizinhos");
    await loginAs(alice, { navigate: false });

    await answerWhat(page, "Aluguel da tenda", "777,07");
    await page.getByRole("button", { name: "Criar um novo grupo" }).click();
    await page.getByRole("textbox", { name: "Nome do grupo", exact: true }).fill("Festa junina");
    await page.getByRole("button", { name: "Bob" }).click();
    await page.getByRole("button", { name: "Carla" }).click();
    await page.getByRole("button", { name: /^Continuar com/ }).click();
    await expect(page.getByRole("button", { name: "Salvar conta" })).toBeEnabled();

    const second = await context.newPage();
    await second.goto("/app/bill/new");
    await second.getByRole("button", { name: "Continuar", exact: true }).click();
    await expect(second.getByRole("button", { name: "Salvar conta" })).toBeEnabled();

    await page.getByRole("button", { name: "Salvar conta" }).click();
    await expect(page).toHaveURL(/\/app\/bill\/(?!new)[0-9a-f-]{36}$/, { timeout: 15000 });
    const billUrl = page.url();

    await second.getByRole("button", { name: "Salvar conta" }).click();
    await expect(second).toHaveURL(billUrl, { timeout: 15000 });
    await expect(second.getByText("Essa conta já estava salva. Confira os valores.")).toBeVisible();

    const { data: groups } = await seed.admin.from("groups").select("id").eq("creator_id", alice.id);
    expect(groups).toHaveLength(2);
    const bills = await Promise.all((groups ?? []).map(({ id }) => seed.expenseIds(id)));
    expect(bills.flat()).toEqual([billUrl.split("/").pop()]);
  });

  test("a draft moved to another group in the second tab opens the bill the first one saved", async ({
    page,
    context,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Grupos" });
    const bob = await seed.createUser({ name: "Bob Grupos" });
    const first = await seed.createGroup(alice.id, [bob.id], "Rancho do Peri");
    const other = await seed.createGroup(alice.id, [bob.id], "Sítio do Tatu");
    await loginAs(alice, { navigate: false });

    await answerWhat(page, "Pedágio", "62,47");
    await page.getByRole("button", { name: "Rancho do Peri" }).click();
    await expect(page.getByRole("button", { name: "Salvar conta" })).toBeEnabled();

    const second = await context.newPage();
    await second.goto("/app/bill/new");
    await second.getByRole("button", { name: "Continuar", exact: true }).click();
    await second.getByRole("button", { name: /^Com Rancho do Peri/ }).click();
    await second.getByRole("button", { name: "Sítio do Tatu" }).click();
    await expect(second.getByRole("button", { name: /^Com Sítio do Tatu/ })).toBeVisible();

    await page.getByRole("button", { name: "Salvar conta" }).click();
    await expect(page).toHaveURL(/\/app\/bill\/(?!new)[0-9a-f-]{36}$/, { timeout: 15000 });
    const billUrl = page.url();

    await second.getByRole("button", { name: "Salvar conta" }).click();
    await expect(second).toHaveURL(billUrl, { timeout: 15000 });
    await expect(second.getByText("Essa conta já estava salva. Confira os valores.")).toBeVisible();
    expect(await seed.expenseIds(first.id)).toEqual([billUrl.split("/").pop()]);
    expect(await seed.expenseIds(other.id)).toEqual([]);
  });

  test("a total that cannot be read waits to be corrected when the bill moves to another group", async ({
    page,
    seed,
    loginAs,
  }) => {
    const osvaldo = await seed.createUser({ name: "Osvaldo Rodízio" });
    const quiteria = await seed.createUser({ name: "Quitéria Rodízio" });
    const lindalva = await seed.createUser({ name: "Lindalva Rodízio" });
    await seed.createGroup(osvaldo.id, [quiteria.id], "Almoço da firma");
    const neighbours = await seed.createGroup(osvaldo.id, [lindalva.id], "Vizinhos do bloco");
    await loginAs(osvaldo, { navigate: false });

    await answerWhat(page, "Rodízio de sexta", "135,26");
    await page.getByRole("button", { name: "Almoço da firma" }).click();
    await page.getByRole("button", { name: /^Mudar Rodízio de sexta,/ }).click();
    const total = page.getByRole("textbox", { name: "Valor total" });
    await total.clear();
    await total.pressSequentially("1,352.68");
    await expect(page.getByRole("button", { name: "Salvar conta" })).toBeDisabled();
    await page.getByRole("button", { name: /^Com Almoço da firma/ }).click();
    await page.getByRole("button", { name: "Vizinhos do bloco" }).click();

    await expect(total).toHaveValue("1,352.68");
    await expect(page.getByText(/^Escreva assim: 10,50\./)).toBeVisible();
    await expect(page.getByRole("button", { name: "OK", exact: true })).toBeDisabled();
    await total.fill("1.352,68");
    await page.getByRole("button", { name: "OK", exact: true }).click();
    await expect(page.getByRole("button", { name: /^Com Vizinhos do bloco/ })).toBeVisible();
    await page.getByRole("button", { name: "Salvar conta" }).click();
    await expect(page).toHaveURL(/\/app\/bill\/(?!new)[0-9a-f-]{36}$/, { timeout: 15000 });

    const saved = await seed.getExpense(osvaldo.id, page.url().split("/").pop() ?? "");
    expect(saved.expense.groupId).toBe(neighbours.id);
    expect(saved.current).toMatchObject({ title: "Rodízio de sexta", totalCents: 135268 });
    expect(saved.participants.map(({ shareCents }) => shareCents)).toEqual([67634, 67634]);
  });

  test("an edit left open stays an edit after another tab saves a new bill", async ({ page, context, seed, loginAs }) => {
    const alice = await seed.createUser({ name: "Alice Campo" });
    const bob = await seed.createUser({ name: "Bob Campo" });
    const group = await seed.createGroup(alice.id, [bob.id], "Pelada de terça");
    const recorded = await seed.createExpense(group.id, alice.id, [alice.id, bob.id], {
      title: "Aluguel do campo",
      totalCents: 41865,
    });
    await loginAs(alice, { navigate: false });
    await page.goto(`/app/bill/${recorded.id}`);
    await page.getByRole("button", { name: "Editar conta" }).click();
    await expect(page.getByRole("button", { name: /^Mudar Aluguel do campo,/ })).toBeVisible();

    const second = await context.newPage();
    await second.goto(`/app/bill/new?groupId=${group.id}`);
    await second.getByRole("textbox", { name: "Nome da conta" }).fill("Água e isotônico");
    await second.getByRole("textbox", { name: "Valor total" }).fill("38,20");
    await second.getByRole("button", { name: "OK", exact: true }).click();
    await second.getByRole("button", { name: "Descartar rascunho" }).click();
    await second.getByRole("button", { name: "Salvar conta" }).click();
    await expect(second).toHaveURL(/\/app\/bill\/(?!new)[0-9a-f-]{36}$/, { timeout: 15000 });

    await page.getByRole("button", { name: /^Mudar Aluguel do campo,/ }).click();
    await page.getByRole("textbox", { name: "Nome da conta" }).fill("Aluguel do campo society");
    await page.getByRole("button", { name: "Fechar" }).click();
    await page.getByRole("button", { name: "Sair e guardar" }).click();
    await page.getByRole("navigation").getByRole("link", { name: "Nova conta" }).click();
    await expect(banner(page, "Aluguel do campo society")).toBeVisible({ timeout: 10000 });
    await page.getByRole("button", { name: "Continuar", exact: true }).click();
    await page.getByRole("button", { name: "Salvar alterações" }).click();
    await expect(page).toHaveURL(new RegExp(`/app/bill/${recorded.id}$`), { timeout: 15000 });

    expect(await seed.expenseIds(group.id)).toHaveLength(2);
    const edited = await seed.getExpense(alice.id, recorded.id);
    expect(edited.current).toMatchObject({ versionNo: 2, title: "Aluguel do campo society", totalCents: 41865 });
  });

  test("resumes a named draft with its values after leaving the wizard", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Draft" });
    await loginAs(alice);

    await answerWhat(page, "Aluguel da praia", "360,50");
    await addGuest(page, "Bia");
    await page.getByRole("button", { name: "Continuar com Bia" }).click();
    await expect(page.getByRole("button", { name: "Salvar conta" })).toBeEnabled();

    await leaveKeeping(page);
    await page.goto("/app/groups");
    await expect(page).toHaveURL(/\/app\/groups$/);

    await page.goto("/app/bill/new");
    await expect(banner(page, "Aluguel da praia")).toContainText(/R\$\s360,50/, { timeout: 10000 });
    await page.getByRole("button", { name: "Continuar", exact: true }).click();

    await expect(page.getByRole("button", { name: /^Mudar Aluguel da praia, .*R\$\s360,50$/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Com.*Bia/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Salvar conta" })).toBeEnabled();
  });

  test("a draft left right after turning into items still knows who paid", async ({ page, seed, loginAs }) => {
    const alice = await seed.createUser({ name: "Alice Praia" });
    const noemia = await seed.createUser({ name: "Noêmia Praia" });
    await seed.createGroup(alice.id, [noemia.id], "Praia de julho");
    await loginAs(alice, { navigate: false });

    await answerWhat(page, "Moqueca", "605,53");
    await page.getByRole("button", { name: "Praia de julho" }).click();
    await page.getByRole("button", { name: /^Pagou/ }).click();
    await page.getByRole("list", { name: "Quem pagou" }).getByRole("button", { name: "Noêmia" }).click();
    await expect(page.getByRole("button", { name: /^Pagou.*Noêmia/ })).toBeVisible();
    await page.getByRole("button", { name: /^Mudar Moqueca,/ }).click();
    await page.getByRole("button", { name: "Por item", exact: true }).click();
    await leaveKeeping(page);

    await page.goto("/app/bill/new");
    await expect(banner(page, "Moqueca")).toBeVisible({ timeout: 10000 });
    await page.getByRole("button", { name: "Continuar", exact: true }).click();
    await page.getByRole("textbox", { name: "Nome do item novo" }).fill("Moqueca para dois");
    await page.getByRole("textbox", { name: "Preço unitário" }).fill("312,23");
    await page.getByRole("button", { name: "Adicionar", exact: true }).click();
    await page.getByRole("button", { name: "Continuar", exact: true }).click();
    await page.getByRole("button", { name: "Tudo igual pra todos" }).click();
    await expect(page.getByRole("button", { name: /^Pagou.*Noêmia/ })).toBeVisible();
    await page.getByRole("button", { name: "Salvar conta" }).click();
    await expect(page).toHaveURL(/\/app\/bill\/(?!new)[0-9a-f-]{36}$/, { timeout: 15000 });

    const saved = await seed.getExpense(alice.id, page.url().split("/").pop() ?? "");
    expect(saved.current).toMatchObject({ title: "Moqueca", totalCents: 34345 });
    expect(saved.participants.map(({ user, paidCents }) => [user?.id, paidCents])).toEqual([
      [alice.id, 0],
      [noemia.id, 34345],
    ]);
  });

  test("a draft is still there after signing out and in again", async ({ page, context, seed, loginAs }) => {
    const alice = await seed.createUser({ name: "Alice Volta" });
    await loginAs(alice);
    await context.addCookies([{ name: INTRO_SEEN_COOKIE, value: "1", url: page.url() }]);

    await answerWhat(page, "Feijoada da firma", "202,03");
    await addGuest(page, "Zeca");
    await leaveKeeping(page);
    await page.getByRole("navigation").getByRole("link", { name: "Perfil" }).click();
    await page.getByRole("button", { name: "Sair", exact: true }).click();
    await page
      .getByRole("alertdialog", { name: "Sair da conta?" })
      .getByRole("button", { name: "Sair", exact: true })
      .click();
    await expect(page).toHaveURL(/\/auth(?:[?#]|$)/, { timeout: 15000 });

    await answerGoogleSignIn(page, await seed.createDeviceSession(alice));
    await page.getByRole("button", { name: "Continuar com o Google" }).click();
    await expect(page).toHaveURL(/\/app$/, { timeout: 15000 });
    await page.getByRole("navigation").getByRole("link", { name: "Nova conta" }).click();

    await expect(banner(page, "Feijoada da firma")).toContainText(/R\$\s202,03/, { timeout: 10000 });
    await page.getByRole("button", { name: "Continuar", exact: true }).click();
    await expect(page.getByRole("button", { name: /^Com.*Zeca/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Salvar conta" })).toBeEnabled();
  });

  test("discarding the draft resets the wizard", async ({ page, seed, loginAs }) => {
    const alice = await seed.createUser({ name: "Alice Discard" });
    await loginAs(alice);

    await page.goto("/app/bill/new");
    await page.getByRole("textbox", { name: "Nome da conta" }).fill("Cinema sábado");
    await leaveKeeping(page);

    await page.goto("/app/bill/new");
    await expect(banner(page, "Cinema sábado")).toBeVisible({ timeout: 10000 });
    await expect(banner(page, "Cinema sábado")).not.toContainText("R$");
    await page.getByRole("button", { name: "Descartar" }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Descartar o rascunho?")).toBeVisible();
    await dialog.getByRole("button", { name: "Descartar rascunho" }).click();

    await expect(banner(page, "Cinema sábado")).toBeHidden();
    await expect(page.getByRole("textbox", { name: "Nome da conta" })).toHaveValue("");

    await page.getByRole("button", { name: "Fechar" }).click();
    await expect(page).toHaveURL(/\/app$/);
    await page.goto("/app/bill/new");
    await expect(page.getByRole("textbox", { name: "Nome da conta" })).toHaveValue("");
    await expect(page.getByRole("button", { name: "Continuar", exact: true })).toBeHidden({ timeout: 10000 });
  });

  test("resumes a draft after a hard reload / PWA cold start", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Reload Draft" });
    await loginAs(alice);

    await answerWhat(page, "Aluguel da praia", "360,50");
    await addGuest(page, "Bia");
    await expect(page.getByRole("button", { name: "Continuar com Bia" })).toBeVisible();

    await page.reload();

    await expect(banner(page, "Aluguel da praia")).toContainText(/R\$\s360,50/, { timeout: 10000 });
    await page.getByRole("button", { name: "Continuar", exact: true }).click();
    await expect(page.getByRole("button", { name: /^Com.*Bia/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Salvar conta" })).toBeEnabled();
  });

  test("keeping the draft in the discard dialog leaves it in place", async ({ page, seed, loginAs }) => {
    const alice = await seed.createUser({ name: "Alice Manter Rascunho" });
    await loginAs(alice);

    await page.goto("/app/bill/new");
    await page.getByRole("textbox", { name: "Nome da conta" }).fill("Cinema");
    await leaveKeeping(page);
    await page.goto("/app/bill/new");

    await expect(banner(page, "Cinema")).toBeVisible({ timeout: 10000 });
    await page.getByRole("button", { name: "Descartar", exact: true }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Descartar o rascunho?")).toBeVisible();
    await dialog.getByRole("button", { name: "Manter rascunho" }).click();

    await expect(dialog).toBeHidden();
    await expect(banner(page, "Cinema")).toBeVisible();
  });

  test("typing another bill over a draft asks before replacing it", async ({ page, seed, loginAs }) => {
    const alice = await seed.createUser({ name: "Alice Outra Conta" });
    await loginAs(alice);

    await page.goto("/app/bill/new");
    await page.getByRole("textbox", { name: "Nome da conta" }).fill("Cinema");
    await leaveKeeping(page);

    await page.goto("/app/bill/new");
    await expect(banner(page, "Cinema")).toBeVisible({ timeout: 10000 });
    await page.getByRole("textbox", { name: "Nome da conta" }).fill("Uber");
    await page.getByRole("textbox", { name: "Valor total" }).fill("20,00");
    await page.getByRole("button", { name: "OK", exact: true }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Começar outra conta?");
    await dialog.getByRole("button", { name: "Manter rascunho" }).click();
    await expect(banner(page, "Cinema")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Nome da conta" })).toHaveValue("Uber");

    await page.getByRole("button", { name: "OK", exact: true }).click();
    await dialog.getByRole("button", { name: "Descartar rascunho" }).click();
    await expect(page.getByRole("button", { name: /^Mudar Uber/ })).toBeVisible();
  });

  test("a bill discarded while its save was slow does not take the place of the next one", async ({
    page,
    seed,
    loginAs,
  }) => {
    const nina = await seed.createUser({ name: "Nina Pressa" });
    const otavio = await seed.createUser({ name: "Otávio Pressa" });
    const group = await seed.createGroup(nina.id, [otavio.id], "Samba de sábado");
    await loginAs(nina);
    const conversation = Promise.withResolvers<void>();
    await page.route("**/rest/v1/rpc/get_or_create_dm", async (route) => {
      await conversation.promise;
      await route.continue();
    });

    await answerWhat(page, "Uber da volta", "52,78");
    await page.getByRole("button", { name: "Otávio", exact: true }).click();
    await page.getByRole("button", { name: "Continuar com Otávio" }).click();
    const waiting = page.waitForRequest("**/rest/v1/rpc/get_or_create_dm");
    await page.getByRole("button", { name: "Salvar conta" }).click();
    await waiting;
    await expect(page.getByRole("button", { name: "Salvando…" })).toBeVisible();
    await leaveKeeping(page);

    await page.getByRole("navigation").getByRole("link", { name: "Nova conta" }).click();
    await expect(banner(page, "Uber da volta")).toBeVisible({ timeout: 10000 });
    await page.getByRole("textbox", { name: "Nome da conta" }).fill("Mercado");
    await page.getByRole("textbox", { name: "Valor total" }).fill("185,33");
    await page.getByRole("button", { name: "OK", exact: true }).click();
    await page.getByRole("button", { name: "Descartar rascunho" }).click();
    await page.getByRole("button", { name: "Samba de sábado" }).click();
    await expect(page.getByRole("button", { name: /^Mudar Mercado, .*R\$\s185,33$/ })).toBeVisible();

    const conversationRead = page.waitForResponse(
      (response) =>
        response.url().endsWith("/rest/v1/rpc/get_group_ledger_metadata") &&
        response.request().postDataJSON().p_group_id !== group.id,
    );
    conversation.resolve();
    await conversationRead;
    await page.unrouteAll({ behavior: "wait" });
    await expect(page.getByRole("button", { name: /^Mudar Mercado, .*R\$\s185,33$/ })).toBeVisible();
    await page.getByRole("button", { name: "Salvar conta" }).click();
    await expect(page).toHaveURL(/\/app\/bill\/(?!new)[0-9a-f-]{36}$/, { timeout: 15000 });

    const savedId = page.url().split("/").pop() ?? "";
    const saved = await seed.getExpense(nina.id, savedId);
    expect(saved.expense.groupId).toBe(group.id);
    expect(saved.current).toMatchObject({ title: "Mercado", totalCents: 18533 });
    expect(saved.participants.map(({ shareCents }) => shareCents)).toEqual([9267, 9266]);
    const { data: groups } = await seed.admin.from("groups").select("id").eq("creator_id", nina.id);
    const bills = await Promise.all((groups ?? []).map(({ id }) => seed.expenseIds(id)));
    expect(bills.flat()).toEqual([savedId]);
  });

  test("a bill that lost its answer is settled before another one is spoken in a second group", async ({
    page,
    seed,
    loginAs,
  }) => {
    const nair = await seed.createUser({ name: "Nair Sítio" });
    const ivo = await seed.createUser({ name: "Ivo Sítio" });
    const farm = await seed.createGroup(nair.id, [ivo.id], "Sítio em Itu");
    const volleyball = await seed.createGroup(nair.id, [ivo.id], "Vôlei de praia");
    await loginAs(nair, { navigate: false });
    await page.route("**/rest/v1/rpc/append_expense_version", async (route) => {
      const response = await route.fetch();
      await response.body();
      await route.abort("connectionfailed");
    }, { times: 1 });

    await page.goto(`/app/bill/new?groupId=${farm.id}`);
    await page.getByRole("textbox", { name: "Nome da conta" }).fill("Gás do sítio");
    await page.getByRole("textbox", { name: "Valor total" }).fill("61,38");
    await page.getByRole("button", { name: "OK", exact: true }).click();
    await page.getByRole("button", { name: "Salvar conta" }).click();
    await expect(page.getByText(/Não sabemos se a conta foi salva/)).toBeVisible({ timeout: 15000 });
    await leaveKeeping(page);

    const speak = page.getByRole("button", { name: "Adicionar conta por voz" });
    await page.goto(`/app/groups/${volleyball.id}?tab=contas`);
    await speak.click();
    await expect(page.getByText("Salve a conta pendente antes de criar outra.")).toBeVisible();
    await expect(speak).toHaveAttribute("aria-expanded", "false");

    await page.goto(`/app/bill/new?groupId=${volleyball.id}`);
    await expect(page.getByRole("button", { name: /^Mudar Gás do sítio, .*R\$\s61,38$/ })).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Salvar conta" }).click();
    await expect(page).toHaveURL(/\/app\/bill\/(?!new)[0-9a-f-]{36}$/, { timeout: 15000 });
    expect(await seed.expenseIds(farm.id)).toEqual([page.url().split("/").pop()]);
    expect(await seed.expenseIds(volleyball.id)).toEqual([]);

    await page.goto(`/app/groups/${volleyball.id}?tab=contas`);
    await speak.click();
    await expect(speak).toHaveAttribute("aria-expanded", "true");
  });

  test("a resumed draft keeps its edited title and value after a reload", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Edita Rascunho" });
    await loginAs(alice);

    await answerWhat(page, "Pizza de sexta", "80,00");
    await addGuest(page, "Carla");
    await leaveKeeping(page);
    await page.goto("/app/bill/new");
    await expect(banner(page, "Pizza de sexta")).toBeVisible({ timeout: 10000 });
    await page.getByRole("button", { name: "Continuar", exact: true }).click();

    await page.getByRole("button", { name: /^Mudar Pizza de sexta/ }).click();
    await page.getByRole("textbox", { name: "Nome da conta" }).fill("Pizza de sábado");
    await expect(page.getByRole("textbox", { name: "Valor total" })).toHaveValue("80,00");
    await page.getByRole("textbox", { name: "Valor total" }).fill("95,00");

    await page.reload();
    await expect(banner(page, "Pizza de sábado")).toContainText(/R\$\s95,00/, { timeout: 10000 });
    await page.getByRole("button", { name: "Continuar", exact: true }).click();
    await expect(page.getByRole("button", { name: /^Mudar Pizza de sábado, .*R\$\s95,00$/ })).toBeVisible();
  });

  test("a draft with a new group keeps its group and people after leaving", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Grupo Rascunho" });
    await loginAs(alice);

    await answerWhat(page, "Conta do grupo", "120,00");
    await addGuest(page, "Bia");
    await page.getByRole("button", { name: "Criar um novo grupo" }).click();
    await page.getByRole("textbox", { name: "Nome do grupo", exact: true }).fill("Jantar de amigos");
    await leaveKeeping(page);
    await page.goto("/app/bill/new");

    await expect(banner(page, "Conta do grupo")).toBeVisible({ timeout: 10000 });
    await page.getByRole("button", { name: "Continuar", exact: true }).click();

    const company = page.getByRole("button", { name: /^Com.*Jantar de amigos/ });
    await expect(company).toContainText("grupo novo com Bia");
    await expect(page.getByRole("button", { name: "Salvar conta" })).toBeEnabled();
    await company.click();
    await expect(page.getByRole("textbox", { name: "Nome do grupo", exact: true })).toHaveValue("Jantar de amigos");
    await expect(page.getByRole("button", { name: "Bia", exact: true })).toHaveAttribute("aria-pressed", "true");
  });
});
