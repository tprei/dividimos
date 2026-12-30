import {
  AT,
  ME_ID,
  OTHER_ID,
  SECOND_ID,
  awaitProjectionRefreshes,
  bindServer,
  cleanupMutationRace,
  resetMutationRace,
  sealPeerExpense,
  seedServer,
  setupMutationRaceKeys,
  startSession,
  uuid,
} from "@/test/encrypted-mutations-race-test-support";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { handleLedgerBroadcast } from "@/account/application/live-broadcasts";
import { loadExpense } from "@/expenses/application/load-expenses";
import { selectExpenseList } from "@/expenses/application/expense-rows";
import { selectMoneyRead } from "@/groups/application/money-read";
import { useAppStore } from "@/store/app-store";

const GROUP = uuid(2, 160);
const FIRST_BILL = uuid(3, 657);
const SECOND_BILL = uuid(3, 596);
const NEW_BILL = uuid(3, 597);

beforeAll(setupMutationRaceKeys);
beforeEach(resetMutationRace);
afterEach(cleanupMutationRace);

describe("a bill added while this phone is still reading the group's ledger", () => {
  it("counts it for someone who joined late and is opening an old bill", async () => {
    const server = await seedServer({ groupId: GROUP, expenseId: FIRST_BILL, memberIds: [OTHER_ID, SECOND_ID] });
    await sealPeerExpense({
      server,
      expenseId: SECOND_BILL,
      totalCents: 16_065,
      authorId: OTHER_ID,
      peerId: SECOND_ID,
    });
    server.lastSeq += 1;
    server.eventSeq += 1;
    server.facts.push({
      kind: "membership",
      seq: server.lastSeq,
      groupId: GROUP,
      userId: ME_ID,
      change: "accepted",
      createdAt: AT,
    });
    await startSession(server);
    expect(useAppStore.getState().groups[GROUP]?.balances).toEqual([
      { kind: "user", participantId: OTHER_ID, netCents: 13_032 },
      { kind: "user", participantId: SECOND_ID, netCents: -13_032 },
    ]);

    const answered = Promise.withResolvers<void>();
    const arrival = Promise.withResolvers<void>();
    const refreshing = Promise.withResolvers<void>();
    let ledgerAnswers = 0;
    let broadcast = false;
    bindServer(server, {
      onRpc: (fn) => {
        if (broadcast && fn === "get_group_ledger_metadata") refreshing.resolve();
      },
      deliverAfter: (fn) => {
        if (fn !== "get_ledger_since") return undefined;
        ledgerAnswers += 1;
        if (ledgerAnswers > 1) return undefined;
        answered.resolve();
        return arrival.promise;
      },
    });

    const opening = loadExpense(FIRST_BILL);
    await answered.promise;
    await sealPeerExpense({ server, expenseId: NEW_BILL, totalCents: 7_596, authorId: OTHER_ID, peerId: ME_ID });
    broadcast = true;
    handleLedgerBroadcast(GROUP, { group_id: GROUP, ledger_version: server.lastSeq, event_id: server.eventSeq });
    await refreshing.promise;
    arrival.resolve();
    await opening;
    await awaitProjectionRefreshes();

    const state = useAppStore.getState();
    expect(state.groups[GROUP]?.group.ledgerVersion).toBe(6);
    expect(selectMoneyRead(state, GROUP)).toBe("ready");
    expect(state.groups[GROUP]?.balances).toEqual([
      { kind: "user", participantId: ME_ID, netCents: -3_798 },
      { kind: "user", participantId: OTHER_ID, netCents: 16_830 },
      { kind: "user", participantId: SECOND_ID, netCents: -13_032 },
    ]);
    expect(selectExpenseList(state, GROUP).map(({ id }) => id)).toContain(NEW_BILL);
  });
});

describe("a bill recorded right after the invite of the newcomer it includes", () => {
  it("counts it when its broadcast lands after a read that saw its version but not its fact", async () => {
    const server = await seedServer({ groupId: GROUP, expenseId: FIRST_BILL });
    await startSession(server);
    expect(useAppStore.getState().groups[GROUP]?.balances).toEqual([
      { kind: "user", participantId: ME_ID, netCents: 5_000 },
      { kind: "user", participantId: OTHER_ID, netCents: -5_000 },
    ]);

    const ledgerAnswered = Promise.withResolvers<void>();
    const metadataArrives = Promise.withResolvers<void>();
    bindServer(server, {
      onRpc: (fn) => (fn === "get_group_ledger_metadata" ? metadataArrives.promise : undefined),
      onAnswer: (fn) => {
        if (fn === "get_ledger_since") ledgerAnswered.resolve();
      },
    });
    server.lastSeq += 1;
    server.eventSeq += 1;
    server.facts.push({
      kind: "membership",
      seq: server.lastSeq,
      groupId: GROUP,
      userId: SECOND_ID,
      change: "invited",
      createdAt: AT,
    });
    handleLedgerBroadcast(GROUP, { group_id: GROUP, ledger_version: 4, event_id: 4 });
    await ledgerAnswered.promise;
    await sealPeerExpense({ server, expenseId: NEW_BILL, totalCents: 5_109, authorId: OTHER_ID, peerId: SECOND_ID });
    metadataArrives.resolve();
    await awaitProjectionRefreshes();
    handleLedgerBroadcast(GROUP, { group_id: GROUP, ledger_version: 5, event_id: 5 });
    await awaitProjectionRefreshes();

    const state = useAppStore.getState();
    expect(selectMoneyRead(state, GROUP)).toBe("ready");
    expect(state.groups[GROUP]?.balances).toEqual([
      { kind: "user", participantId: ME_ID, netCents: 5_000 },
      { kind: "user", participantId: OTHER_ID, netCents: -2_446 },
      { kind: "user", participantId: SECOND_ID, netCents: -2_554 },
    ]);
    expect(selectExpenseList(state, GROUP).map(({ id }) => id)).toContain(NEW_BILL);
  });
});
