import "fake-indexeddb/auto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fromBase64Url } from "@/lib/e2ee/bytes";
import { loadAccount, saveAccountBundle, wipeKeystore } from "@/lib/e2ee/keystore";
import type { ValidationResult } from "@/lib/expense-money";
import { decodeExpensePage, decodeGroupEvents } from "@/lib/ledger/decode";
import { decodeExpenseContext } from "@/lib/ledger/decode-assignment-room";
import { decodeSharedSpending } from "@/lib/ledger/decode-expense";
import { decodeGroupOverviewV2, decodeLedgerBootstrap } from "@/lib/ledger/decode-group-overview";
import { decodeSettlementDetail } from "@/lib/ledger/decode-settlement-detail";
import { rpc } from "@/lib/sync/client";
import {
  loadLedgerActivity, loadMyLedgerExpenses, refreshLedgerExpense, refreshLedgerProjection, refreshLedgerSettlement,
  refreshLedgerSharedSpending, requireReadyLedger, syncVisibleLedgers,
} from "@/lib/sync/encrypted-ledger-refresh";
import { wipeLedgerCache } from "@/lib/sync/ledger-cache";
import type { AppendNewExpenseInput } from "@/lib/sync/ledger-write";
import { invalidateReadAttempts } from "@/lib/sync/read-attempt";
import { useAppStore } from "@/stores/app-store";
import { useKeyStore } from "@/stores/key-store";
import type { E2eeActor } from "@/test/e2ee-actor";
import { createKeyedGroup, lunchExpense } from "@/test/e2ee-actor-fixtures";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import {
  authenticateAs, createAcceptedGroupBySql, createE2eeActor, createExpense, createTestUsers, equalSplitPayload,
  type TestUser,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import type { Database } from "@/types/database";
import type {
  ExpenseDetail, ExpensePayload, ExpenseSummary, GroupEvent, GroupSnapshot, Settlement, WireIssue,
} from "@/types/ledger";

type FunctionName = keyof Database["public"]["Functions"];

const browser = vi.hoisted((): { client: SupabaseClient<Database> | null; auth: number } => ({ client: null, auth: 0 }));

vi.mock("@/lib/sync/client", async () => {
  // A mock factory runs before this file's own imports are bound.
  const { actorRpcValue: rpcValue, actorRpcVoid } = await import("@/test/e2ee-actor-rpc");
  const signedIn = (): SupabaseClient<Database> => {
    if (browser.client === null) throw new Error("the browser has no session");
    return browser.client;
  };
  return {
    getAuthGeneration: () => browser.auth,
    onAuthGenerationChange: () => () => undefined,
    getSupabase: signedIn,
    rpc: async <T,>(name: FunctionName, args: unknown, decode: (raw: unknown) => ValidationResult<T, WireIssue>) =>
      rpcValue(await signedIn().rpc(name, args as never), decode),
    rpcVoid: async (name: FunctionName, args: unknown) => actorRpcVoid(await signedIn().rpc(name, args as never)),
  };
});

const DAY = "2026-11-20";

async function signIn(actor: E2eeActor): Promise<void> {
  browser.client = actor.client;
  const { me, groups } = await rpc("bootstrap_ledger", {}, decodeLedgerBootstrap);
  useAppStore.setState({ me });
  useAppStore.getState().applyLedgerMetadata(groups);
}

async function unlock(actor: E2eeActor): Promise<void> {
  const { generation, bundle } = actor.bundle();
  await saveAccountBundle({ userId: actor.userId, generation, bundle: fromBase64Url(bundle) });
  useKeyStore.getState().setAccount(await loadAccount(actor.userId));
}

function bill(input: { groupId: string; title: string; payload: ExpensePayload }): AppendNewExpenseInput {
  const totalCents = input.payload.shares.reduce((sum, cents) => sum + cents, 0);
  return {
    groupId: input.groupId, expenseId: crypto.randomUUID(), clientId: crypto.randomUUID(),
    assignmentRoomId: null, receiptAccessKey: null, payload: input.payload,
    header: {
      title: input.title, occurredOn: DAY, expenseType: "single_amount", merchantName: null, totalCents,
      serviceFeeBasisPoints: 0, fixedFeeCents: 0,
    },
  };
}

type Trip = { groupId: string; marketId: string; undoneId: string };

async function encryptedTrip(users: TestUser[]): Promise<Trip> {
  const [ana, bruno, carla] = users;
  const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carla] });
  const [anaActor, brunoActor, carlaActor] = await Promise.all(users.map(createE2eeActor));
  await anaActor.createExpense(bill({ groupId, title: "Jantar", payload: equalSplitPayload([ana.id, bruno.id, carla.id], 3000) }));
  const market = bill({ groupId, title: "Mercado", payload: equalSplitPayload([bruno.id, ana.id], 1600) });
  await brunoActor.createExpense(market);
  const edited = bill({ groupId, title: "Mercado e padaria", payload: equalSplitPayload([bruno.id, ana.id], 2000) });
  const header = { ...edited.header, merchantName: "Padaria Real" };
  await brunoActor.editExpense({ groupId, expenseId: market.expenseId, expectedVersionNo: 1, header, payload: edited.payload });
  const pizza = bill({ groupId, title: "Pizza", payload: equalSplitPayload([ana.id, bruno.id, carla.id], 900) });
  await anaActor.createExpense(pizza);
  await brunoActor.deleteExpense({ groupId, expenseId: pizza.expenseId });
  const [kept, undone] = [crypto.randomUUID(), crypto.randomUUID()];
  for (const [settlementId, amountCents] of [[kept, 400], [undone, 300]] as const) {
    await carlaActor.recordSettlement({
      groupId, settlementId, operationId: crypto.randomUUID(), fromKind: "user", fromId: carla.id, toUserId: ana.id,
      amountCents, allowOverpay: false,
    });
  }
  await carlaActor.voidSettlement({ groupId, settlementId: undone });
  return { groupId, marketId: market.expenseId, undoneId: undone };
}

