import {
  AT,
  ME,
  ME_ID,
  OTHER_ID,
  SECOND,
  SECOND_ID,
  awaitProjectionRefreshes,
  bindServer,
  cleanupMutationRace,
  foldServer,
  headerFor,
  notified,
  payloadFor,
  projectionRefresh,
  resetMutationRace,
  sealPeerExpense,
  sealPeerSettlement,
  seedServer,
  setupMutationRaceKeys,
  startSession,
  uuid,
} from "@/test/encrypted-mutations-race-test-support";
import fc from "fast-check";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { balancesOf } from "@/ledger/domain/group-balances";
import { settlementsOf } from "@/ledger/domain/ledger-views";
import { useAppStore } from "@/store/app-store";
import { propertyConfig } from "@/test/property";
import { rpc } from "@/shared/backend/rpc";
import { createExpense, deleteExpense, editExpense } from "@/expenses/application/save-expense";
import { readGroup } from "@/groups/application/read-group";
import { recordSettlement, voidSettlement } from "@/settlements/application/save-payment";
import { RequestError } from "@/shared/kernel/request-error";
import { readCachedLedger } from "@/ledger/infrastructure/ledger-cache";
import { optimisticLedgerState } from "@/ledger/application/pending-facts";
import { newDeleteIntent, newEditIntent, newVoidIntent } from "@/ledger/application/write-intent";

let runSeq = 0;

type Operation =
  | { kind: "create"; totalCents: number; reject: boolean }
  | { kind: "edit"; totalCents: number; stale: boolean }
  | { kind: "delete" }
  | { kind: "settle"; amountCents: number; reject: boolean }
  | { kind: "void"; reject: boolean }
  | { kind: "realtime"; totalCents: number };

const operation: fc.Arbitrary<Operation> = fc.oneof(
  fc.record({
    kind: fc.constant("create" as const),
    totalCents: fc.integer({ min: 2, max: 100_000 }),
    reject: fc.boolean(),
  }),
  fc.record({
    kind: fc.constant("edit" as const),
    totalCents: fc.integer({ min: 2, max: 100_000 }),
    stale: fc.boolean(),
  }),
  fc.record({ kind: fc.constant("delete" as const) }),
  fc.record({
    kind: fc.constant("settle" as const),
    amountCents: fc.integer({ min: 1, max: 5_000 }),
    reject: fc.boolean(),
  }),
  fc.record({ kind: fc.constant("void" as const), reject: fc.boolean() }),
  fc.record({ kind: fc.constant("realtime" as const), totalCents: fc.integer({ min: 2, max: 100_000 }) }),
);

beforeAll(setupMutationRaceKeys);
beforeEach(resetMutationRace);
afterEach(cleanupMutationRace);

