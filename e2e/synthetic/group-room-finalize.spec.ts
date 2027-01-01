import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";
import { loseNextAnswer } from "../lost-answer";
import { scanReceipt } from "../receipt-upload";

const RECEIPT = {
  merchant: "Bar do Tonho",
  items: [{ description: "Torresmo", quantity: 1, unitPriceCents: 3_371, totalCents: 3_371, splitMode: "shared" }],
  printedSubtotalCents: 0,
  adjustments: [{ label: "Serviço 10%", kind: "service_fee", amountCents: 337, percentBasisPoints: 1_000 }],
  totalCents: 3_708,
};

async function readReceipt(page: Page, path: string, createRoom = "Criar sala de divisão"): Promise<void> {
  await scanReceipt(page, path, RECEIPT);
  await page.getByRole("button", { name: createRoom }).click();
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

  const openRoom = async () => {
    await readReceipt(oldPage, `/app/bill/new?scan=true&groupId=${group.id}`, "Criar sala em Rancho em Brotas");
    await oldPage.waitForURL(/\/room\//, { timeout: 20_000 });
  };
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

  await openRoom();
  await chooseTorresmo();
  await record(oldPage);
  const [earlierBill] = await seed.expenseIds(group.id);
  await openRoom();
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
  await newPhone.getByRole("alertdialog").getByRole("button", { name: "Excluir conta" }).click();

  await expect.poll(() => seed.expenseVersionNos(earlierBill), { timeout: 20_000 }).toEqual([1, 2]);
  expect(await seed.getBalances(member.id, group.id)).toEqual(expect.arrayContaining([
    expect.objectContaining({ participantId: host.id, netCents: 3_708 }),
    expect.objectContaining({ participantId: member.id, netCents: -3_708 }),
  ]));
});

