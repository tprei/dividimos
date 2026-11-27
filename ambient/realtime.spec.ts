import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { loginInContext } from "../e2e/fixtures";
import { isRecord } from "../src/lib/ledger/decode-expense";
import { decodeGroupLedgerMetadata } from "../src/lib/ledger/decode-group-overview";
import { actorRpcValue } from "../src/test/e2ee-actor-rpc";
import { botExpense } from "./actors";
import { ensureTroupe, type Troupe } from "./bots";
import { firstName, note } from "./diary";

// The clock starts once the write has committed, so the budget measures the
// broadcast plus one coalesced group refresh plus the render — never the
// write latency itself. Generous for that pipeline, hopeless for a dead
// realtime channel.
const FRESHNESS_BUDGET_MS = 10_000;

let troupe: Troupe;

test.beforeAll(async () => {
  troupe = await ensureTroupe();
});

test("bot_bruno refreshes group metadata after ana's ledger append without reloading", async ({ browser }) => {
  const ana = troupe.bots[0];
  const bruno = troupe.bots[1];

  const watcherCtx = await browser.newContext();
  const watcher = await watcherCtx.newPage();
  mkdirSync("ambient-shots", { recursive: true });

  const { promise: subscribed, resolve: groupJoined } = Promise.withResolvers<void>();
  const topic = `group:${troupe.groupId}`;
  watcher.on("websocket", (socket) => {
    socket.on("framereceived", ({ payload }) => {
      const frame = payload.toString();
      if (frame.includes(topic) && frame.includes('"phx_reply"') && frame.includes('"status":"ok"')) {
        groupJoined();
      }
    });
  });
  try {
    await loginInContext(watcherCtx, watcher, bruno);
    await watcher.goto(`/app/groups/${troupe.groupId}?tab=contas`);
    await expect(watcher.getByRole("radio", { name: "Contas" })).toBeVisible({
      timeout: 30_000,
    });

    const listSettled = watcher
      .locator('a[href^="/app/bill/"]:not([href="/app/bill/new"])')
      .or(watcher.getByText("Nenhuma conta ainda", { exact: true }))
      .first();
    await expect(listSettled).toBeVisible({ timeout: 30_000 });
    await subscribed;

    const documentStartedAt = await watcher.evaluate(() => performance.timeOrigin);

    const reader = await troupe.actorFor(bruno.id);
    const writer = await troupe.actorFor(ana.id);
    const before = actorRpcValue(await reader.client.rpc("get_group_ledger_metadata", {
      p_group_id: troupe.groupId,
    }), decodeGroupLedgerMetadata);
    let observedVersion = 0;
    let refreshedAt = 0;
    const refresh = watcher.waitForResponse(async (response) => {
      const name = new URL(response.url()).pathname.split("/").at(-1);
      if (!response.ok() || (name !== "get_group_ledger_metadata" && name !== "get_group_overview_v2")) return false;
      const body: unknown = await response.json();
      if (!isRecord(body)) return false;
      const group = isRecord(body.snapshot) ? body.snapshot.group : body.group;
      if (!isRecord(group) || group.id !== troupe.groupId || typeof group.ledgerVersion !== "number") return false;
      if (group.ledgerVersion <= before.group.ledgerVersion) return false;
      observedVersion = group.ledgerVersion;
      refreshedAt = Date.now();
      return true;
    }, { timeout: 30_000 });
    const pending = await writer.prepareExpense(botExpense({
      groupId: troupe.groupId, participants: [ana.id, bruno.id], title: "Sonda de atualização", totalCents: 2000,
    }));
    let committedAt = 0;
    const [ack] = await Promise.all([
      pending.send().then((ack) => {
        committedAt = Date.now();
        return ack;
      }),
      refresh,
    ]);
    const latencyMs = Math.max(0, refreshedAt - committedAt);
    expect(observedVersion).toBeGreaterThanOrEqual(ack.ledgerVersion);
    expect(latencyMs).toBeLessThanOrEqual(FRESHNESS_BUDGET_MS);
    expect((await writer.sync(troupe.groupId, ack.ledgerVersion)).expenses.get(ack.expenseId)?.current?.versionNo)
      .toBe(ack.versionNo);

    expect(await watcher.evaluate(() => performance.timeOrigin)).toBe(documentStartedAt);

    await watcher.screenshot({ path: "ambient-shots/5-realtime.png" });
    note(
      `Realtime: ${firstName(troupe.bots, bruno.id)} recebeu a revisão ${ack.ledgerVersion} sem recarregar em ${(latencyMs / 1000).toFixed(1)}s`,
    );
  } finally {
    await watcherCtx.close();
  }
});
