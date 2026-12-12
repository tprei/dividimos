import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { loginInContext } from "../e2e/fixtures";
import { isRecord } from "../src/lib/ledger/decode-expense";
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

test("bot_bruno sees ana's new expense after the ledger broadcast without reloading", async ({ browser }) => {
  const ana = troupe.bots[0];
  const bruno = troupe.bots[1];

  const watcherCtx = await browser.newContext({ baseURL: troupe.env.baseUrl });
  const watcher = await watcherCtx.newPage();
  mkdirSync("ambient-shots", { recursive: true });

  try {
    const reader = await troupe.actorFor(bruno.id);
    const writer = await troupe.actorFor(ana.id);
    const realtime = reader.client.realtime;
    const topic = `realtime:group:${troupe.groupId}`;
    const receipts = new Map<number, number | null>();
    let subscribed = false;
    watcher.on("websocket", (socket) => {
      if (!new URL(socket.url()).pathname.endsWith("/realtime/v1/websocket")) return;
      let joinRef: string | null = null;
      socket.on("framesent", ({ payload }) => {
        if (typeof payload !== "string") return;
        realtime.decode(payload, (frame: unknown) => {
          if (isRecord(frame) && frame.topic === topic && frame.event === "phx_join" && typeof frame.ref === "string") {
            joinRef = frame.ref;
          }
        });
      });
      socket.on("framereceived", ({ payload }) => {
        realtime.decode(typeof payload === "string" ? payload : Uint8Array.from(payload).buffer, (frame: unknown) => {
          if (!isRecord(frame) || frame.topic !== topic || !isRecord(frame.payload)) return;
          if (joinRef !== null && frame.event === "phx_reply" && frame.ref === joinRef && frame.payload.status === "ok") {
            subscribed = true;
          }
          if (frame.event !== "broadcast" || frame.payload.event !== "ledger" || !isRecord(frame.payload.payload)) return;
          const { group_id, ledger_version, event_id } = frame.payload.payload;
          if (group_id === troupe.groupId && typeof ledger_version === "number" && (typeof event_id === "number" || event_id === null)) {
            receipts.set(ledger_version, event_id);
          }
        });
      });
    });

    await loginInContext(watcherCtx, watcher, bruno, { connection: troupe.env });
    await watcher.goto(`/app/groups/${troupe.groupId}?tab=contas`);
    await expect(watcher.getByRole("radio", { name: "Contas" })).toBeVisible({
      timeout: 30_000,
    });

    const listSettled = watcher
      .locator('a[href^="/app/bill/"]:not([href="/app/bill/new"])')
      .or(watcher.getByText("Nenhuma conta ainda", { exact: true }))
      .first();
    await expect(listSettled).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => subscribed, { message: "Bruno's private group channel joined", timeout: 10_000 }).toBe(true);

    const documentStartedAt = await watcher.evaluate(() => performance.timeOrigin);
    const title = "Sonda de atualização";
    const pending = await writer.prepareExpense(botExpense({
      groupId: troupe.groupId, participants: [ana.id, bruno.id], title, totalCents: 2000,
    }));
    receipts.clear();
    const ack = await pending.send();
    const committedAt = Date.now();
    const expense = watcher.locator(`a[href="/app/bill/${ack.expenseId}"]`).getByText(title, { exact: true });
    await Promise.all([
      expect.poll(() => receipts.get(ack.ledgerVersion), {
        message: "Bruno's browser received the broadcast for Ana's append",
        timeout: FRESHNESS_BUDGET_MS,
      }).toBe(ack.eventId),
      expect(expense).toBeVisible({ timeout: FRESHNESS_BUDGET_MS }),
    ]);
    const latencyMs = Date.now() - committedAt;

    expect(await watcher.evaluate(() => performance.timeOrigin)).toBe(documentStartedAt);

    await watcher.screenshot({ path: "ambient-shots/5-realtime.png" });
    note(
      `Realtime: ${firstName(troupe.bots, bruno.id)} viu a conta da revisão ${ack.ledgerVersion} sem recarregar em ${(latencyMs / 1000).toFixed(1)}s`,
    );
  } finally {
    await watcherCtx.close();
  }
});