async function plaintextTrip(users: TestUser[]): Promise<Trip> {
  const [ana, bruno, carla] = users;
  const groupId = await createAcceptedGroupBySql(ana, [bruno, carla]);
  const ok = ({ error }: { error: { message: string } | null }) => expect(error).toBeNull();
  await createExpense(ana, { groupId, title: "Jantar", occurredOn: DAY, totalCents: 3000, payload: equalSplitPayload([ana.id, bruno.id, carla.id], 3000) });
  const market = await createExpense(bruno, { groupId, title: "Mercado", occurredOn: DAY, totalCents: 1600, payload: equalSplitPayload([bruno.id, ana.id], 1600) });
  ok(await authenticateAs(bruno).rpc("edit_expense", {
    p_expense_id: market.expenseId, p_expected_version_no: market.versionNo, p_occurred_on: DAY, p_title: "Mercado e padaria",
    p_merchant_name: "Padaria Real", p_expense_type: "single_amount", p_total_cents: 2000, p_service_fee_bps: 0, p_fixed_fee_cents: 0,
    p_payload: equalSplitPayload([bruno.id, ana.id], 2000),
  }));
  const pizza = await createExpense(ana, { groupId, title: "Pizza", occurredOn: DAY, totalCents: 900, payload: equalSplitPayload([ana.id, bruno.id, carla.id], 900) });
  ok(await authenticateAs(bruno).rpc("delete_expense", { p_expense_id: pizza.expenseId }));
  const settlementIds: string[] = [];
  for (const amountCents of [400, 300]) {
    const { data, error } = await authenticateAs(carla).rpc("record_settlement", {
      p_operation_id: crypto.randomUUID(), p_group_id: groupId, p_from_user_id: carla.id, p_to_user_id: ana.id,
      p_amount_cents: amountCents, p_allow_overpay: false,
    });
    expect(error).toBeNull();
    settlementIds.push(actorRpcValue({ data, error }, (raw) =>
      typeof raw === "object" && raw !== null && "settlementId" in raw && typeof raw.settlementId === "string"
        ? { ok: true, value: raw.settlementId } : { ok: false, issue: { code: "invalid_wire", path: [] } }));
  }
  ok(await authenticateAs(carla).rpc("void_settlement", { p_settlement_id: settlementIds[1] }));
  return { groupId, marketId: market.expenseId, undoneId: settlementIds[1] };
}

