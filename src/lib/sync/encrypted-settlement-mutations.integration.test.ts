import "fake-indexeddb/auto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { decodeGroupEvents, decodeMutationAck } from "@/lib/ledger/decode";
import { decodeGroupOverviewV2 } from "@/lib/ledger/decode-group-overview";
import type { LedgerFact } from "@/lib/ledger/model";
import { advanceAuthGeneration } from "@/lib/sync/client";
import { loadLedgerActivity, refreshLedgerProjection, refreshLedgerSettlement } from "@/lib/sync/encrypted-ledger-refresh";
import { recordSettlement, voidSettlement } from "@/lib/sync/encrypted-settlement-mutations";
import { notify } from "@/lib/sync/mutation-outcome";
import type * as MutationOutcome from "@/lib/sync/mutation-outcome";
import { useAppStore } from "@/stores/app-store";
import { forceLockContentionRace } from "@/test/db-race-barrier";
import type { E2eeActor } from "@/test/e2ee-actor";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { createKeyedGroup, lunchExpense } from "@/test/e2ee-actor-fixtures";
import { enterBrowserAs } from "@/test/e2ee-browser";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import {
  authenticateAs, createAcceptedGroupBySql, createE2eeActor, createExpense as createPlaintextExpense, createTestUsers,
  equalSplitPayload, withPg, type TestUser,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import type { Database } from "@/types/database";
import type { GroupEvent, Settlement } from "@/types/ledger";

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

vi.mock("@/lib/sync/mutation-outcome", async (importOriginal) => ({ ...(await importOriginal<typeof MutationOutcome>()), notify: vi.fn() }));

const DAY = "2026-11-26";

async function signIn(actor: E2eeActor): Promise<void> {
  advanceAuthGeneration();
  browser.client = actor.client;
  await enterBrowserAs(actor);
}

function paymentShape({ fromUserId, toUserId, amountCents, status, createdBy }: Settlement) {
  return { fromUserId, toUserId, amountCents, status, createdBy };
}

function paymentEvents(events: readonly GroupEvent[], groupId: string) {
  return events
    .filter((event) => event.groupId === groupId && event.kind.startsWith("settlement_"))
    .map(({ kind, actorId, subjectUserId, payload }) => ({ kind, actorId, subjectUserId, payload }));
}

async function plaintextStory(ana: TestUser, bruno: TestUser) {
  const groupId = await createAcceptedGroupBySql(ana, [bruno]);
  await createPlaintextExpense(ana, {
    groupId, title: "Almoço", occurredOn: DAY, totalCents: 4200, payload: equalSplitPayload([ana.id, bruno.id], 4200),
  });
  const record = async (user: TestUser, amountCents: number): Promise<string> => {
    const { settlementId } = actorRpcValue(await authenticateAs(user).rpc("record_settlement", {
      p_operation_id: crypto.randomUUID(), p_group_id: groupId, p_from_user_id: bruno.id, p_to_user_id: ana.id,
      p_amount_cents: amountCents, p_allow_overpay: false,
    }), decodeMutationAck);
    if (settlementId === undefined) throw new Error("record_settlement acked without a settlement");
    return settlementId;
  };
  const paid = await record(bruno, 1500);
  const received = await record(ana, 600);
  expect((await authenticateAs(ana).rpc("void_settlement", { p_settlement_id: paid })).error).toBeNull();
  expect((await authenticateAs(bruno).rpc("void_settlement", { p_settlement_id: received })).error).toBeNull();
  const viewer = authenticateAs(ana);
  const snapshot = actorRpcValue(await viewer.rpc("get_group_overview_v2", { p_group_id: groupId }), decodeGroupOverviewV2);
  const activity = actorRpcValue(
    await viewer.rpc("get_activity", { p_before_id: Number.MAX_SAFE_INTEGER, p_limit: 50 }), decodeGroupEvents);
  return { snapshot, events: paymentEvents(activity, groupId) };
}

async function storedVoids(settlementId: string): Promise<{ voidSeq: number | null; voidAuthor: string | null; events: string[] }> {
  return withPg(async (db) => {
    const row = await db.query<{ void_seq: string | null; void_author_id: string | null }>(
      "SELECT void_seq, void_author_id FROM public.ledger_settlements WHERE id = $1", [settlementId]);
    const events = await db.query<{ kind: string }>(
      "SELECT kind::text FROM public.group_events WHERE ledger_settlement_id = $1 ORDER BY id", [settlementId]);
    const voidSeq = row.rows[0]?.void_seq ?? null;
    return {
      voidSeq: voidSeq === null ? null : Number(voidSeq),
      voidAuthor: row.rows[0]?.void_author_id ?? null,
      events: events.rows.map(({ kind }) => kind),
    };
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe.skipIf(!isIntegrationTestReady)("encrypted settlement adapter", () => {
  it("lets debtor and creditor record and void payments and agree with the plaintext path", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const lunch = lunchExpense(groupId, [ana.id, bruno.id]);
    await anaActor.createExpense({
      ...lunch, header: { ...lunch.header, totalCents: 4200 }, payload: equalSplitPayload([ana.id, bruno.id], 4200),
    });

    await signIn(brunoActor);
    await refreshLedgerProjection(groupId);
    const payment = { groupId, operationId: crypto.randomUUID(), fromUserId: bruno.id, toUserId: ana.id, amountCents: 1500 };
    const paid = await recordSettlement(payment);
    expect(paid.settlementId).toBe(payment.operationId);
    await expect(recordSettlement(payment)).resolves.toEqual({ ...paid, eventId: null });
    await signIn(anaActor);
    await refreshLedgerProjection(groupId);
    const received = await recordSettlement({ groupId, operationId: crypto.randomUUID(), fromUserId: bruno.id, toUserId: ana.id, amountCents: 600 });
    await refreshLedgerSettlement(paid.settlementId);
    const undone = await voidSettlement(groupId, paid.settlementId);
    await vi.waitFor(() => expect(useAppStore.getState().settlementDetails[paid.settlementId])
      .toMatchObject({ status: "voided", voidedBy: ana.id, amountCents: 1500 }));
    await signIn(brunoActor);
    const secondVoid = await voidSettlement(groupId, received.settlementId);
    expect(secondVoid.settlementId).toBe(received.settlementId);
    await refreshLedgerProjection(groupId);
    await loadLedgerActivity();

    const acks = [paid, received, undone, secondVoid];
    expect(acks.every((ack) => ack.groupId === groupId)).toBe(true);
    expect(acks.every(({ eventId }) => eventId !== null)).toBe(true);
    expect(vi.mocked(notify).mock.calls).toEqual(acks.map(({ eventId }) => [eventId]));
    const plaintext = await plaintextStory(ana, bruno);
    expect(plaintext.snapshot.balances).toHaveLength(2);
    const agreed = await expectActorsAgree([anaActor, brunoActor], groupId);
    expect(agreed.balances).toEqual(plaintext.snapshot.balances);
    const shown = useAppStore.getState();
    expect(shown.groups[groupId]?.balances).toEqual(plaintext.snapshot.balances);
    expect(shown.groups[groupId]?.settlements.map(paymentShape)).toEqual(plaintext.snapshot.settlements.map(paymentShape));
    expect(shown.ledgerRead[groupId]).toEqual({ kind: "ready", lastSeq: secondVoid.ledgerVersion });
    expect(paymentEvents(shown.activity.items, groupId)).toEqual(plaintext.events);
    expect(plaintext.events).toHaveLength(4);
    await signIn(anaActor);
    await refreshLedgerProjection(groupId);
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual(agreed.balances);
  });

  it("stores exactly one void when both parties undo the same payment at once", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const lunch = lunchExpense(groupId, [ana.id, bruno.id]);
    await anaActor.createExpense(lunch);
    const settlementId = crypto.randomUUID();
    await brunoActor.recordSettlement({
      groupId, settlementId, operationId: settlementId, fromKind: "user", fromId: bruno.id, toUserId: ana.id, amountCents: 800,
      allowOverpay: false,
    });
    const rival = await brunoActor.prepareVoid({ groupId, settlementId });
    await signIn(anaActor);
    await refreshLedgerProjection(groupId);
    await refreshLedgerSettlement(settlementId, groupId);
    expect(useAppStore.getState().settlementDetails[settlementId]?.status).toBe("confirmed");

    const { result, contention } = await forceLockContentionRace(
      process.env.SUPABASE_DB_URL ?? "",
      {
        lockSql: "select id from public.groups where id = $1 for update", lockParams: [groupId],
        queryContains: ["append_settlement_void"], expectedRacers: 2,
      },
      () => Promise.allSettled([rival.send(), voidSettlement(groupId, settlementId)]),
    );

    expect(contention.observed).toBe(true);
    const [debtor, creditor] = result;
    const debtorWon = debtor.status === "fulfilled";
    const winner = debtorWon ? debtor : creditor;
    expect(debtorWon ? creditor : debtor).toMatchObject({ status: "rejected", reason: { code: "settlement_voided" } });
    if (winner.status !== "fulfilled") throw winner.reason;
    expect(await storedVoids(settlementId)).toEqual({
      voidSeq: winner.value.ledgerVersion, voidAuthor: debtorWon ? bruno.id : ana.id,
      events: ["settlement_recorded", "settlement_voided"],
    });
    expect(vi.mocked(notify).mock.calls).toEqual(debtorWon ? [] : [[winner.value.eventId]]);

    await refreshLedgerProjection(groupId);
    await vi.waitUntil(() => useAppStore.getState().settlementDetails[settlementId]?.status === "voided", { timeout: 10_000 });
    const facts: LedgerFact[] = [
      { kind: "expense", expenseId: lunch.expenseId, clientId: lunch.clientId, status: "active", versionNo: 1, rows: [
        { participantId: ana.id, paidCents: 1600, shareCents: 800 }, { participantId: bruno.id, paidCents: 0, shareCents: 800 },
      ] },
      { kind: "settlement", settlementId, operationId: settlementId, status: "voided", fromUserId: bruno.id, toUserId: ana.id, amountCents: 800 },
    ];
    const agreed = await expectActorsAgree([anaActor, brunoActor], groupId, facts);
    expect(agreed.settlements).toEqual([
      { id: settlementId, fromKind: "user", fromId: bruno.id, toUserId: ana.id, amountCents: 800, voided: true },
    ]);
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual(agreed.balances);
    expect(useAppStore.getState().groups[groupId]?.settlements).toEqual([]);
  });
});
