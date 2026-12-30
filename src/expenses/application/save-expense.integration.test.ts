import "fake-indexeddb/auto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ValidationResult } from "@/shared/kernel/result";
import type { ExpenseFact } from "@/test/ledger-model";
import { createExpense, deleteExpense, editExpense, restoreExpense } from "@/expenses/application/save-expense";
import { readGroup } from "@/groups/application/read-group";
import { loadExpense } from "@/expenses/application/load-expenses";
import { newDeleteIntent, newEditIntent, newRestoreIntent } from "@/ledger/application/write-intent";
import { notify } from "@/notifications/application/announce-event";
import type * as MutationOutcome from "@/notifications/application/announce-event";
import { useAppStore } from "@/store/app-store";
import { dispatchInOrder, forceLockContentionRace } from "@/test/db-race-barrier";
import type { E2eeActor } from "@/test/e2ee-actor";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { createKeyedGroup, lunchExpense } from "@/test/e2ee-actor-fixtures";
import { enterBrowserAs } from "@/test/e2ee-browser";
import { createE2eeActor, createTestUsers, equalSplitPayload, withPg } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import type { Database } from "@/shared/backend/database";
import type { BalanceRow } from "@/ledger/domain/balances";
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

vi.mock("@/notifications/application/announce-event", async (importOriginal) => ({
  ...(await importOriginal<typeof MutationOutcome>()),
  notify: vi.fn(),
}));

async function signIn(actor: E2eeActor): Promise<void> {
  startNewSession();
  browser.client = actor.client;
  await enterBrowserAs(actor);
}

async function storedFacts(expenseId: string): Promise<{ versions: number[]; events: string[] }> {
  return withPg(async (db) => {
    const versions = await db.query<{ version_no: number }>(
      "SELECT version_no FROM public.ledger_expense_versions WHERE expense_id = $1 ORDER BY version_no",
      [expenseId],
    );
    const events = await db.query<{ kind: string }>(
      "SELECT kind::text FROM public.group_events WHERE ledger_expense_id = $1 ORDER BY id",
      [expenseId],
    );
    return { versions: versions.rows.map(({ version_no }) => version_no), events: events.rows.map(({ kind }) => kind) };
  });
}

