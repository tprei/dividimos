import type { Page } from "@playwright/test";
import { test, expect } from "../fixtures";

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

test.describe("Live updates for someone who was just invited", () => {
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
});