test("a room on a new phone without a backup opens by itself once the host opens the app", async ({ newSession, seed }) => {
  test.setTimeout(150_000);
  const [host, member] = await Promise.all([
    seed.createUser({ name: "Dirceu Paiva" }),
    seed.createUser({ name: "Elza Moura" }),
  ]);
  const group = await seed.createGroup(host.id, [member.id], "Sítio em Cunha");
  const { context: hostContext, page: hostPage } = await newSession(host);
  await readReceipt(hostPage, `/app/bill/new?scan=true&groupId=${group.id}`, "Criar sala em Sítio em Cunha");
  await hostPage.waitForURL(/\/room\//, { timeout: 20_000 });
  await hostContext.close();

  const newPhone = await seed.createDeviceSession(member);
  const { page: memberPage } = await newSession(newPhone, { installAccountKeys: false });
  await memberPage.goto(`/app/groups/${group.id}`);
  await memberPage.getByRole("button", { name: "Continuar sem backup" }).click({ timeout: 15_000 });
  await expect(memberPage.getByRole("heading", { name: "Acesso pendente" })).toBeVisible({ timeout: 15_000 });

  const { page: hostAgain } = await newSession(host);
  await hostAgain.goto("/app");

  await memberPage.getByRole("button", { name: "Marcar meus itens" }).click({ timeout: 30_000 });
  await memberPage.getByRole("button", { name: "Marcar Torresmo", exact: true }).click({ timeout: 20_000 });
  await expect(memberPage.getByRole("button", { name: "Tirar Torresmo", exact: true })).toBeVisible({ timeout: 15_000 });
});

test("lets someone who already uses the app pay from the closed room of a new conversation", async ({ context, loginAs, newSession, page, seed }) => {
  test.setTimeout(120_000);
  const [host, member] = await Promise.all([
    seed.createUser({ name: "Ivo Sampaio" }),
    seed.createUser({ name: "Nádia Couto" }),
  ]);
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: (text: string) => { window.__copiedText = text; return Promise.resolve(); }, readText: () => Promise.resolve("") },
    });
  });
  await loginAs(host, { navigate: false });
  await readReceipt(page, "/app/bill/new?scan=true");
  await page.waitForURL(/\/room\//, { timeout: 20_000 });
  const invite = page.getByRole("dialog", { name: "Chamar pra sala" });
  await invite.getByRole("button", { name: "Copiar link" }).click();
  await expect(invite.getByRole("button", { name: "Link copiado" })).toBeVisible();
  const link = new URL(await page.evaluate<string>("window.__copiedText ?? ''"));
  await invite.getByRole("button", { name: "Fechar diálogo" }).click();

  const { page: memberPage } = await newSession(member);
  await memberPage.goto("/app");
  await expect(memberPage.getByRole("heading", { name: "Início" })).toBeVisible({ timeout: 20_000 });
  await memberPage.goto(`${link.pathname}${link.hash}`);
  await memberPage.getByRole("button", { name: "Entrar na sala" }).click({ timeout: 20_000 });
  await memberPage.getByRole("button", { name: "Marcar Torresmo", exact: true }).click({ timeout: 20_000 });
  await expect(memberPage.getByRole("button", { name: "Tirar Torresmo", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Fechar conta", exact: true }).click({ timeout: 20_000 });
  await page.getByRole("button", { name: /^Registrar conta/ }).click({ timeout: 15_000 });
  await expect(page.getByText("Conta registrada").first()).toBeVisible({ timeout: 20_000 });
  await expect(memberPage.getByRole("button", { name: /^Pagar R\$\s37,08 pra Ivo/ })).toBeVisible({ timeout: 20_000 });
});

test("records a room opened in an existing group", async ({ loginAs, newSession, page, seed }) => {
  test.setTimeout(120_000);
  const [host, member] = await Promise.all([
    seed.createUser({ name: "Ivo Sampaio" }),
    seed.createUser({ name: "Nádia Couto" }),
  ]);
  const group = await seed.createGroup(host.id, [member.id], "Vizinhos do 302");
  await loginAs(host, { navigate: false });
  await readReceipt(page, `/app/bill/new?scan=true&groupId=${group.id}`, "Criar sala em Vizinhos do 302");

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
  await expect(memberPage.getByRole("button", { name: /^Pagar R\$\s37,08 pra Ivo/ })).toBeVisible({ timeout: 20_000 });
  await memberPage.getByRole("button", { name: "Ver conta" }).click();
  await memberPage.waitForURL(/\/app\/bill\//);
  expect(await seed.getBalances(member.id, group.id)).toEqual(expect.arrayContaining([
    expect.objectContaining({ participantId: host.id, netCents: 3_708 }),
    expect.objectContaining({ participantId: member.id, netCents: -3_708 }),
  ]));

  const { page: otherPhone } = await newSession(await seed.createDeviceSession(member));
  await otherPhone.goto(new URL(memberPage.url()).pathname);
  await otherPhone.getByRole("button", { name: "Mais opções" }).click({ timeout: 20_000 });
  await otherPhone.getByRole("button", { name: "Ver sala" }).click();
  await otherPhone.waitForURL(/\/room\//, { timeout: 20_000 });
  await expect(otherPhone.getByRole("heading", { name: "Ivo encerrou a sala" })).toBeVisible({ timeout: 20_000 });

  // The phone she picked her items on is still in the room.
  await memberPage.goto(new URL(otherPhone.url()).pathname);
  await expect(memberPage.getByRole("heading", { name: "Ivo encerrou a sala" })).toBeVisible({ timeout: 20_000 });
});

test("records somebody who comes into the room without an account as the guest the host picks, who then has nothing to claim there", async ({ context, loginAs, openContext, page, seed }) => {
  test.setTimeout(120_000);
  const host = await seed.createUser({ name: "Cauê Brandão" });
  const group = await seed.createGroup(host.id, [], "Pescaria no Pantanal");
  const bait = await seed.createExpense(group.id, host.id, [host.id], {
    title: "Isca",
    totalCents: 2_000,
    participants: [
      { kind: "user", userId: host.id },
      { kind: "guest", guestId: null, displayName: "Tião" },
    ],
  });
  const guestOn = async (expenseId: string) =>
    (await seed.getExpense(host.id, expenseId)).current.payload.participants.find(({ kind }) => kind === "guest");
  await context.addInitScript(() => {
    const writeText = async (text: string) => { window.__copiedText = text; };
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  });
  await loginAs(host, { navigate: false });
  await readReceipt(page, `/app/bill/new?scan=true&groupId=${group.id}`, "Criar sala em Pescaria no Pantanal");
  const invite = page.getByRole("dialog", { name: "Chamar pra sala" });
  await invite.getByRole("button", { name: "Copiar link" }).click({ timeout: 20_000 });
  await expect(invite.getByRole("button", { name: "Link copiado" })).toBeVisible();
  const link = new URL(await page.evaluate<string>("window.__copiedText ?? ''"));
  await invite.getByRole("button", { name: "Fechar diálogo" }).click();

  const guestPage = await (await openContext()).newPage();
  await guestPage.goto(`${link.pathname}${link.hash}`);
  await guestPage.getByRole("textbox", { name: "Seu nome" }).fill("tiao");
  await guestPage.getByRole("button", { name: "Entrar na sala" }).click();
  await guestPage.getByRole("button", { name: "Marcar Torresmo", exact: true }).click({ timeout: 20_000 });
  await expect(guestPage.getByRole("button", { name: "Tirar Torresmo", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Fechar conta", exact: true }).click({ timeout: 20_000 });
  const known = page.getByRole("list", { name: "Convidados" }).getByRole("listitem");
  await expect(known).toContainText("tiao 2", { timeout: 15_000 });
  await known.getByRole("button", { name: "Quem é tiao? Novo convidado" }).click();
  await page.getByRole("dialog", { name: "Quem é tiao?" }).getByRole("button", { name: /Convidado existente/ }).click();
  await expect(known.getByRole("button", { name: "Quem é tiao? Convidado existente" })).toBeVisible();
  await page.getByRole("button", { name: /^Registrar conta/ }).click();
  await expect(page.getByText("Conta registrada").first()).toBeVisible({ timeout: 20_000 });

  await expect(guestPage.getByRole("region", { name: "Sua parte" })).toBeVisible({ timeout: 20_000 });
  await expect(guestPage.getByRole("button", { name: /vincular minha parte/i })).toHaveCount(0);
  const recorded = (await seed.expenseIds(group.id)).find((id) => id !== bait.id) ?? "";
  expect(await guestOn(recorded)).toEqual(await guestOn(bait.id));
  expect(await seed.getBalances(host.id, group.id)).toEqual(expect.arrayContaining([
    expect.objectContaining({ netCents: 4_708 }), expect.objectContaining({ netCents: -4_708 }),
  ]));
});

test("records a room opened from a receipt with a voucher and a delivery fee", async ({ loginAs, newSession, page, seed }) => {
  test.setTimeout(120_000);
  const [host, member] = await Promise.all([
    seed.createUser({ name: "Zilda Campos" }),
    seed.createUser({ name: "Heitor Lima" }),
  ]);
  const group = await seed.createGroup(host.id, [member.id], "Almoço de quarta");
  await loginAs(host, { navigate: false });
  await scanReceipt(page, `/app/bill/new?scan=true&groupId=${group.id}`, {
    merchant: "Sabor do Sertão",
    items: [
      { description: "Baião de dois", quantity: 1, unitPriceCents: 6_000, totalCents: 6_000, splitMode: "shared" },
      { description: "Carne de sol", quantity: 1, unitPriceCents: 4_000, totalCents: 4_000, splitMode: "shared" },
    ],
    printedSubtotalCents: 10_000,
    adjustments: [
      { label: "Cupom", kind: "discount", amountCents: 1_000, percentBasisPoints: 0 },
      { label: "Taxa de entrega", kind: "delivery_fee", amountCents: 200, percentBasisPoints: 0 },
    ],
    totalCents: 9_200,
  });
  await page.getByRole("button", { name: "Criar sala em Almoço de quarta" }).click();
  await page.getByRole("button", { name: "Marcar Baião de dois", exact: true }).click({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Tirar Baião de dois", exact: true })).toBeVisible();

  const { page: memberPage } = await newSession(member);
  await memberPage.goto(`/app/groups/${group.id}`);
  await memberPage.getByRole("button", { name: "Marcar meus itens" }).click();
  await memberPage.getByRole("button", { name: "Marcar Carne de sol", exact: true }).click();
  await expect(memberPage.getByRole("button", { name: "Tirar Carne de sol", exact: true })).toBeVisible();
  await expect(memberPage.getByText(/^R\$\s37,00$/)).toBeVisible();

  await page.getByRole("button", { name: "Fechar conta", exact: true }).click({ timeout: 20_000 });
  await expect(page.getByText("Total com desconto")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: /^Registrar conta/ }).click();

  await expect(page.getByText("Conta registrada").first()).toBeVisible({ timeout: 20_000 });
  expect(await seed.getBalances(member.id, group.id)).toEqual(expect.arrayContaining([
    expect.objectContaining({ participantId: host.id, netCents: 3_700 }),
    expect.objectContaining({ participantId: member.id, netCents: -3_700 }),
  ]));
});

test("opens a room for a group picked after the receipt, with no code to share", async ({ loginAs, page, seed }) => {
  test.setTimeout(60_000);
  const [host, member] = await Promise.all([
    seed.createUser({ name: "Lia Barros" }),
    seed.createUser({ name: "Otto Reis" }),
  ]);
  await seed.createGroup(host.id, [member.id], "Truco de quinta");
  await loginAs(host, { navigate: false });
  await readReceipt(page, "/app/bill/new?scan=true");

  await expect(page.getByRole("heading", { name: "Com quem?" })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Voltar" }).click();
  await expect(page.getByText("Torresmo").first()).toBeVisible();
  await page.getByRole("button", { name: "Criar sala de divisão" }).click();
  await page.getByRole("button", { name: /Truco de quinta/ }).click();

  await page.waitForURL(/\/room\//, { timeout: 20_000 });
  await page.getByRole("button", { name: "Marcar Torresmo", exact: true }).click({ timeout: 20_000 });
  await expect(page.getByRole("dialog", { name: "Chamar pra sala" })).toHaveCount(0);
  await page.getByRole("button", { name: "Fechar conta", exact: true }).click({ timeout: 20_000 });
  await expect(page.getByText("Bar do Tonho em Truco de quinta")).toBeVisible({ timeout: 15_000 });
});

test("a room whose answer was lost is made once and opens on the next tap", async ({ adminClient, loginAs, page, seed }) => {
  test.setTimeout(60_000);
  const [host, member] = await Promise.all([
    seed.createUser({ name: "Valdirene Couto" }),
    seed.createUser({ name: "Nivaldo Serra" }),
  ]);
  const group = await seed.createGroup(host.id, [member.id], "Boteco de sexta");
  await loginAs(host, { navigate: false });
  await loseNextAnswer(page, "create_assignment_room");
  await page.route("**/rest/v1/rpc/get_assignment_room", (route) => route.abort("connectionfailed"), { times: 1 });

  await readReceipt(page, `/app/bill/new?scan=true&groupId=${group.id}`, "Criar sala em Boteco de sexta");
  await expect(page.getByText("Não deu para falar com o servidor. Tente de novo.")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Criar sala em Boteco de sexta" }).click();

  await page.waitForURL(/\/room\//, { timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Marcar Torresmo", exact: true })).toBeVisible({ timeout: 20_000 });
  const { data: rooms } = await adminClient.from("assignment_rooms").select("id").eq("host_user_id", host.id);
  expect(rooms?.map(({ id }) => id)).toEqual([new URL(page.url()).pathname.split("/").at(-1)]);
});

test("records the bill in a new group with the name given before the room opened", async ({ loginAs, page, seed }) => {
  test.setTimeout(60_000);
  const [host, member] = await Promise.all([
    seed.createUser({ name: "Rui Prado" }),
    seed.createUser({ name: "Iara Melo" }),
  ]);
  await seed.createGroup(host.id, [member.id], "Vizinhos do 302");
  await loginAs(host, { navigate: false });
  await readReceipt(page, "/app/bill/new?scan=true");

  await page.getByRole("button", { name: "Criar um novo grupo" }).click({ timeout: 15_000 });
  const name = page.getByRole("textbox", { name: "Nome do grupo" });
  await expect(name).toHaveValue("Bar do Tonho");
  await name.fill("Sexta no bar");
  await page.getByRole("button", { name: "Criar sala", exact: true }).click();

  const invite = page.getByRole("dialog", { name: "Chamar pra sala" });
  await expect(invite).toBeVisible({ timeout: 20_000 });
  await invite.getByRole("button", { name: "Fechar diálogo" }).click();
  await page.getByRole("button", { name: "Marcar Torresmo", exact: true }).click({ timeout: 20_000 });
  await page.getByRole("button", { name: "Fechar conta", exact: true }).click({ timeout: 20_000 });
  await expect(page.getByText("Bar do Tonho em Sexta no bar")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: /^Registrar conta/ }).click();
  await expect(page.getByText("Conta registrada").first()).toBeVisible({ timeout: 20_000 });
  await page.goto("/app/groups");
  await expect(page.getByText("Sexta no bar").first()).toBeVisible({ timeout: 15_000 });
});
