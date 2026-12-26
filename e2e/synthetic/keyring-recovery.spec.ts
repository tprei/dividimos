import { test, expect } from "../fixtures";

const LOCKED_TITLE = "Acesso pendente";

test.describe("Group keys after starting without a backup", () => {
  test("a member releases the group keys to the user who started without a backup", async ({
    seed,
    newSession,
  }) => {
    test.setTimeout(120_000);
    const ana = await seed.createUser({ name: "Ana Recupera" });
    const bruno = await seed.createUser({ name: "Bruno Libera" });
    const group = await seed.createGroup(ana.id, [bruno.id], "Grupo travado");

    const anaDevice = await seed.createDeviceSession(ana);
    const { context: anaContext, page: anaPage } = await newSession(anaDevice, {
      installAccountKeys: false,
    });
    await anaPage.goto(`/app/groups/${group.id}`);
    const startWithoutBackup = anaPage.getByRole("button", { name: "Continuar sem backup" });
    await expect(startWithoutBackup).toBeVisible({ timeout: 15000 });
    await startWithoutBackup.click();
    await expect(anaPage.getByRole("heading", { name: LOCKED_TITLE })).toBeVisible({
      timeout: 15000,
    });

    const { context: brunoContext, page: brunoPage } = await newSession(bruno);
    await brunoPage.goto(`/app/groups/${group.id}`);
    const anaClient = await seed.authenticateAs(ana.id);
    await expect
      .poll(
        async () => {
          const { data } = await anaClient.rpc("get_my_keyring_state");
          return data;
        },
        { timeout: 15000 },
      )
      .toEqual(
        expect.objectContaining({
          wraps: expect.arrayContaining([expect.objectContaining({ groupId: group.id })]),
        }),
      );

    await anaPage.reload();
    await expect(anaPage.getByRole("radiogroup", { name: "Seções do grupo" })).toBeVisible({
      timeout: 15000,
    });
    await expect(anaPage.getByRole("heading", { name: LOCKED_TITLE })).toHaveCount(0);

    await brunoContext.close();
    await anaContext.close();
  });

  test("the group keys reach the user who started without a backup live, with no action from the other member", async ({
    seed,
    newSession,
  }) => {
    test.setTimeout(120_000);
    const ana = await seed.createUser({ name: "Ana Espera" });
    const bruno = await seed.createUser({ name: "Bruno Atento" });
    const group = await seed.createGroup(ana.id, [bruno.id], "Grupo ao vivo");

    const { page: brunoPage } = await newSession(bruno);
    await brunoPage.goto("/app");
    const bell = brunoPage.getByRole("button", { name: /^Notificações/ });
    await expect(bell).toBeVisible({ timeout: 30000 });
    await expect(bell).not.toHaveAccessibleName(/pendente/);

    const anaDevice = await seed.createDeviceSession(ana);
    const { page: anaPage } = await newSession(anaDevice, { installAccountKeys: false });
    await anaPage.goto(`/app/groups/${group.id}`);
    await anaPage.getByRole("button", { name: "Continuar sem backup" }).click({ timeout: 15000 });

    await expect(anaPage.getByRole("radiogroup", { name: "Seções do grupo" })).toBeVisible({ timeout: 15000 });
    await expect(anaPage.getByRole("heading", { name: LOCKED_TITLE })).toHaveCount(0);
    await expect(bell).not.toHaveAccessibleName(/pendente/);
  });

  test("a waiting bill opens by itself once another member opens the app", async ({ seed, newSession }) => {
    test.setTimeout(120_000);
    const ana = await seed.createUser({ name: "Ana Conta" });
    const bruno = await seed.createUser({ name: "Bruno Abre" });
    const group = await seed.createGroup(ana.id, [bruno.id], "Grupo da conta");
    const expense = await seed.createExpense(group.id, bruno.id, [ana.id, bruno.id], { title: "Zao Hot Pot", totalCents: 15352 });

    const anaDevice = await seed.createDeviceSession(ana);
    const { page: anaPage } = await newSession(anaDevice, { installAccountKeys: false });
    await anaPage.goto(`/app/bill/${expense.id}`);
    await anaPage.getByRole("button", { name: "Continuar sem backup" }).click({ timeout: 15000 });
    await expect(anaPage.getByRole("heading", { name: LOCKED_TITLE })).toBeVisible({ timeout: 15000 });
    await expect(anaPage.getByRole("button", { name: "Pedir acesso" })).toBeVisible();

    const { page: brunoPage } = await newSession(bruno);
    await brunoPage.goto("/app");

    await expect(anaPage.getByText("Zao Hot Pot").first()).toBeVisible({ timeout: 30000 });
    await expect(anaPage.getByRole("heading", { name: LOCKED_TITLE })).toHaveCount(0);
  });

  test("the bills list shows the group that opened while another one waits", async ({ seed, newSession }) => {
    test.setTimeout(120_000);
    const livia = await seed.createUser({ name: "Lívia Prado" });
    const otavio = await seed.createUser({ name: "Otávio Reis" });
    const jonas = await seed.createUser({ name: "Jonas Lima" });
    const republica = await seed.createGroup(livia.id, [otavio.id], "República");
    const trilha = await seed.createGroup(livia.id, [jonas.id], "Trilha do Itatiaia");
    await seed.createExpense(republica.id, otavio.id, [otavio.id, livia.id], { title: "Feira da quarta", totalCents: 10_014 });
    await seed.createExpense(trilha.id, jonas.id, [jonas.id, livia.id], { title: "Van pro Itatiaia", totalCents: 32_480 });

    const newPhone = await seed.createDeviceSession(livia);
    const { page: liviaPage } = await newSession(newPhone, { installAccountKeys: false });
    await liviaPage.goto("/app/bills");
    await liviaPage.getByRole("button", { name: "Continuar sem backup" }).click({ timeout: 15000 });
    await expect(liviaPage.getByText("As chaves deste grupo ainda não chegaram.")).toBeVisible({ timeout: 15000 });

    const { page: otavioPage } = await newSession(otavio);
    await otavioPage.goto("/app");

    await expect(liviaPage.getByRole("link", { name: /Feira da quarta/ })).toBeVisible({ timeout: 30000 });
    await expect(liviaPage.getByText("Alguns grupos não abriram")).toBeVisible();

    const { page: jonasPage } = await newSession(jonas);
    await jonasPage.goto("/app");

    await expect(liviaPage.getByRole("link", { name: /Van pro Itatiaia/ })).toBeVisible({ timeout: 30000 });
    await expect(liviaPage.getByText("2 contas no total")).toBeVisible();
  });
});