function storeShape(snapshot: GroupSnapshot | undefined) {
  if (snapshot === undefined) throw new Error("the group is not in the store");
  return {
    balances: snapshot.balances,
    pairwiseEdges: snapshot.pairwiseEdges,
    guests: snapshot.guests,
    expenseCount: snapshot.expenseCount,
    formerMembers: snapshot.formerMembers,
    archivedAt: snapshot.archivedAt,
    spending: snapshot.overview?.spending,
    expenses: snapshot.recentExpenses.map(({
      creatorId, status, occurredOn, title, merchantName, expenseType, totalCents, myShareCents, myPaidCents, participantCount,
    }) => ({ creatorId, status, occurredOn, title, merchantName, expenseType, totalCents, myShareCents, myPaidCents, participantCount })),
    settlements: snapshot.settlements.map(({ fromUserId, toUserId, amountCents, status, createdBy }) => ({
      fromUserId, toUserId, amountCents, status, createdBy,
    })),
  };
}

function financialEvents(events: readonly GroupEvent[], groupId: string) {
  return events
    .filter((event) => event.groupId === groupId && /^(expense|settlement)_/.test(event.kind))
    .map(({ kind, actorId, expenseTitle }) => ({ kind, actorId, expenseTitle }));
}

beforeEach(async () => {
  browser.auth += 1;
  browser.client = null;
  invalidateReadAttempts();
  useAppStore.getState().reset();
  useKeyStore.getState().reset();
  await Promise.all([wipeKeystore(), wipeLedgerCache()]);
});

