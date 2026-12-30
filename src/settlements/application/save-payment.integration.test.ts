import "fake-indexeddb/auto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LedgerFact } from "@/test/ledger-model";
import { readGroup } from "@/groups/application/read-group";
import { recordSettlement, voidSettlement } from "@/settlements/application/save-payment";
import { loadActivity } from "@/shell/application/load-activity";
import { loadSettlement } from "@/settlements/application/load-payment";
import { newVoidIntent } from "@/ledger/application/write-intent";
import { notify } from "@/notifications/application/announce-event";
import { paymentsOf } from "@/ledger/domain/ledger-views";
import type * as MutationOutcome from "@/notifications/application/announce-event";
import { useAppStore } from "@/store/app-store";
import { forceLockContentionRace } from "@/test/db-race-barrier";
import type { E2eeActor } from "@/test/e2ee-actor";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { createKeyedGroup, lunchExpense } from "@/test/e2ee-actor-fixtures";
import { enterBrowserAs } from "@/test/e2ee-browser";
import { createE2eeActor, createTestUsers, equalSplitPayload, withPg } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import type { Database } from "@/shared/backend/database";
import type { GroupEvent } from "@/conversations/domain/message";
import type { BalanceRow } from "@/ledger/domain/balances";
import { startNewSession } from "@/shared/backend/session";

type BrowserRpc = SupabaseClient<Database>["rpc"];
const browser = vi.hoisted((): { client: SupabaseClient<Database> | null } => ({ client: null }));

vi.mock("@supabase/ssr", () => ({
  createBrowserClient: () => ({
    rpc: (...args: Parameters<BrowserRpc>) => {
      if (browser.client === null) throw new Error("the browser has no session");
      return browser.client.rpc(...args);
    },
  }),
}));

vi.mock("@/notifications/application/announce-event", async (importOriginal) => ({
  ...(await importOriginal<typeof MutationOutcome>()),
  notify: vi.fn(),
}));

async function signIn(actor: E2eeActor): Promise<void> {
  startNewSession();
  browser.client = actor.client;
  await enterBrowserAs(actor);
}

function paymentEvents(events: readonly GroupEvent[], groupId: string) {
  return events
    .filter((event) => event.groupId === groupId && event.kind.startsWith("settlement_"))
    .map(({ kind, actorId, subjectUserId, payload }) => ({ kind, actorId, subjectUserId, payload }));
}

async function storedVoids(
  settlementId: string,
): Promise<{ voidSeq: number | null; voidAuthor: string | null; events: string[] }> {
  return withPg(async (db) => {
    const row = await db.query<{ void_seq: string | null; void_author_id: string | null }>(
      "SELECT void_seq, void_author_id FROM public.ledger_settlements WHERE id = $1",
      [settlementId],
    );
    const events = await db.query<{ kind: string }>(
      "SELECT kind::text FROM public.group_events WHERE ledger_settlement_id = $1 ORDER BY id",
      [settlementId],
    );
    const voidSeq = row.rows[0]?.void_seq ?? null;
    return {
      voidSeq: voidSeq === null ? null : Number(voidSeq),
      voidAuthor: row.rows[0]?.void_author_id ?? null,
      events: events.rows.map(({ kind }) => kind),
    };
  });
}