describe("encrypted mutations under interleaved responses", () => {
  it("converges on the folded ledger across creates, edits, deletes, settlements, voids, rejections and realtime", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.scheduler(),
        fc.array(operation, { minLength: 2, maxLength: 5 }),
        async (scheduler, operations) => {
          runSeq += 1;
          notified.splice(0);
          projectionRefresh.mockClear();
          const groupId = uuid(2, runSeq);
          const expenseId = uuid(3, runSeq);
          const settlementId = uuid(4, runSeq);
          const server = await seedServer({ groupId, expenseId, settlementId });
          await startSession(server);
          bindServer(server, { scheduler });

          const inFlight = operations.map((next, index) => {
            const extraSeq = runSeq * 10 + index;
            switch (next.kind) {
              case "create": {
                const clientId = uuid(5, extraSeq);
                if (next.reject) server.rejectIds.add(clientId);
                return createExpense({
                  groupId,
                  clientId,
                  header: headerFor(next.totalCents),
                  payload: payloadFor(next.totalCents),
                }).catch(() => undefined);
              }
              case "edit": {
                const shown = useAppStore.getState().expenses[expenseId]?.versionNo ?? 1;
                return editExpense(
                  newEditIntent({
                    groupId,
                    expenseId,
                    expectedVersionNo: next.stale ? shown - 1 : shown,
                    header: headerFor(next.totalCents),
                    payload: payloadFor(next.totalCents),
                  }),
                ).catch(() => undefined);
              }
              case "delete":
                return deleteExpense(newDeleteIntent({ groupId, expenseId })).catch(() => undefined);
              case "settle": {
                const operationId = uuid(6, extraSeq);
                if (next.reject) server.rejectIds.add(operationId);
                return recordSettlement({
                  groupId,
                  operationId,
                  from: { kind: "user", id: OTHER_ID },
                  toUserId: ME_ID,
                  amountCents: next.amountCents,
                }).catch(() => undefined);
              }
              case "void":
                if (next.reject) server.rejectIds.add(`void:${settlementId}`);
                return voidSettlement(newVoidIntent({ groupId, settlementId })).catch(() => undefined);
              case "realtime":
                return scheduler.schedule(Promise.resolve()).then(async () => {
                  await sealPeerExpense({
                    server,
                    expenseId: uuid(7, extraSeq),
                    totalCents: next.totalCents,
                    authorId: OTHER_ID,
                  });
                  await readGroup(groupId).catch(() => undefined);
                });
            }
          });

          await scheduler.waitFor(Promise.all(inFlight));
          await scheduler.waitFor(awaitProjectionRefreshes());

          const expected = await foldServer(server);
          const stored = useAppStore.getState().groups[groupId];
          expect(stored?.balances).toEqual(balancesOf(expected));
          expect(stored?.balances.reduce((sum, row) => sum + row.netCents, 0)).toBe(0);
          expect(stored?.balances.every((row) => Number.isInteger(row.netCents) && row.netCents !== 0)).toBe(true);
          expect(stored?.settlements.map(({ id, amountCents }) => ({ id, amountCents }))).toEqual(
            settlementsOf(expected)
              .filter(({ status }) => status === "confirmed")
              .map(({ id, amountCents }) => ({ id, amountCents })),
          );
          expect(useAppStore.getState().ledgerRead[groupId]).toEqual({ kind: "ready", lastSeq: expected.lastSeq });
          expect(optimisticLedgerState(expected)).toBe(expected);
          expect(notified.every((id) => server.committedEvents.has(id))).toBe(true);
        },
      ),
      propertyConfig(60),
    );
  });

  it("retains an overpay settlement after an accepted ack, rolls back its overlay and reports fact_rejected", async () => {
    runSeq += 1;
    const groupId = uuid(2, runSeq);
    const expenseId = uuid(3, runSeq);
    const rivalId = uuid(4, runSeq);
    const server = await seedServer({ groupId, expenseId });
    await startSession(server);
    let injected = false;
    bindServer(server, {
      onRpc: async (fn) => {
        if (fn === "append_settlement" && !injected) {
          injected = true;
          await sealPeerSettlement({ server, settlementId: rivalId, amountCents: 5_000, authorId: OTHER_ID });
        }
      },
    });

    const operationId = uuid(6, runSeq);
    await expect(
      recordSettlement({
        groupId,
        operationId,
        from: { kind: "user", id: OTHER_ID },
        toUserId: ME_ID,
        amountCents: 5_000,
      }),
    ).rejects.toMatchObject({ code: "fact_rejected", cause: "settlement_overpay" });
    await awaitProjectionRefreshes();

    const cached = await readCachedLedger(groupId);
    expect(cached?.state.settlements.get(operationId)).toMatchObject({ valid: false, reason: "settlement_overpay" });
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual([]);
    expect(useAppStore.getState().groups[groupId]?.settlements.map(({ id }) => id)).toEqual([rivalId]);
    expect(notified).toEqual([]);
  });

  it("retains an invalid expense edit after an accepted ack, rolls back its overlay and reports fact_rejected", async () => {
    runSeq += 1;
    const groupId = uuid(2, runSeq);
    const expenseId = uuid(3, runSeq);
    const server = await seedServer({ groupId, expenseId });
    await startSession(server);
    let departed = false;
    bindServer(server, {
      onRpc: (fn) => {
        if (fn === "append_expense_version" && !departed) {
          departed = true;
          server.facts.push({
            kind: "membership",
            seq: (server.lastSeq += 1),
            groupId,
            userId: OTHER_ID,
            change: "departed",
            createdAt: AT,
          });
        }
      },
    });

    await expect(
      editExpense(
        newEditIntent({
          groupId,
          expenseId,
          expectedVersionNo: 1,
          header: headerFor(20_000),
          payload: payloadFor(20_000),
        }),
      ),
    ).rejects.toMatchObject({ code: "fact_rejected", cause: "departed_member_net_change" });
    await awaitProjectionRefreshes();

    const cached = await readCachedLedger(groupId);
    expect(cached?.state.expenses.get(expenseId)?.versions).toMatchObject([
      { versionNo: 1, valid: true, reason: null },
      { versionNo: 2, valid: false, reason: "departed_member_net_change" },
    ]);
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual(balancesOf(await foldServer(server)));
    expect(useAppStore.getState().expenseHealth[expenseId]?.invalidLatest).toBe(true);
    expect(notified).toEqual([]);
  });

  it("isolates a second auth generation from pending overlays and delayed reads of an earlier session", async () => {
    runSeq += 1;
    const groupA = uuid(2, runSeq * 2);
    const groupB = uuid(2, runSeq * 2 + 1);
    const serverA = await seedServer({ groupId: groupA, expenseId: uuid(3, runSeq * 2) });
    const serverB = await seedServer({
      groupId: groupB,
      expenseId: uuid(3, runSeq * 2 + 1),
      memberIds: [SECOND_ID, ME_ID],
    });
    await startSession(serverA, ME);

    const delayedAppend = Promise.withResolvers<void>();
    const delayedRead = Promise.withResolvers<void>();
    const appendReached = Promise.withResolvers<void>();
    const readReached = Promise.withResolvers<void>();
    let holdingAppend = false;
    bindServer(serverA, {
      onRpc: async (fn) => {
        if (fn === "append_settlement") {
          holdingAppend = true;
          appendReached.resolve();
          await delayedAppend.promise;
        }
        if (fn === "get_ledger_since" && holdingAppend) {
          readReached.resolve();
          await delayedRead.promise;
        }
      },
    });

    const staleWrite = recordSettlement({
      groupId: groupA,
      operationId: uuid(6, runSeq),
      from: { kind: "user", id: OTHER_ID },
      toUserId: ME_ID,
      amountCents: 1_000,
    });
    await appendReached.promise;
    const staleRefresh = readGroup(groupA);
    await readReached.promise;

    await startSession(serverB, SECOND);
    const secondSnapshot = useAppStore.getState().groups[groupB];
    delayedAppend.resolve();
    delayedRead.resolve();

    await expect(staleWrite).rejects.toMatchObject({ code: "unauthenticated" });
    await staleRefresh.catch(() => undefined);
    expect(useAppStore.getState().me?.id).toBe(SECOND_ID);
    expect(useAppStore.getState().groups[groupA]).toBeUndefined();
    expect(useAppStore.getState().groups[groupB]).toEqual(secondSnapshot);
    expect(notified).toEqual([]);
  });

  it("keeps a failed write's reconcile retries in the session that started them", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    runSeq += 1;
    const groupId = uuid(2, runSeq);
    const expenseId = uuid(3, runSeq);
    const server = await seedServer({ groupId, expenseId, memberIds: [ME_ID, SECOND_ID] });
    await startSession(server, ME);

    let reconcileReads = 0;
    bindServer(server, {
      actorId: ME_ID,
      onRpc: (fn) => {
        if (fn === "get_group_ledger_metadata") {
          reconcileReads += 1;
          throw new RequestError("network");
        }
      },
    });
    const operationId = uuid(6, runSeq);
    server.rejectIds.add(operationId);
    await expect(
      recordSettlement({
        groupId,
        operationId,
        from: { kind: "user", id: SECOND_ID },
        toUserId: ME_ID,
        amountCents: 1_000,
      }),
    ).rejects.toMatchObject({ code: "network" });
    expect(reconcileReads).toBe(1);

    await startSession(server, SECOND);
    const loadedBySecond = useAppStore.getState().groups[groupId];
    expect(loadedBySecond?.balances).toEqual(balancesOf(await foldServer(server)));
    vi.mocked(rpc).mockClear();

    await vi.advanceTimersByTimeAsync(60_000);
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);
    expect(useAppStore.getState().groups[groupId]).toBe(loadedBySecond);
  });
});
