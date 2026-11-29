import "fake-indexeddb/auto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ValidationResult } from "@/lib/expense-money";
import { decodeGroupOverviewV2 } from "@/lib/ledger/decode-group-overview";
import type { ExpenseFact } from "@/lib/ledger/model";
import { createExpense, deleteExpense, editExpense, restoreExpense } from "@/lib/sync/encrypted-expense-mutations";
import { refreshLedgerExpense, refreshLedgerProjection } from "@/lib/sync/encrypted-ledger-refresh";
import { notify } from "@/lib/sync/mutations";
import type * as Mutations from "@/lib/sync/mutations";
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
import type { BalanceRow, WireIssue } from "@/types/ledger";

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

vi.mock("@/lib/sync/mutations", async (importOriginal) => ({ ...(await importOriginal<typeof Mutations>()), notify: vi.fn() }));

async function signIn(actor: E2eeActor): Promise<void> {
  browser.auth += 1;
  browser.client = actor.client;
  await enterBrowserAs(actor);
}

async function plaintextBalances(ana: TestUser, bruno: TestUser): Promise<BalanceRow[]> {
  const groupId = await createAcceptedGroupBySql(ana, [bruno]);
  const ok = ({ error }: { error: { message: string } | null }) => expect(error).toBeNull();
  const lunch = await createPlaintextExpense(ana, {
    groupId, title: "Almoço", occurredOn: "2026-11-26", totalCents: 1600, payload: equalSplitPayload([ana.id, bruno.id], 1600),
  });
  ok(await authenticateAs(bruno).rpc("edit_expense", {
    p_expense_id: lunch.expenseId, p_expected_version_no: lunch.versionNo, p_occurred_on: "2026-11-26",
    p_title: "Almoço e sobremesa", p_merchant_name: "", p_expense_type: "single_amount", p_total_cents: 4200,
    p_service_fee_bps: 0, p_fixed_fee_cents: 0,
    p_payload: equalSplitPayload([bruno.id, ana.id], 4200),
  }));
  ok(await authenticateAs(ana).rpc("delete_expense", { p_expense_id: lunch.expenseId }));
  ok(await authenticateAs(bruno).rpc("restore_expense", { p_expense_id: lunch.expenseId }));
  const overview = actorRpcValue(await authenticateAs(ana).rpc("get_group_overview_v2", { p_group_id: groupId }), decodeGroupOverviewV2);
  return overview.balances;
}

async function storedFacts(expenseId: string): Promise<{ versions: number[]; events: string[] }> {
  return withPg(async (db) => {
    const versions = await db.query<{ version_no: number }>(
      "SELECT version_no FROM public.ledger_expense_versions WHERE expense_id = $1 ORDER BY version_no", [expenseId]);
    const events = await db.query<{ kind: string }>(
      "SELECT kind::text FROM public.group_events WHERE ledger_expense_id = $1 ORDER BY id", [expenseId]);
    return { versions: versions.rows.map(({ version_no }) => version_no), events: events.rows.map(({ kind }) => kind) };
  });
}