async function storedEventIds(settlementId: string): Promise<number[]> {
  return withPg(async (db) => {
    const events = await db.query<{ id: string }>(
      "SELECT id FROM public.group_events WHERE ledger_settlement_id = $1 ORDER BY id",
      [settlementId],
    );
    return events.rows.map(({ id }) => Number(id));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe.skipIf(!isIntegrationTestReady)("encrypted settlement adapter", () => {
  it("lets debtor and creditor record and void payments and agree on the balances", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const lunch = lunchExpense(groupId, [ana.id, bruno.id]);
    await anaActor.createExpense({
      ...lunch,
      header: { ...lunch.header, totalCents: 4200 },
      payload: equalSplitPayload([ana.id, bruno.id], 4200),
    });

    await signIn(brunoActor);
    await readGroup(groupId);
    const payment = {
      groupId,
      operationId: crypto.randomUUID(),
      from: { kind: "user" as const, id: bruno.id },
      toUserId: ana.id,
      amountCents: 1500,
    };
    const paid = await recordSettlement(payment);
    expect(paid.settlementId).toBe(payment.operationId);
    await expect(recordSettlement(payment)).resolves.toEqual({ ...paid, eventId: null });
    await signIn(anaActor);
    await readGroup(groupId);
    const received = await recordSettlement({
      groupId,
      operationId: crypto.randomUUID(),
      from: { kind: "user", id: bruno.id },
      toUserId: ana.id,
      amountCents: 600,
    });
    await loadSettlement(paid.settlementId);
    const undone = await voidSettlement(newVoidIntent({ groupId, settlementId: paid.settlementId }));
    await vi.waitFor(() =>
      expect(useAppStore.getState().settlementDetails[paid.settlementId]).toMatchObject({
        status: "voided",
        voidedBy: ana.id,
        amountCents: 1500,
      }),
    );
    await signIn(brunoActor);
    const secondVoid = await voidSettlement(newVoidIntent({ groupId, settlementId: received.settlementId }));
    expect(secondVoid.settlementId).toBe(received.settlementId);
    await readGroup(groupId);
    await loadActivity();

    const acks = [paid, received, undone, secondVoid];
    expect(acks.every((ack) => ack.groupId === groupId)).toBe(true);
    expect(acks.every(({ eventId }) => eventId !== null)).toBe(true);
    const paidEvents = await storedEventIds(paid.settlementId);
    const receivedEvents = await storedEventIds(received.settlementId);
    expect(paidEvents).toHaveLength(2);
    expect(receivedEvents).toHaveLength(2);
    const ordered = [paidEvents[0], receivedEvents[0], paidEvents[1], receivedEvents[1]];
    expect(acks.map(({ eventId }) => eventId)).toEqual(ordered);
    expect(vi.mocked(notify).mock.calls).toEqual([
      [ordered[0], { groupId, kind: "settlement_recorded" }],
      [ordered[1], { groupId, kind: "settlement_recorded" }],
      [ordered[2], { groupId, kind: "settlement_voided" }],
      [ordered[3], { groupId, kind: "settlement_voided" }],
    ]);
    const balances: BalanceRow[] = [
      { kind: "user", participantId: ana.id, netCents: 2100 },
      { kind: "user", participantId: bruno.id, netCents: -2100 },
    ];
    balances.sort((a, b) => (a.participantId < b.participantId ? -1 : 1));
    await expectActorsAgree([anaActor, brunoActor], groupId, {
      balances,
      pairwiseEdges: [{ fromKind: "user", fromId: bruno.id, toId: ana.id, amountCents: 2100 }],
    });
    const shown = useAppStore.getState();
    expect(shown.groups[groupId]?.balances).toEqual(balances);
    expect(shown.groups[groupId]?.settlements).toEqual([]);
    expect(shown.ledgerRead[groupId]).toEqual({ kind: "ready", lastSeq: secondVoid.ledgerVersion });
    expect(paymentEvents(shown.activity.items, groupId)).toEqual([
      {
        kind: "settlement_voided",
        actorId: bruno.id,
        subjectUserId: ana.id,
        payload: { amountCents: 600, fromKind: "user", fromId: bruno.id, toUserId: ana.id },
      },
      {
        kind: "settlement_voided",
        actorId: ana.id,
        subjectUserId: bruno.id,
        payload: { amountCents: 1500, fromKind: "user", fromId: bruno.id, toUserId: ana.id },
      },
      {
        kind: "settlement_recorded",
        actorId: ana.id,
        subjectUserId: bruno.id,
        payload: { amountCents: 600, fromKind: "user", fromId: bruno.id, toUserId: ana.id },
      },
      {
        kind: "settlement_recorded",
        actorId: bruno.id,
        subjectUserId: ana.id,
        payload: { amountCents: 1500, fromKind: "user", fromId: bruno.id, toUserId: ana.id },
      },
    ]);
    await signIn(anaActor);
    await readGroup(groupId);
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual(balances);
  });

  it("shows both sides which bill a payment was made from until it is undone", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const lunch = lunchExpense(groupId, [ana.id, bruno.id]);
    await anaActor.createExpense(lunch);

    await signIn(brunoActor);
    await readGroup(groupId);
    const { settlementId } = await recordSettlement({
      groupId,
      operationId: crypto.randomUUID(),
      from: { kind: "user", id: bruno.id },
      toUserId: ana.id,
      amountCents: 800,
      billId: lunch.expenseId,
    });
    const secondBruno = await createE2eeActor(bruno);
    const linked = [
      expect.objectContaining({
        expenseId: lunch.expenseId,
        fromId: bruno.id,
        toUserId: ana.id,
        amountCents: 800,
      }),
    ];
    expect(paymentsOf(await anaActor.sync(groupId))).toEqual(linked);
    expect(paymentsOf(await secondBruno.sync(groupId))).toEqual(linked);

    const { ledgerVersion } = await voidSettlement(newVoidIntent({ groupId, settlementId }));

    expect(paymentsOf(await anaActor.sync(groupId, ledgerVersion))).toEqual([]);
  });

  it("stores exactly one void when both parties undo the same payment at once", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const lunch = lunchExpense(groupId, [ana.id, bruno.id]);
    await anaActor.createExpense(lunch);
    const settlementId = crypto.randomUUID();
    await brunoActor.recordSettlement({
      groupId,
      settlementId,
      operationId: settlementId,
      fromKind: "user",
      fromId: bruno.id,
      toUserId: ana.id,
      amountCents: 800,
      allowOverpay: false,
    });
    const rival = await brunoActor.prepareVoid({ groupId, settlementId });
    await signIn(anaActor);
    await readGroup(groupId);
    await loadSettlement(settlementId, groupId);
    expect(useAppStore.getState().settlementDetails[settlementId]?.status).toBe("confirmed");

    const { result, contention } = await forceLockContentionRace(
      process.env.SUPABASE_DB_URL ?? "",
      {
        lockSql: "select id from public.groups where id = $1 for update",
        lockParams: [groupId],
        queryContains: ["append_settlement_void"],
        expectedRacers: 2,
      },
      () => Promise.allSettled([rival.send(), voidSettlement(newVoidIntent({ groupId, settlementId }))]),
    );

    expect(contention.observed).toBe(true);
    const [debtor, creditor] = result;
    const debtorWon = debtor.status === "fulfilled";
    const winner = debtorWon ? debtor : creditor;
    expect(debtorWon ? creditor : debtor).toMatchObject({ status: "rejected", reason: { code: "settlement_voided" } });
    if (winner.status !== "fulfilled") throw winner.reason;
    expect(await storedVoids(settlementId)).toEqual({
      voidSeq: winner.value.ledgerVersion,
      voidAuthor: debtorWon ? bruno.id : ana.id,
      events: ["settlement_recorded", "settlement_voided"],
    });
    const voidEventIds = await storedEventIds(settlementId);
    expect(voidEventIds).toHaveLength(2);
    expect(vi.mocked(notify).mock.calls).toEqual(
      debtorWon ? [] : [[voidEventIds[1], { groupId, kind: "settlement_voided" }]],
    );

    await readGroup(groupId);
    await vi.waitUntil(() => useAppStore.getState().settlementDetails[settlementId]?.status === "voided", {
      timeout: 10_000,
    });
    const facts: LedgerFact[] = [
      {
        kind: "expense",
        expenseId: lunch.expenseId,
        clientId: lunch.clientId,
        status: "active",
        versionNo: 1,
        rows: [
          { participantId: ana.id, paidCents: 1600, shareCents: 800 },
          { participantId: bruno.id, paidCents: 0, shareCents: 800 },
        ],
      },
      {
        kind: "settlement",
        settlementId,
        operationId: settlementId,
        status: "voided",
        fromUserId: bruno.id,
        toUserId: ana.id,
        amountCents: 800,
      },
    ];
    const agreed = await expectActorsAgree([anaActor, brunoActor], groupId, facts);
    expect(agreed.settlements).toEqual([
      { id: settlementId, fromKind: "user", fromId: bruno.id, toUserId: ana.id, amountCents: 800, voided: true },
    ]);
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual(agreed.balances);
    expect(useAppStore.getState().groups[groupId]?.settlements).toEqual([]);
  });
});