async function storedEventIds(expenseId: string): Promise<number[]> {
  return withPg(async (db) => {
    const events = await db.query<{ id: string }>(
      "SELECT id FROM public.group_events WHERE ledger_expense_id = $1 ORDER BY id",
      [expenseId],
    );
    return events.rows.map(({ id }) => Number(id));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe.skipIf(!isIntegrationTestReady)("encrypted expense adapter", () => {
  it("lets two members create, edit, delete and restore one expense and agree on the balances", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const lunch = lunchExpense(groupId, [ana.id, bruno.id]);
    const expenseId = lunch.clientId;

    await signIn(anaActor);
    await readGroup(groupId);
    const created = await createExpense({ groupId, clientId: expenseId, header: lunch.header, payload: lunch.payload });
    await signIn(brunoActor);
    await readGroup(groupId);
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual(
      [
        { kind: "user", participantId: ana.id, netCents: 800 },
        { kind: "user", participantId: bruno.id, netCents: -800 },
      ].sort((a, b) => (a.participantId < b.participantId ? -1 : 1)),
    );
    const edited = await editExpense(
      newEditIntent({
        groupId,
        expenseId,
        expectedVersionNo: created.versionNo,
        header: { ...lunch.header, title: "Almoço e sobremesa", totalCents: 4200 },
        payload: equalSplitPayload([bruno.id, ana.id], 4200),
      }),
    );
    await Promise.all([readGroup(groupId), loadExpense(expenseId)]);
    await signIn(anaActor);
    await readGroup(groupId);
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual(
      [
        { kind: "user", participantId: bruno.id, netCents: 2100 },
        { kind: "user", participantId: ana.id, netCents: -2100 },
      ].sort((a, b) => (a.participantId < b.participantId ? -1 : 1)),
    );
    await loadExpense(expenseId);
    const deleted = await deleteExpense(newDeleteIntent({ groupId, expenseId }));
    await loadExpense(expenseId);
    expect(useAppStore.getState().expenseDetails[expenseId]?.expense).toMatchObject({
      status: "deleted",
      deletedBy: ana.id,
    });
    await readGroup(groupId);
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual([]);
    await signIn(brunoActor);
    const restored = await restoreExpense(newRestoreIntent({ groupId, expenseId }));
    await readGroup(groupId);

    const acks = [created, edited, deleted, restored];
    expect(
      acks.map(({ groupId: ackGroup, expenseId: ackExpense, versionNo }) => ({ ackGroup, ackExpense, versionNo })),
    ).toEqual([1, 2, 3, 4].map((versionNo) => ({ ackGroup: groupId, ackExpense: expenseId, versionNo })));
    const eventIds = await storedEventIds(expenseId);
    expect(eventIds).toHaveLength(4);
    expect(acks.map(({ eventId }) => eventId)).toEqual(eventIds);
    expect(vi.mocked(notify).mock.calls).toEqual([
      [eventIds[0], { groupId, kind: "expense_created" }],
      [eventIds[1], { groupId, kind: "expense_edited" }],
      [eventIds[2], { groupId, kind: "expense_deleted" }],
      [eventIds[3], { groupId, kind: "expense_restored" }],
    ]);
    expect(acks.every(({ eventId }) => eventId !== null)).toBe(true);
    const balances: BalanceRow[] = [
      { kind: "user", participantId: bruno.id, netCents: 2100 },
      { kind: "user", participantId: ana.id, netCents: -2100 },
    ];
    balances.sort((a, b) => (a.participantId < b.participantId ? -1 : 1));
    await expectActorsAgree([anaActor, brunoActor], groupId, {
      balances,
      pairwiseEdges: [{ fromKind: "user", fromId: ana.id, toId: bruno.id, amountCents: 2100 }],
    });
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual(balances);
    expect(useAppStore.getState().ledgerRead[groupId]).toEqual({ kind: "ready", lastSeq: restored.ledgerVersion });
  });

  it("surfaces a lost race as stale_version, drops its overlay and stores no second version", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const meal = lunchExpense(groupId, [ana.id, bruno.id]);
    await anaActor.createExpense(meal);
    const rival = await anaActor.prepareEdit({
      groupId,
      expenseId: meal.expenseId,
      expectedVersionNo: 1,
      header: { ...meal.header, totalCents: 3000 },
      payload: equalSplitPayload([ana.id, bruno.id], 3000),
    });
    await signIn(brunoActor);
    await readGroup(groupId);

    const databaseUrl = process.env.SUPABASE_DB_URL ?? "";
    const { result, contention } = await forceLockContentionRace(
      databaseUrl,
      {
        lockSql: "select id from public.groups where id = $1 for update",
        lockParams: [groupId],
        queryContains: ["append_expense_version"],
        expectedRacers: 2,
        expectedLockWaiters: 2,
      },
      () =>
        dispatchInOrder({
          databaseUrl,
          queryContains: "append_expense_version",
          first: () => rival.send(),
          second: () =>
            editExpense(
              newEditIntent({
                groupId,
                expenseId: meal.expenseId,
                expectedVersionNo: 1,
                header: { ...meal.header, totalCents: 2000 },
                payload: equalSplitPayload([bruno.id, ana.id], 2000),
              }),
            ),
        }),
    );

    expect(contention.observed).toBe(true);
    expect(result[0].status).toBe("fulfilled");
    expect(result[1]).toMatchObject({ status: "rejected", reason: { code: "stale_version" } });
    expect(await storedFacts(meal.expenseId)).toEqual({
      versions: [1, 2],
      events: ["expense_created", "expense_edited"],
    });
    expect(notify).not.toHaveBeenCalled();

    await readGroup(groupId);
    const won: ExpenseFact = {
      kind: "expense",
      expenseId: meal.expenseId,
      clientId: meal.clientId,
      status: "active",
      versionNo: 2,
      rows: [
        { participantId: ana.id, paidCents: 3000, shareCents: 1500 },
        { participantId: bruno.id, paidCents: 0, shareCents: 1500 },
      ],
    };
    const agreed = await expectActorsAgree([anaActor, brunoActor], groupId, [won]);
    const shown = useAppStore.getState().groups[groupId];
    expect(shown?.balances).toEqual(agreed.balances);
    expect(shown?.recentExpenses).toMatchObject([{ id: meal.expenseId, versionNo: 2, totalCents: 3000 }]);
  });
});
