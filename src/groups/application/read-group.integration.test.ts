import "fake-indexeddb/auto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "@/account/application/connect-contexts";
import { fromBase64Url } from "@/shared/kernel/bytes";
import { loadAccount, saveAccountBundle } from "@/keys/infrastructure/key-storage";
import { wipeKeystore } from "@/keys/infrastructure/key-database";
import type { ValidationResult } from "@/shared/kernel/result";
import { readGroup } from "@/groups/application/read-group";
import { wipeLedgerCache } from "@/ledger/infrastructure/ledger-cache";
import { loadActivity } from "@/shell/application/load-activity";
import { loadMyExpenses, loadExpense } from "@/expenses/application/load-expenses";
import { openLedgerBootstrap } from "@/groups/application/open-group-metadata";
import { loadVisibleGroups } from "@/conversations/application/load-all-groups";
import { requireReadyLedger } from "@/ledger/application/ready-ledger";
import { loadSettlement } from "@/settlements/application/load-payment";
import { loadSharedSpending } from "@/groups/application/load-shared-spending";
import type { AppendNewExpenseInput } from "@/ledger/application/write-inputs";
import { invalidateReadAttempts } from "@/store/read-status";
import { readSealedBootstrap } from "@/groups/infrastructure/group-rpc";
import { useAppStore } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import type { E2eeActor } from "@/test/e2ee-actor";
import { createKeyedGroup, lunchExpense } from "@/test/e2ee-actor-fixtures";
import {
  createE2eeActor,
  createTestUsers,
  equalSplitPayload,
  requireGroupRotation,
  type TestUser,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import type { Database } from "@/shared/backend/database";
import type { GroupEvent } from "@/conversations/domain/message";
import type { ExpensePayload } from "@/ledger/domain/expense-record";
import type { WireIssue } from "@/shared/kernel/wire";
import { startNewSession } from "@/shared/backend/session";

type FunctionName = keyof Database["public"]["Functions"];

const browser = vi.hoisted((): { client: SupabaseClient<Database> | null } => ({ client: null }));

vi.mock("@/shared/backend/rpc", async () => {
  // A mock factory runs before this file's own imports are bound.
  const { actorRpcValue: rpcValue, actorRpcVoid } = await import("@/test/e2ee-actor-rpc");
  const signedIn = (): SupabaseClient<Database> => {
    if (browser.client === null) throw new Error("the browser has no session");
    return browser.client;
  };
  return {
    getSupabase: signedIn,
    rpc: async <T>(name: FunctionName, args: unknown, decode: (raw: unknown) => ValidationResult<T, WireIssue>) =>
      rpcValue(await signedIn().rpc(name, args as never), decode),
    rpcVoid: async (name: FunctionName, args: unknown) => actorRpcVoid(await signedIn().rpc(name, args as never)),
  };
});

const DAY = "2026-11-20";

async function signIn(actor: E2eeActor): Promise<void> {
  browser.client = actor.client;
  useKeyStore.getState().setStatus("needs_unlock");
  const { me, groups } = await openLedgerBootstrap(await readSealedBootstrap());
  useAppStore.setState({ me });
  useAppStore.getState().applyLedgerMetadata(groups);
}

const unlockedOwnerIds = new Set<string>();

async function unlock(actor: E2eeActor): Promise<void> {
  const { generation, bundle } = actor.bundle();
  await saveAccountBundle({ userId: actor.userId, generation, bundle: fromBase64Url(bundle) });
  unlockedOwnerIds.add(actor.userId);
  useKeyStore.getState().setAccount(await loadAccount(actor.userId));
}

function bill(input: { groupId: string; title: string; payload: ExpensePayload }): AppendNewExpenseInput {
  const totalCents = input.payload.shares.reduce((sum, cents) => sum + cents, 0);
  return {
    groupId: input.groupId,
    expenseId: crypto.randomUUID(),
    clientId: crypto.randomUUID(),
    assignmentRoomId: null,
    receiptAccessKey: null,
    payload: input.payload,
    header: {
      title: input.title,
      occurredOn: DAY,
      expenseType: "single_amount",
      merchantName: null,
      totalCents,
      serviceFeeBasisPoints: 0,
      fixedFeeCents: 0,
      discountCents: 0,
    },
  };
}

type Trip = {
  jantarId: string;
  groupId: string;
  marketId: string;
  pizzaId: string;
  keptId: string;
  undoneId: string;
  eventIds: number[];
};

async function encryptedTrip(users: TestUser[]): Promise<Trip> {
  const [ana, bruno, carla] = users;
  const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carla] });
  const [anaActor, brunoActor, carlaActor] = await Promise.all(users.map(createE2eeActor));
  const dinner = bill({ groupId, title: "Jantar", payload: equalSplitPayload([ana.id, bruno.id, carla.id], 3000) });
  const jantar = await anaActor.createExpense(dinner);
  const market = bill({ groupId, title: "Mercado", payload: equalSplitPayload([bruno.id, ana.id], 1600) });
  const marketCreated = await brunoActor.createExpense(market);
  const edited = bill({ groupId, title: "Mercado e padaria", payload: equalSplitPayload([bruno.id, ana.id], 2000) });
  const header = { ...edited.header, merchantName: "Padaria Real" };
  const marketEdited = await brunoActor.editExpense({
    groupId,
    expenseId: market.expenseId,
    expectedVersionNo: 1,
    header,
    payload: edited.payload,
  });
  const pizza = bill({ groupId, title: "Pizza", payload: equalSplitPayload([ana.id, bruno.id, carla.id], 900) });
  const pizzaCreated = await anaActor.createExpense(pizza);
  const pizzaDeleted = await brunoActor.deleteExpense({ groupId, expenseId: pizza.expenseId });
  const [kept, undone] = [crypto.randomUUID(), crypto.randomUUID()];
  const keptRecorded = await carlaActor.recordSettlement({
    groupId,
    settlementId: kept,
    operationId: crypto.randomUUID(),
    fromKind: "user",
    fromId: carla.id,
    toUserId: ana.id,
    amountCents: 400,
    allowOverpay: false,
  });
  const undoneRecorded = await carlaActor.recordSettlement({
    groupId,
    settlementId: undone,
    operationId: crypto.randomUUID(),
    fromKind: "user",
    fromId: carla.id,
    toUserId: ana.id,
    amountCents: 300,
    allowOverpay: false,
  });
  const undoneVoided = await carlaActor.voidSettlement({ groupId, settlementId: undone });
  const chronological = [
    jantar,
    marketCreated,
    marketEdited,
    pizzaCreated,
    pizzaDeleted,
    keptRecorded,
    undoneRecorded,
    undoneVoided,
  ];
  return {
    groupId,
    jantarId: dinner.expenseId,
    marketId: market.expenseId,
    pizzaId: pizza.expenseId,
    keptId: kept,
    undoneId: undone,
    eventIds: chronological.map(({ eventId }) => {
      if (eventId === null) throw new Error("fresh write produced no event");
      return eventId;
    }),
  };
}