describe.skipIf(!isIntegrationTestReady)("encrypted ledger read adapter", () => {
  it("projects an encrypted group into the store shapes the plaintext path produces", async () => {
    const users = await createTestUsers(3);
    const [{ groupId: encrypted }, { groupId: plaintext }] = await Promise.all([encryptedTrip(users), plaintextTrip(users)]);
    const ana = await createE2eeActor(users[0]);
    const plainSnapshot = actorRpcValue(await ana.client.rpc("get_group_overview_v2", { p_group_id: plaintext }), decodeGroupOverviewV2);
    const plainActivity = actorRpcValue(
      await ana.client.rpc("get_activity", { p_before_id: Number.MAX_SAFE_INTEGER, p_limit: 50 }), decodeGroupEvents);

    await signIn(ana);
    await unlock(ana);
    await syncVisibleLedgers();
    await loadLedgerActivity();

    const state = useAppStore.getState();
    expect(state.ledgerRead[encrypted]).toMatchObject({ kind: "ready" });
    expect(storeShape(state.groups[encrypted])).toEqual(storeShape(plainSnapshot));
    expect(storeShape(state.groups[encrypted]).balances).toEqual([
      { kind: "user", participantId: users[0].id, netCents: 600 },
      { kind: "user", participantId: users[2].id, netCents: -600 },
    ].sort((a, b) => (a.participantId < b.participantId ? -1 : 1)));
    expect(state.groups[encrypted]?.recentExpenses.map(({ title, versionNo }) => ({ title, versionNo }))).toEqual([
      { title: "Pizza", versionNo: 2 }, { title: "Mercado e padaria", versionNo: 2 }, { title: "Jantar", versionNo: 1 },
    ]);
    expect(Object.values(state.expenseHealth).every(({ contentInconsistent, invalidLatest }) =>
      !contentInconsistent && !invalidLatest)).toBe(true);
    expect(financialEvents(state.activity.items, encrypted)).toEqual(financialEvents(plainActivity, plaintext));
    expect(financialEvents(state.activity.items, encrypted)).toHaveLength(8);
  });

  it("reads details, payments, shared spending and personal bills as the plaintext path does", async () => {
    const users = await createTestUsers(3);
    const [ana, bruno, carla] = users;
    const [encrypted, plaintext] = await Promise.all([encryptedTrip(users), plaintextTrip(users)]);
    const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    await brunoActor.createExpense(bill({ groupId: encrypted.groupId, title: "Táxi", payload: equalSplitPayload([bruno.id, carla.id], 500) }));
    await createExpense(bruno, {
      groupId: plaintext.groupId, title: "Táxi", occurredOn: DAY, totalCents: 500, payload: equalSplitPayload([bruno.id, carla.id], 500),
    });
    const plainDetail = actorRpcValue(
      await anaActor.client.rpc("get_expense_context", { p_expense_id: plaintext.marketId }), decodeExpenseContext);
    const plainPayment = actorRpcValue(
      await anaActor.client.rpc("get_settlement", { p_settlement_id: plaintext.undoneId }), decodeSettlementDetail);
    const plainShared = actorRpcValue(await anaActor.client.rpc("get_shared_spending", { p_user_id: bruno.id }), decodeSharedSpending);
    const plainMine = actorRpcValue(await anaActor.client.rpc("get_my_expenses", {}), decodeExpensePage);

    await signIn(anaActor);
    await unlock(anaActor);
    await syncVisibleLedgers();
    await Promise.all([
      refreshLedgerExpense(encrypted.marketId), refreshLedgerSettlement(encrypted.undoneId),
      refreshLedgerSharedSpending(bruno.id), loadMyLedgerExpenses(),
    ]);
    const state = useAppStore.getState();

    const detailShape = (detail: ExpenseDetail | undefined) => ({
      status: detail?.expense.status,
      creatorId: detail?.expense.creatorId,
      currentVersionNo: detail?.expense.currentVersionNo,
      versions: detail?.versions.map(({ versionNo, title, merchantName, totalCents, authorId, changeSummary, payload }) => ({
        versionNo, title, merchantName, totalCents, authorId, changeSummary, shares: payload.shares,
      })),
      participants: detail?.participants.map(({ user, shareCents, paidCents }) => ({ id: user?.id, shareCents, paidCents })),
    });
    expect(detailShape(state.expenseDetails[encrypted.marketId])).toEqual(detailShape(plainDetail.detail));
    expect(state.expenseHealth[encrypted.marketId]).toMatchObject({ chainValid: true, contentInconsistent: false });

    const paymentShape = ({ fromUserId, toUserId, amountCents, status, createdBy, voidedBy }: Settlement) =>
      ({ fromUserId, toUserId, amountCents, status, createdBy, voidedBy });
    const payment = state.settlementDetails[encrypted.undoneId];
    expect(payment && paymentShape(payment)).toEqual(paymentShape(plainPayment));
    expect(state.sharedSpending[bruno.id]).toEqual(plainShared);

    // The plaintext read lists every bill of an accepted group; the encrypted
    // one only those the viewer created or takes part in, so Táxi drops out.
    const billShape = ({ title, status, totalCents, myShareCents, myPaidCents }: ExpenseSummary) =>
      ({ title, status, totalCents, myShareCents, myPaidCents });
    expect(plainMine.expenses.map(({ title }) => title)).toEqual(["Táxi", "Pizza", "Mercado e padaria", "Jantar"]);
    expect(state.myExpenses.ids.map((id) => billShape(state.expenses[id])))
      .toEqual(plainMine.expenses.filter(({ title }) => title !== "Táxi").map(billShape));
    expect(state.myExpenses.total).toBe(plainMine.total - 1);
  });

  it("reports a locked ledger while keys are missing and keeps the last ready money until they arrive", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const lunch = await anaActor.createExpense(lunchExpense(groupId, [ana.id, bruno.id]));

    await signIn(brunoActor);
    await refreshLedgerProjection(groupId);
    expect(useAppStore.getState().ledgerRead[groupId]).toEqual({ kind: "locked", blockedAtSeq: lunch.ledgerVersion });
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual([]);
    await expect(requireReadyLedger(groupId)).rejects.toMatchObject({ code: "group_locked" });

    await unlock(brunoActor);
    await syncVisibleLedgers();
    const ready = useAppStore.getState().groups[groupId];
    expect(useAppStore.getState().ledgerRead[groupId]).toEqual({ kind: "ready", lastSeq: lunch.ledgerVersion });
    expect(ready?.balances.find(({ participantId }) => participantId === bruno.id)?.netCents).toBe(-800);

    await anaActor.rotate(groupId);
    const coffee = await anaActor.createExpense(lunchExpense(groupId, [ana.id, bruno.id]));
    await refreshLedgerProjection(groupId);
    expect(useAppStore.getState().ledgerRead[groupId]).toEqual({ kind: "locked", blockedAtSeq: coffee.ledgerVersion });
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual(ready?.balances);

    await syncVisibleLedgers();
    expect(useAppStore.getState().ledgerRead[groupId]).toEqual({ kind: "ready", lastSeq: coffee.ledgerVersion });
    expect(useAppStore.getState().groups[groupId]?.balances.find(({ participantId }) => participantId === bruno.id)?.netCents)
      .toBe(-1600);
  });
});
