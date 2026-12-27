import type { Page } from "@playwright/test";
import { test, expect } from "../fixtures";
import { expectRpcIdle } from "../network-idle";

function groupTopicFrames(page: Page, groupId: string): { joins: string[]; accepted: string[] } {
  const topic = `realtime:group:${groupId}`;
  const joins: string[] = [];
  const accepted: string[] = [];
  page.on("websocket", (socket) => {
    socket.on("framesent", ({ payload }) => {
      const frame = String(payload);
      if (frame.includes(topic) && frame.includes("phx_join")) joins.push(topic);
    });
    socket.on("framereceived", ({ payload }) => {
      const frame = String(payload);
      if (frame.includes(topic) && frame.includes('"status":"ok"')) accepted.push(topic);
    });
  });
  return { joins, accepted };
}

async function holdNextLedgerAnswer(page: Page): Promise<{ answered: Promise<void>; deliver: () => void }> {
  const answered = Promise.withResolvers<void>();
  const arrival = Promise.withResolvers<void>();
  await page.route("**/rest/v1/rpc/get_ledger_since", async (route) => {
    const response = await route.fetch();
    answered.resolve();
    await arrival.promise;
    await route.fulfill({ response });
  }, { times: 1 });
  return { answered: answered.promise, deliver: arrival.resolve };
}

test.describe("Live updates for someone who was just invited", () => {
  test("counts a bill added while someone who joined late was opening an old one", async ({ page, seed, loginAs }) => {
    const lucio = await seed.createUser({ name: "Lúcio Antigo" });
    const zeca = await seed.createUser({ name: "Zeca Antigo" });
    const iara = await seed.createUser({ name: "Iara Chegou" });
    const group = await seed.createGroup(lucio.id, [zeca.id], "Sítio de julho");
    await seed.createExpense(group.id, lucio.id, [lucio.id, zeca.id], { title: "Feira da semana", totalCents: 16_066 });
    await seed.inviteMember(lucio.id, group.id, iara.id);
    const topic = groupTopicFrames(page, group.id);

    await loginAs(iara, { navigate: false });
    await page.goto("/app/groups");
    await page.getByRole("button", { name: "Aceitar convite para Sítio de julho" }).click();
    await page.getByRole("link", { name: /Sítio de julho/ }).click();
    await expect.poll(() => topic.accepted.length, { timeout: 15_000 }).toBeGreaterThan(0);
    await page.getByRole("radio", { name: "Contas" }).click();
    await expect(page.getByText("Feira da semana")).toBeVisible({ timeout: 15_000 });
    await expectRpcIdle(page, { quietMs: 2_000 });

    const ledger = await holdNextLedgerAnswer(page);
    await page.getByRole("link", { name: /Feira da semana/ }).click();
    await ledger.answered;
    const refreshed = page.waitForRequest(/\/rpc\/get_group_ledger_metadata$/);
    await seed.createExpense(group.id, lucio.id, [lucio.id, iara.id], { title: "Lenha e carvão", totalCents: 7_596 });
    await refreshed;
    ledger.deliver();

    await page.getByRole("button", { name: "Voltar" }).click();
    await expect(page.getByRole("region", { name: "Seu saldo" })).toContainText(/R\$\s*37,98/, { timeout: 15_000 });
    await page.getByRole("radio", { name: "Contas" }).click();
    await expect(page.getByText("Lenha e carvão")).toBeVisible();
  });

  test("listens to the group only after accepting, then sees members and bills arrive on the open screen", async ({
    page,
    seed,
    loginAs,
  }) => {
    const lucio = await seed.createUser({ name: "Lúcio Convite" });
    const iara = await seed.createUser({ name: "Iara Convite" });
    const zeca = await seed.createUser({ name: "Zeca Convite" });
    const group = await seed.createGroup(lucio.id, [], "Praia ao vivo");
    const topic = groupTopicFrames(page, group.id);

    await loginAs(iara, { navigate: false });
    await page.goto("/app/groups");
    await expect(page.getByText("Nenhum grupo ainda")).toBeVisible();
    await seed.inviteMember(lucio.id, group.id, iara.id);
    const accept = page.getByRole("button", { name: "Aceitar convite para Praia ao vivo" });
    await expect(accept).toBeVisible({ timeout: 15_000 });
    expect(topic.joins).toEqual([]);

    await accept.click();
    await page.getByRole("link", { name: /Praia ao vivo/ }).click();
    await expect.poll(() => topic.accepted.length, { timeout: 15_000 }).toBeGreaterThan(0);
    await page.getByRole("radio", { name: "Contas" }).click();
    await expect(page.getByText("Nenhuma conta ainda")).toBeVisible();

    await seed.createExpense(group.id, lucio.id, [lucio.id, iara.id], { title: "Casa na praia", totalCents: 187_137 });
    await expect(page.getByText("Casa na praia")).toBeVisible({ timeout: 15_000 });

    await page.getByRole("radio", { name: "Membros" }).click();
    await seed.inviteMember(lucio.id, group.id, zeca.id);
    await expect(page.getByText("Zeca Convite")).toBeVisible({ timeout: 15_000 });
  });

  test("a member who did not send the invite sees it declined on the open screen", async ({ page, seed, loginAs }) => {
    const nair = await seed.createUser({ name: "Nair Convida" });
    const dirce = await seed.createUser({ name: "Dirce Espera" });
    const ivo = await seed.createUser({ name: "Ivo Recusa" });
    const group = await seed.createGroup(nair.id, [dirce.id], "República do Catete");
    await seed.inviteMember(nair.id, group.id, ivo.id);
    await seed.createExpense(group.id, dirce.id, [dirce.id, ivo.id], { title: "Conta de luz", totalCents: 27_583 });
    const topic = groupTopicFrames(page, group.id);

    await loginAs(dirce, { navigate: false });
    await page.goto(`/app/groups/${group.id}`);
    const mine = page.getByRole("region", { name: "Seus acertos" });
    await expect(mine).toContainText("Aguardando o convite", { timeout: 15_000 });
    await expect(mine).toContainText(/R\$\s*137,91/);
    await expect.poll(() => topic.accepted.length, { timeout: 15_000 }).toBeGreaterThan(0);
    await expectRpcIdle(page, { quietMs: 2_000 });

    const ivoClient = await seed.authenticateAs(ivo.id);
    const { error } = await ivoClient.rpc("decline_invitation", { p_group_id: group.id });
    expect(error).toBeNull();

    await expect(mine).toContainText("saiu do grupo", { timeout: 15_000 });
    await expect(mine).not.toContainText("Aguardando o convite");
    await expect(mine).toContainText(/R\$\s*137,91/);
    await page.getByRole("radio", { name: "Membros" }).click();
    await expect(page.getByText("Dirce Espera")).toBeVisible();
    await expect(page.getByText("Ivo Recusa")).toHaveCount(0);
  });
});
