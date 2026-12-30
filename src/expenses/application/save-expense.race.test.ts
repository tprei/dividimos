import {
  ME_ID,
  awaitProjectionRefreshes,
  bindServer,
  cleanupMutationRace,
  foldServer,
  headerFor,
  notified,
  payloadFor,
  resetMutationRace,
  seedServer,
  setupMutationRaceKeys,
  startSession,
  uuid,
} from "@/test/encrypted-mutations-race-test-support";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { balancesOf } from "@/ledger/domain/group-balances";
import { useAppStore } from "@/store/app-store";
import { createExpense, deleteExpense, editExpense, restoreExpense } from "./save-expense";
import { RequestError } from "@/shared/kernel/request-error";
import { optimisticLedgerState } from "@/ledger/application/pending-facts";
import { newDeleteIntent, newEditIntent, newRestoreIntent } from "@/ledger/application/write-intent";

let runSeq = 0;

function loseNextAppendAnswer(server: Parameters<typeof bindServer>[0]): void {
  let losing = true;
  bindServer(server, {
    actorId: ME_ID,
    onAnswer: (fn) => {
      if (fn !== "append_expense_version" || !losing) return;
      losing = false;
      throw new RequestError("network");
    },
  });
}

beforeAll(setupMutationRaceKeys);
beforeEach(resetMutationRace);
afterEach(cleanupMutationRace);