function financialEvents(events: readonly GroupEvent[], groupId: string): GroupEvent[] {
  return events.filter((event) => event.groupId === groupId && /^(expense|settlement)_/.test(event.kind));
}

async function resetSession(): Promise<void> {
  startNewSession();
  browser.client = null;
  invalidateReadAttempts();
  useAppStore.getState().reset();
  useKeyStore.getState().reset();
  const ownerIds = [...unlockedOwnerIds];
  await Promise.all([...ownerIds.map((ownerId) => wipeKeystore(ownerId)), wipeLedgerCache()]);
  unlockedOwnerIds.clear();
}

beforeEach(resetSession);

describe.skipIf(!isIntegrationTestReady)("encrypted ledger read adapter", () => {
  it("projects one encrypted trip for two viewers who each open their own session", async () => {
    const users = await createTestUsers(3);
    const [ana, bruno, carla] = users;
    const trip = await encryptedTrip(users);
    const [anaActor, carlaActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(carla)]);
    const balances = [
      { kind: "user", participantId: ana.id, netCents: 600 },
      { kind: "user", participantId: carla.id, netCents: -600 },
    ];
    const pairwiseEdges = [{ fromKind: "user", fromId: carla.id, toId: ana.id, amountCents: 600 }];
    const confirmedSettlements = [
      expect.objectContaining({
        fromKind: "user",
        fromId: carla.id,
        toUserId: ana.id,
        amountCents: 400,
        status: "confirmed",
        createdBy: carla.id,
        voidedBy: null,
      }),
    ];
    const finance = [
      { kind: "settlement_voided", actorId: carla.id, expenseTitle: null },
      { kind: "settlement_recorded", actorId: carla.id, expenseTitle: null },
      { kind: "settlement_recorded", actorId: carla.id, expenseTitle: null },
      { kind: "expense_deleted", actorId: bruno.id, expenseTitle: "Pizza" },
      { kind: "expense_created", actorId: ana.id, expenseTitle: "Pizza" },
      { kind: "expense_edited", actorId: bruno.id, expenseTitle: "Mercado e padaria" },
      { kind: "expense_created", actorId: bruno.id, expenseTitle: "Mercado e padaria" },
      { kind: "expense_created", actorId: ana.id, expenseTitle: "Jantar" },
    ];

    await signIn(anaActor);
    await unlock(anaActor);
    await loadVisibleGroups(null);
    await loadActivity();
    await loadSharedSpending(bruno.id);

    const anaState = useAppStore.getState();
    const anaGroup = anaState.groups[trip.groupId];
    expect(anaState.ledgerRead[trip.groupId]).toMatchObject({ kind: "ready" });
    expect(anaGroup).toMatchObject({ expenseCount: 2, formerMembers: [], guests: [], archivedAt: null });
    expect(anaGroup?.balances).toHaveLength(2);
    expect(anaGroup?.balances).toEqual(expect.arrayContaining(balances));
    expect(anaGroup?.pairwiseEdges).toEqual(pairwiseEdges);
    expect(anaGroup?.recentExpenses).toEqual([
      expect.objectContaining({ title: "Pizza", versionNo: 2, status: "deleted", creatorId: ana.id, totalCents: 900 }),
      expect.objectContaining({
        title: "Mercado e padaria",
        versionNo: 2,
        status: "active",
        creatorId: bruno.id,
        merchantName: "Padaria Real",
        totalCents: 2000,
        myShareCents: 1000,
        myPaidCents: 0,
        participantCount: 2,
      }),
      expect.objectContaining({
        title: "Jantar",
        versionNo: 1,
        status: "active",
        creatorId: ana.id,
        totalCents: 3000,
        myShareCents: 1000,
        myPaidCents: 3000,
        participantCount: 3,
      }),
    ]);
    expect(anaGroup?.settlements).toEqual(confirmedSettlements);
    expect(anaState.sharedSpending[bruno.id]).toEqual({
      expenseCount: 2,
      totalCents: 5000,
      myShareCents: 2000,
      theirShareCents: 2000,
      lastBills: [
        { id: trip.marketId, createdAt: expect.any(String) },
        { id: trip.jantarId, createdAt: expect.any(String) },
      ],
    });
    for (const health of Object.values(anaState.expenseHealth)) {
      expect(health).toMatchObject({ contentInconsistent: false, invalidLatest: false });
    }
    const anaFinance = financialEvents(anaState.activity.items, trip.groupId);
    expect(anaFinance.map(({ id }) => id)).toEqual([...trip.eventIds].reverse());
    expect(anaFinance.map(({ kind, actorId, expenseTitle }) => ({ kind, actorId, expenseTitle }))).toEqual(finance);

    await resetSession();
    await signIn(carlaActor);
    await unlock(carlaActor);
    await loadVisibleGroups(null);
    await loadActivity();

    const carlaState = useAppStore.getState();
    const carlaGroup = carlaState.groups[trip.groupId];
    expect(carlaState.ledgerRead[trip.groupId]).toMatchObject({ kind: "ready" });
    expect(carlaGroup).toMatchObject({ expenseCount: 2, formerMembers: [], guests: [], archivedAt: null });
    expect(carlaGroup?.balances).toHaveLength(2);
    expect(carlaGroup?.balances).toEqual(expect.arrayContaining(balances));
    expect(carlaGroup?.pairwiseEdges).toEqual(pairwiseEdges);
    expect(carlaGroup?.recentExpenses).toEqual([
      expect.objectContaining({ title: "Pizza", versionNo: 2, status: "deleted" }),
      expect.objectContaining({
        title: "Mercado e padaria",
        versionNo: 2,
        status: "active",
        myShareCents: 0,
        myPaidCents: 0,
        participantCount: 2,
      }),
      expect.objectContaining({
        title: "Jantar",
        versionNo: 1,
        status: "active",
        myShareCents: 1000,
        myPaidCents: 0,
        participantCount: 3,
      }),
    ]);
    expect(carlaGroup?.settlements).toEqual(confirmedSettlements);
    const carlaFinance = financialEvents(carlaState.activity.items, trip.groupId);
    expect(carlaFinance.map(({ id }) => id)).toEqual([...trip.eventIds].reverse());
    expect(carlaFinance.map(({ kind, actorId, expenseTitle }) => ({ kind, actorId, expenseTitle }))).toEqual(finance);
  });

  it("refreshes a loaded detail that a later edit made stale and reads deleted and voided details", async () => {
    const users = await createTestUsers(3);
    const [ana, bruno, carla] = users;
    const trip = await encryptedTrip(users);
    const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);

    await signIn(anaActor);
    await unlock(anaActor);
    await loadVisibleGroups(null);
    await loadExpense(trip.marketId);
    expect(useAppStore.getState().expenseDetails[trip.marketId]?.expense.currentVersionNo).toBe(2);

    const retitled = bill({
      groupId: trip.groupId,
      title: "Mercado da padaria",
      payload: equalSplitPayload([bruno.id, ana.id], 2000),
    });
    const retitledAck = await brunoActor.editExpense({
      groupId: trip.groupId,
      expenseId: trip.marketId,
      expectedVersionNo: 2,
      header: { ...retitled.header, merchantName: "Padaria Real" },
      payload: retitled.payload,
    });
    await loadVisibleGroups(null);
    await vi.waitFor(
      () => expect(useAppStore.getState().expenseDetails[trip.marketId]?.expense.currentVersionNo).toBe(3),
      { timeout: 5000 },
    );
    const market = useAppStore.getState().expenseDetails[trip.marketId];
    expect(market?.versions).toHaveLength(3);
    expect(market?.versions.find(({ versionNo }) => versionNo === 3)).toMatchObject({
      title: "Mercado da padaria",
      merchantName: "Padaria Real",
      totalCents: 2000,
      authorId: bruno.id,
    });

    await Promise.all([loadExpense(trip.pizzaId), loadSettlement(trip.undoneId), loadSettlement(trip.keptId)]);
    const { expenseDetails, settlementDetails, expenseHealth } = useAppStore.getState();
    expect(expenseDetails[trip.pizzaId]?.expense).toMatchObject({
      status: "deleted",
      currentVersionNo: 2,
      deletedBy: bruno.id,
    });
    expect(settlementDetails[trip.undoneId]).toMatchObject({
      status: "voided",
      amountCents: 300,
      createdBy: carla.id,
      voidedBy: carla.id,
    });
    expect(settlementDetails[trip.keptId]).toMatchObject({ status: "confirmed", amountCents: 400, voidedBy: null });
    expect(expenseHealth[trip.marketId]).toMatchObject({ contentInconsistent: false, invalidLatest: false });

    await loadVisibleGroups(null);
    await loadActivity();
    expect(financialEvents(useAppStore.getState().activity.items, trip.groupId)[0]).toMatchObject({
      id: retitledAck.eventId,
      kind: "expense_edited",
      actorId: bruno.id,
      expenseTitle: "Mercado da padaria",
    });
  });

  it("lists each viewer's own personal bills and nothing else", async () => {
    const users = await createTestUsers(3);
    const [, bruno, carla] = users;
    const trip = await encryptedTrip(users);
    const [anaActor, brunoActor, carlaActor] = await Promise.all(users.map(createE2eeActor));
    await brunoActor.createExpense(
      bill({ groupId: trip.groupId, title: "Táxi", payload: equalSplitPayload([bruno.id, carla.id], 500) }),
    );

    await signIn(anaActor);
    await unlock(anaActor);
    await loadVisibleGroups(null);
    await loadMyExpenses();
    const anaMine = useAppStore.getState();
    expect(anaMine.myExpenses).toMatchObject({ cursor: null, complete: true, total: 3 });
    expect(anaMine.myExpenses.ids.map((id) => anaMine.expenses[id]?.title)).toEqual([
      "Pizza",
      "Mercado e padaria",
      "Jantar",
    ]);

    await resetSession();
    await signIn(carlaActor);
    await unlock(carlaActor);
    await loadVisibleGroups(null);
    await loadMyExpenses();
    const carlaMine = useAppStore.getState();
    expect(carlaMine.myExpenses).toMatchObject({ cursor: null, complete: true, total: 3 });
    expect(carlaMine.myExpenses.ids.map((id) => carlaMine.expenses[id]?.title)).toEqual(["Táxi", "Pizza", "Jantar"]);

    await resetSession();
    await signIn(brunoActor);
    await unlock(brunoActor);
    await loadVisibleGroups(null);
    await loadMyExpenses();
    const brunoMine = useAppStore.getState();
    expect(brunoMine.myExpenses).toMatchObject({ cursor: null, complete: true, total: 4 });
    expect(brunoMine.myExpenses.ids.map((id) => brunoMine.expenses[id]?.title)).toEqual([
      "Táxi",
      "Pizza",
      "Mercado e padaria",
      "Jantar",
    ]);
  });

  it("reports a locked ledger while keys are missing and keeps the last ready money until they arrive", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const lunch = await anaActor.createExpense(lunchExpense(groupId, [ana.id, bruno.id]));

    await signIn(brunoActor);
    await readGroup(groupId);
    expect(useAppStore.getState().ledgerRead[groupId]).toEqual({ kind: "locked", blockedAtSeq: lunch.ledgerVersion });
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual([]);
    await expect(requireReadyLedger(groupId)).rejects.toMatchObject({ code: "group_locked" });

    await unlock(brunoActor);
    await loadVisibleGroups(null);
    const ready = useAppStore.getState().groups[groupId];
    expect(useAppStore.getState().ledgerRead[groupId]).toEqual({ kind: "ready", lastSeq: lunch.ledgerVersion });
    expect(ready?.balances.find(({ participantId }) => participantId === bruno.id)?.netCents).toBe(-800);

    await requireGroupRotation(groupId);
    await anaActor.rotate(groupId);
    const coffee = await anaActor.createExpense(lunchExpense(groupId, [ana.id, bruno.id]));
    await readGroup(groupId);
    expect(useAppStore.getState().ledgerRead[groupId]).toEqual({ kind: "locked", blockedAtSeq: coffee.ledgerVersion });
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual(ready?.balances);

    await loadVisibleGroups(null);
    expect(useAppStore.getState().ledgerRead[groupId]).toEqual({ kind: "ready", lastSeq: coffee.ledgerVersion });
    expect(
      useAppStore.getState().groups[groupId]?.balances.find(({ participantId }) => participantId === bruno.id)
        ?.netCents,
    ).toBe(-1600);
  });
});