async function appendsQueued(count: number): Promise<void> {
  await withPg(async (db) => {
    for (let poll = 0; poll < 2000; poll += 1) {
      const { rows } = await db.query<{ waiting: number }>(
        `SELECT count(*)::int AS waiting FROM pg_stat_activity
          WHERE state = 'active' AND wait_event_type = 'Lock' AND query ILIKE '%append_expense_version%'`);
      if ((rows[0]?.waiting ?? 0) >= count) return;
    }
    throw new Error("the rival append never queued on the group lock");
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe.skipIf(!isIntegrationTestReady)("encrypted expense adapter", () => {
  it("lets two members create, edit, delete and restore one expense and agree with the plaintext path", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const lunch = lunchExpense(groupId, [ana.id, bruno.id]);
    const expenseId = lunch.clientId;

    await signIn(anaActor);
    await refreshLedgerProjection(groupId);
    const created = await createExpense({ groupId, clientId: expenseId, header: lunch.header, payload: lunch.payload });
    await signIn(brunoActor);
    await refreshLedgerProjection(groupId);
    const edited = await editExpense({
      expenseId, expectedVersionNo: created.versionNo, header: { ...lunch.header, title: "Almoço e sobremesa", totalCents: 4200 },
      payload: equalSplitPayload([bruno.id, ana.id], 4200),
    });
    await signIn(anaActor);
    await refreshLedgerProjection(groupId);
    await refreshLedgerExpense(expenseId);
    const deleted = await deleteExpense(expenseId);
    await refreshLedgerExpense(expenseId);
    expect(useAppStore.getState().expenseDetails[expenseId]?.expense).toMatchObject({ status: "deleted", deletedBy: ana.id });
    await signIn(brunoActor);
    const restored = await restoreExpense(expenseId);
    await refreshLedgerProjection(groupId);

    const acks = [created, edited, deleted, restored];
    expect(acks.map(({ groupId: ackGroup, expenseId: ackExpense, versionNo }) => ({ ackGroup, ackExpense, versionNo })))
      .toEqual([1, 2, 3, 4].map((versionNo) => ({ ackGroup: groupId, ackExpense: expenseId, versionNo })));
    expect(vi.mocked(notify).mock.calls).toEqual(acks.map(({ eventId }) => [eventId]));
    expect(acks.every(({ eventId }) => eventId !== null)).toBe(true);
    const plaintext = await plaintextBalances(ana, bruno);
    expect(plaintext).toHaveLength(2);
    const agreed = await expectActorsAgree([anaActor, brunoActor], groupId);
    expect(agreed.balances).toEqual(plaintext);
    expect(useAppStore.getState().groups[groupId]?.balances).toEqual(plaintext);
    expect(useAppStore.getState().ledgerRead[groupId]).toEqual({ kind: "ready", lastSeq: restored.ledgerVersion });
  });

  it("surfaces a lost race as stale_version, drops its overlay and stores no second version", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const meal = lunchExpense(groupId, [ana.id, bruno.id]);
    await anaActor.createExpense(meal);
    const rival = await anaActor.prepareEdit({
      groupId, expenseId: meal.expenseId, expectedVersionNo: 1, header: { ...meal.header, totalCents: 3000 },
      payload: equalSplitPayload([ana.id, bruno.id], 3000),
    });
    await signIn(brunoActor);
    await refreshLedgerProjection(groupId);

    const { result, contention } = await forceLockContentionRace(
      process.env.SUPABASE_DB_URL ?? "",
      {
        lockSql: "select id from public.groups where id = $1 for update", lockParams: [groupId],
        queryContains: ["append_expense_version"], expectedRacers: 2,
      },
      async () => {
        const first = rival.send();
        await appendsQueued(1);
        const second = editExpense({
          expenseId: meal.expenseId, expectedVersionNo: 1, header: { ...meal.header, totalCents: 2000 },
          payload: equalSplitPayload([bruno.id, ana.id], 2000),
        });
        return Promise.allSettled([first, second]);
      },
    );

    expect(contention.observed).toBe(true);
    expect(result[0].status).toBe("fulfilled");
    expect(result[1]).toMatchObject({ status: "rejected", reason: { code: "stale_version" } });
    expect(await storedFacts(meal.expenseId)).toEqual({ versions: [1, 2], events: ["expense_created", "expense_edited"] });
    expect(notify).not.toHaveBeenCalled();

    await refreshLedgerProjection(groupId);
    const won: ExpenseFact = {
      kind: "expense", expenseId: meal.expenseId, clientId: meal.clientId, status: "active", versionNo: 2, rows: [
        { participantId: ana.id, paidCents: 3000, shareCents: 1500 }, { participantId: bruno.id, paidCents: 0, shareCents: 1500 },
      ],
    };
    const agreed = await expectActorsAgree([anaActor, brunoActor], groupId, [won]);
    const shown = useAppStore.getState().groups[groupId];
    expect(shown?.balances).toEqual(agreed.balances);
    expect(shown?.recentExpenses).toMatchObject([{ id: meal.expenseId, versionNo: 2, totalCents: 3000 }]);
  });
});