describe("encrypted mutations under interleaved responses", () => {
  it("refuses an edit sent against a pending optimistic version and lands it once that version confirms", async () => {
    runSeq += 1;
    const groupId = uuid(2, runSeq);
    const expenseId = uuid(3, runSeq);
    const server = await seedServer({ groupId, expenseId });
    await startSession(server);
    const held = Promise.withResolvers<void>();
    let holding = true;
    bindServer(server, {
      actorId: ME_ID,
      onRpc: async (fn) => {
        if (fn === "append_expense_version" && holding) {
          holding = false;
          await held.promise;
        }
      },
    });

    const pending = editExpense(
      newEditIntent({
        groupId,
        expenseId,
        expectedVersionNo: 1,
        header: headerFor(20_000),
        payload: payloadFor(20_000),
      }),
    );
    await vi.waitUntil(() => useAppStore.getState().expenses[expenseId]?.versionNo === 2);
    await expect(
      editExpense(
        newEditIntent({
          groupId,
          expenseId,
          expectedVersionNo: 2,
          header: headerFor(30_000),
          payload: payloadFor(30_000),
        }),
      ),
    ).rejects.toMatchObject({ code: "stale_version" });

    held.resolve();
    await expect(pending).resolves.toMatchObject({ versionNo: 2 });
    await expect(
      editExpense(
        newEditIntent({
          groupId,
          expenseId,
          expectedVersionNo: 2,
          header: headerFor(30_000),
          payload: payloadFor(30_000),
        }),
      ),
    ).resolves.toMatchObject({ versionNo: 3 });

    await awaitProjectionRefreshes();
    const expected = await foldServer(server);
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual(balancesOf(expected));
    expect(useAppStore.getState().expenses[expenseId]).toMatchObject({ versionNo: 3, totalCents: 30_000 });
    expect(optimisticLedgerState(expected)).toBe(expected);
  });

  it("binds an injected network failure to the edit that reaches the wire", async () => {
    runSeq += 1;
    const groupId = uuid(2, runSeq);
    const expenseId = uuid(3, runSeq);
    const server = await seedServer({ groupId, expenseId });
    await startSession(server);
    bindServer(server, { actorId: ME_ID });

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
    ).resolves.toMatchObject({ versionNo: 2 });

    server.rejectIds.add(`edit:${expenseId}:3`);
    await expect(
      editExpense(
        newEditIntent({
          groupId,
          expenseId,
          expectedVersionNo: 2,
          header: headerFor(30_000),
          payload: payloadFor(30_000),
        }),
      ),
    ).rejects.toMatchObject({ code: "network" });
    await expect(
      editExpense(
        newEditIntent({
          groupId,
          expenseId,
          expectedVersionNo: 2,
          header: headerFor(30_000),
          payload: payloadFor(30_000),
        }),
      ),
    ).resolves.toMatchObject({ versionNo: 3 });

    await awaitProjectionRefreshes();
    const expected = await foldServer(server);
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual(balancesOf(expected));
    expect(server.expenses.get(expenseId)?.versions).toHaveLength(3);
    expect(notified.every((id) => server.committedEvents.has(id))).toBe(true);
  });

  function edit(input: {
    groupId: string;
    expenseId: string;
    totalCents: number;
    guests?: { guestId: string; displayName: string }[];
  }) {
    const { groupId, expenseId, totalCents, guests = [] } = input;
    const payload = payloadFor(totalCents);
    return editExpense(
      newEditIntent({
        groupId,
        expenseId,
        expectedVersionNo: 1,
        header: headerFor(totalCents),
        payload: {
          ...payload,
          participants: [...payload.participants, ...guests.map((guest) => ({ kind: "guest" as const, ...guest }))],
          shares: [...payload.shares, ...guests.map(() => 0)],
        },
      }),
    );
  }

  it("stores a correction once when its own answer is lost too", async () => {
    runSeq += 1;
    const groupId = uuid(2, runSeq);
    const expenseId = uuid(3, runSeq);
    const server = await seedServer({ groupId, expenseId });
    await startSession(server);
    loseNextAppendAnswer(server);
    await expect(edit({ groupId, expenseId, totalCents: 23_418 })).rejects.toMatchObject({ code: "network" });
    loseNextAppendAnswer(server);
    await expect(edit({ groupId, expenseId, totalCents: 21_348 })).rejects.toMatchObject({ code: "network" });
    await awaitProjectionRefreshes();

    await expect(edit({ groupId, expenseId, totalCents: 21_348 })).resolves.toMatchObject({ versionNo: 3 });

    await awaitProjectionRefreshes();
    expect(server.expenses.get(expenseId)?.versions).toHaveLength(3);
    expect(useAppStore.getState().expenses[expenseId]).toMatchObject({ versionNo: 3, totalCents: 21_348 });
  });

  it("keeps a guest added in a save whose answer was lost as the same guest in the correction", async () => {
    runSeq += 1;
    const groupId = uuid(2, runSeq);
    const expenseId = uuid(3, runSeq);
    const server = await seedServer({ groupId, expenseId });
    await startSession(server);
    const ze = { guestId: uuid(7, 1), displayName: "Zé" };
    const bel = { guestId: uuid(7, 2), displayName: "Bel" };
    const ivo = { guestId: uuid(7, 3), displayName: "Ivo" };
    loseNextAppendAnswer(server);
    await expect(edit({ groupId, expenseId, totalCents: 23_418, guests: [ze, bel] })).rejects.toMatchObject({
      code: "network",
    });

    await expect(edit({ groupId, expenseId, totalCents: 21_348, guests: [bel, ze, ivo] })).resolves.toMatchObject({
      versionNo: 3,
    });

    const corrected = (await foldServer(server)).expenses.get(expenseId)?.current;
    expect(corrected?.money.participants.slice(2)).toEqual([
      { kind: "guest", guestId: uuid(7, 2), displayName: "Bel" },
      { kind: "guest", guestId: uuid(7, 1), displayName: "Zé" },
      { kind: "guest", guestId: uuid(7, 3), displayName: "Ivo" },
    ]);
  });

  it("does not put an older save that arrives late over the correction", async () => {
    runSeq += 1;
    const groupId = uuid(2, runSeq);
    const expenseId = uuid(3, runSeq);
    const server = await seedServer({ groupId, expenseId });
    await startSession(server);
    const slow = Promise.withResolvers<void>();
    const sent = Promise.withResolvers<void>();
    let holding = true;
    bindServer(server, {
      actorId: ME_ID,
      onRpc: async (fn) => {
        if (fn !== "append_expense_version" || !holding) return;
        holding = false;
        sent.resolve();
        await slow.promise;
      },
    });
    const older = edit({ groupId, expenseId, totalCents: 23_418 });
    await sent.promise;
    loseNextAppendAnswer(server);
    await expect(edit({ groupId, expenseId, totalCents: 21_348 })).rejects.toMatchObject({ code: "network" });

    slow.resolve();
    await expect(older).rejects.toMatchObject({ code: "stale_version" });

    await awaitProjectionRefreshes();
    expect(server.expenses.get(expenseId)?.versions).toHaveLength(2);
    expect(useAppStore.getState().expenses[expenseId]).toMatchObject({ versionNo: 2, totalCents: 21_348 });
  });

  it("removes only a refused create's overlay and keeps the confirmed expenses", async () => {
    runSeq += 1;
    const groupId = uuid(2, runSeq);
    const expenseId = uuid(3, runSeq);
    const draftId = uuid(5, runSeq);
    const server = await seedServer({ groupId, expenseId });
    await startSession(server);
    server.rejectIds.add(draftId);

    await expect(
      createExpense({ groupId, clientId: draftId, header: headerFor(20_000), payload: payloadFor(20_000) }),
    ).rejects.toMatchObject({ code: "network" });

    await awaitProjectionRefreshes();
    const expected = await foldServer(server);
    expect(useAppStore.getState().expenses[draftId]).toBeUndefined();
    expect(useAppStore.getState().expenses[expenseId]).toMatchObject({ versionNo: 1 });
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual(balancesOf(expected));
    expect(optimisticLedgerState(expected)).toBe(expected);
  });

  it("keeps a newer retry's overlay when an earlier attempt with the same client id is refused", async () => {
    runSeq += 1;
    const groupId = uuid(2, runSeq);
    const expenseId = uuid(3, runSeq);
    const draftId = uuid(5, runSeq);
    const server = await seedServer({ groupId, expenseId });
    await startSession(server);
    const firstHeld = Promise.withResolvers<void>();
    const secondHeld = Promise.withResolvers<void>();
    let attempts = 0;
    bindServer(server, {
      actorId: ME_ID,
      onRpc: async (fn) => {
        if (fn !== "append_expense_version") return;
        attempts += 1;
        if (attempts === 1) {
          await firstHeld.promise;
          throw new RequestError("network");
        }
        await secondHeld.promise;
      },
    });

    const first = createExpense({ groupId, clientId: draftId, header: headerFor(20_000), payload: payloadFor(20_000) });
    await vi.waitUntil(() => attempts === 1);
    const retry = createExpense({ groupId, clientId: draftId, header: headerFor(30_000), payload: payloadFor(30_000) });
    await vi.waitUntil(() => attempts === 2);

    firstHeld.resolve();
    await expect(first).rejects.toMatchObject({ code: "network" });
    await vi.waitUntil(() => useAppStore.getState().expenses[draftId]?.totalCents === 30_000);
    secondHeld.resolve();
    await expect(retry).resolves.toMatchObject({ versionNo: 1 });

    await awaitProjectionRefreshes();
    const expected = await foldServer(server);
    expect(useAppStore.getState().expenses[draftId]).toMatchObject({ versionNo: 1, totalCents: 30_000 });
    expect(optimisticLedgerState(expected)).toBe(expected);
  });

  it("keeps a projection published mid-flight when a refused create rolls back", async () => {
    runSeq += 1;
    const groupId = uuid(2, runSeq);
    const expenseId = uuid(3, runSeq);
    const draftId = uuid(5, runSeq);
    const peerId = uuid(6, runSeq);
    const server = await seedServer({ groupId, expenseId });
    await startSession(server);
    const held = Promise.withResolvers<void>();
    let holdNext = true;
    bindServer(server, {
      actorId: ME_ID,
      onRpc: async (fn) => {
        if (fn !== "append_expense_version" || !holdNext) return;
        holdNext = false;
        await held.promise;
        throw new RequestError("network");
      },
    });

    const refused = createExpense({
      groupId,
      clientId: draftId,
      header: headerFor(20_000),
      payload: payloadFor(20_000),
    });
    await vi.waitUntil(() => !holdNext);
    await expect(
      createExpense({ groupId, clientId: peerId, header: headerFor(40_000), payload: payloadFor(40_000) }),
    ).resolves.toMatchObject({ versionNo: 1 });
    await awaitProjectionRefreshes();

    held.resolve();
    await expect(refused).rejects.toMatchObject({ code: "network" });
    await awaitProjectionRefreshes();
    const expected = await foldServer(server);
    expect(useAppStore.getState().expenses[draftId]).toBeUndefined();
    expect(useAppStore.getState().expenses[peerId]).toMatchObject({ versionNo: 1, totalCents: 40_000 });
    expect(useAppStore.getState().expenses[expenseId]).toMatchObject({ versionNo: 1 });
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual(balancesOf(expected));
    expect(optimisticLedgerState(expected)).toBe(expected);
  });

  it("flips status and balances on delete and restore", async () => {
    runSeq += 1;
    const groupId = uuid(2, runSeq);
    const expenseId = uuid(3, runSeq);
    const server = await seedServer({ groupId, expenseId });
    await startSession(server);
    const confirmed = await foldServer(server);
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual(balancesOf(confirmed));

    await deleteExpense(newDeleteIntent({ groupId, expenseId }));
    await awaitProjectionRefreshes();
    expect(useAppStore.getState().expenses[expenseId]?.status).toBe("deleted");
    const deletedBalances = useAppStore.getState().groups[groupId]?.balances;
    expect(deletedBalances).toEqual(balancesOf(await foldServer(server)));
    expect(deletedBalances).not.toEqual(balancesOf(confirmed));

    await restoreExpense(newRestoreIntent({ groupId, expenseId }));
    await awaitProjectionRefreshes();
    expect(useAppStore.getState().expenses[expenseId]?.status).toBe("active");
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual(balancesOf(confirmed));
  });

  it("confirms a delete whose answer was lost without storing it twice", async () => {
    runSeq += 1;
    const groupId = uuid(2, runSeq);
    const expenseId = uuid(3, runSeq);
    const server = await seedServer({ groupId, expenseId });
    await startSession(server);
    const intent = newDeleteIntent({ groupId, expenseId });
    loseNextAppendAnswer(server);

    await expect(deleteExpense(intent)).rejects.toMatchObject({ code: "network" });
    await expect(deleteExpense(intent)).resolves.toMatchObject({ versionNo: 2 });

    await awaitProjectionRefreshes();
    expect(server.expenses.get(expenseId)?.versions.map(({ lifecycle }) => lifecycle)).toEqual(["active", "deleted"]);
    expect(useAppStore.getState().expenses[expenseId]?.status).toBe("deleted");
  });

  it("deletes again when the bill was restored after a delete whose answer was lost", async () => {
    runSeq += 1;
    const groupId = uuid(2, runSeq);
    const expenseId = uuid(3, runSeq);
    const server = await seedServer({ groupId, expenseId });
    await startSession(server);
    const intent = newDeleteIntent({ groupId, expenseId });
    loseNextAppendAnswer(server);

    await expect(deleteExpense(intent)).rejects.toMatchObject({ code: "network" });
    await restoreExpense(newRestoreIntent({ groupId, expenseId }));
    await expect(deleteExpense(intent)).resolves.toMatchObject({ versionNo: 4 });

    await awaitProjectionRefreshes();
    expect(server.expenses.get(expenseId)?.versions.map(({ lifecycle }) => lifecycle)).toEqual([
      "active",
      "deleted",
      "active",
      "deleted",
    ]);
    expect(useAppStore.getState().expenses[expenseId]?.status).toBe("deleted");
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual([]);
  });

  it("restores again when the bill was deleted after a restore whose answer was lost", async () => {
    runSeq += 1;
    const groupId = uuid(2, runSeq);
    const expenseId = uuid(3, runSeq);
    const server = await seedServer({ groupId, expenseId });
    await startSession(server);
    const balances = useAppStore.getState().groups[groupId]?.balances;
    await deleteExpense(newDeleteIntent({ groupId, expenseId }));
    const intent = newRestoreIntent({ groupId, expenseId });
    loseNextAppendAnswer(server);

    await expect(restoreExpense(intent)).rejects.toMatchObject({ code: "network" });
    await deleteExpense(newDeleteIntent({ groupId, expenseId }));
    await expect(restoreExpense(intent)).resolves.toMatchObject({ versionNo: 5 });

    await awaitProjectionRefreshes();
    expect(server.expenses.get(expenseId)?.versions.map(({ lifecycle }) => lifecycle)).toEqual([
      "active",
      "deleted",
      "active",
      "deleted",
      "active",
    ]);
    expect(useAppStore.getState().expenses[expenseId]?.status).toBe("active");
    expect(balances).not.toEqual([]);
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual(balances);
  });

  it("deletes a bill that was edited after a delete that never reached the server", async () => {
    runSeq += 1;
    const groupId = uuid(2, runSeq);
    const expenseId = uuid(3, runSeq);
    const server = await seedServer({ groupId, expenseId });
    await startSession(server);
    const intent = newDeleteIntent({ groupId, expenseId });
    server.rejectIds.add(`edit:${expenseId}:2`);

    await expect(deleteExpense(intent)).rejects.toMatchObject({ code: "network" });
    await edit({ groupId, expenseId, totalCents: 21_348 });
    await expect(deleteExpense(intent)).resolves.toMatchObject({ versionNo: 3 });

    await awaitProjectionRefreshes();
    expect(useAppStore.getState().expenses[expenseId]).toMatchObject({ status: "deleted", totalCents: 21_348 });
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual([]);
  });

  it("shows a pending delete as deleted with recomputed balances and attributes the confirmed delete to the viewer", async () => {
    runSeq += 1;
    const groupId = uuid(2, runSeq);
    const expenseId = uuid(3, runSeq);
    const server = await seedServer({ groupId, expenseId });
    await startSession(server);
    const held = Promise.withResolvers<void>();
    let holdNext = true;
    bindServer(server, {
      actorId: ME_ID,
      onRpc: async (fn) => {
        if (fn !== "append_expense_version" || !holdNext) return;
        holdNext = false;
        await held.promise;
      },
    });

    const pending = deleteExpense(newDeleteIntent({ groupId, expenseId }));
    await vi.waitUntil(() => useAppStore.getState().expenses[expenseId]?.status === "deleted");
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual(
      balancesOf(optimisticLedgerState(await foldServer(server))),
    );

    held.resolve();
    await expect(pending).resolves.toMatchObject({ versionNo: 2 });
    await awaitProjectionRefreshes();
    await vi.waitUntil(() => useAppStore.getState().expenseDetails[expenseId]?.expense.deletedBy === ME_ID);
    expect(useAppStore.getState().expenseDetails[expenseId]?.expense).toMatchObject({
      status: "deleted",
      deletedBy: ME_ID,
      deletedAt: expect.any(String),
    });
    const expected = await foldServer(server);
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual(balancesOf(expected));
    expect(optimisticLedgerState(expected)).toBe(expected);
  });

  it("restores the confirmed deletion when a refused restore rolls back, and leaves a survivor untouched", async () => {
    runSeq += 1;
    const groupId = uuid(2, runSeq);
    const expenseId = uuid(3, runSeq);
    const survivorId = uuid(5, runSeq);
    const server = await seedServer({ groupId, expenseId });
    await startSession(server);
    await deleteExpense(newDeleteIntent({ groupId, expenseId }));
    await awaitProjectionRefreshes();
    await vi.waitUntil(() => useAppStore.getState().expenseDetails[expenseId]?.expense.deletedBy === ME_ID);
    await createExpense({ groupId, clientId: survivorId, header: headerFor(40_000), payload: payloadFor(40_000) });
    await awaitProjectionRefreshes();
    const confirmedSummary = useAppStore.getState().expenses[expenseId];
    const confirmedDetail = useAppStore.getState().expenseDetails[expenseId];
    const confirmedBalances = useAppStore.getState().groups[groupId]?.balances;
    expect(confirmedBalances).toEqual(balancesOf(await foldServer(server)));

    const held = Promise.withResolvers<void>();
    let holdNext = true;
    bindServer(server, {
      actorId: ME_ID,
      onRpc: async (fn) => {
        if (fn !== "append_expense_version" || !holdNext) return;
        holdNext = false;
        await held.promise;
        throw new RequestError("network");
      },
    });

    const refused = restoreExpense(newRestoreIntent({ groupId, expenseId }));
    await vi.waitUntil(() => useAppStore.getState().expenses[expenseId]?.status === "active");
    expect(useAppStore.getState().groups[groupId]?.balances).not.toEqual(confirmedBalances);

    held.resolve();
    await expect(refused).rejects.toMatchObject({ code: "network" });
    await awaitProjectionRefreshes();
    const expected = await foldServer(server);
    expect(useAppStore.getState().expenses[expenseId]).toEqual(confirmedSummary);
    expect(useAppStore.getState().expenseDetails[expenseId]).toEqual(confirmedDetail);
    expect(useAppStore.getState().expenses[survivorId]).toMatchObject({ versionNo: 1, totalCents: 40_000 });
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual(balancesOf(expected));
    expect(optimisticLedgerState(expected)).toBe(expected);
  });
});
