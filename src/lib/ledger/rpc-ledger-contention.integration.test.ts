import { beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Client } from "pg";
import type { ExpenseFact } from "@/lib/ledger/model";
import type { AppendExpenseEditInput, AppendNewExpenseInput } from "@/lib/sync/ledger-write";
import { forceLockContentionRace } from "@/test/db-race-barrier";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { createKeyedGroup, lunchExpense } from "@/test/e2ee-actor-fixtures";
import {
  authenticateAs,
  createE2eeActor,
  createTestUsers,
  equalSplitPayload,
  resetRateLimit,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import type { ExpensePayload } from "@/types/ledger";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { randomBytes, randomUUID } from "node:crypto";

const LOCK_GROUP_SQL = "select id from public.groups where id = $1 for update";

/** A Postgres-level failure reaching the client is a bug, never an outcome. */
const LEAKED_INTERNALS = /40001|40P01|deadlock|could not serialize|current transaction is aborted/i;

/**
 * Subscribes a postgrest-js builder exactly once, because every `.then` on a
 * builder re-executes the request: the returned promise is both the send
 * trigger and the single observable result.
 */
async function dispatchSettled(
  call: PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<Settled> {
  try {
    const value = await call;
    return { ok: value.error === null, value: value.data, message: value.error?.message ?? "" };
  } catch (reason) {
    return { ok: false, value: null, message: String(reason) };
  }
}

interface Settled {
  ok: boolean;
  value: unknown;
  message: string;
}

function summarize(
  results: PromiseSettledResult<{ data: unknown; error: { message: string } | null }>[],
): Settled[] {
  return results.map((result) => {
    if (result.status === "rejected") {
      return { ok: false, value: null, message: String(result.reason) };
    }
    return {
      ok: result.value.error === null,
      value: result.value.data,
      message: result.value.error?.message ?? "",
    };
  });
}

function expectNoLeakedInternals(outcomes: readonly Settled[]): void {
  for (const outcome of outcomes) {
    expect(outcome.message).not.toMatch(LEAKED_INTERNALS);
  }
}

const hex = (bytes: number) => `\\x${randomBytes(bytes).toString("hex")}`;
const ZERO_PREV_HASH = "\\x" + "00".repeat(32);

describe.skipIf(!isIntegrationTestReady)("encrypted ledger RPCs under forced lock contention", () => {
  let alice: TestUser;
  let bruno: TestUser;
  let aliceClient: SupabaseClient;
  let brunoClient: SupabaseClient;
  let databaseUrl = "";

  async function rpcOk<T>(
    client: SupabaseClient,
    fn: string,
    args: Record<string, unknown>,
  ): Promise<T> {
    const { data, error } = (await client.rpc(fn, args)) as { data: T | null; error: { message: string } | null };
    if (error) throw new Error(`${fn} failed: ${error.message}`);
    return data as T;
  }

  beforeAll(async () => {
    [alice, bruno] = await createTestUsers(2);
    aliceClient = authenticateAs(alice);
    brunoClient = authenticateAs(bruno);
    databaseUrl = process.env.SUPABASE_DB_URL ?? "";
    if (!databaseUrl) throw new Error("SUPABASE_DB_URL is required for contention tests");
    await Promise.all(
      [alice, bruno].map((user) => resetRateLimit("account_keys.register", user.id)),
    );
    for (const user of [alice, bruno]) {
      await rpcOk(authenticateAs(user), "register_account_keys", {
        p_identity_public_key: hex(32),
        p_encryption_public_key: hex(32),
        p_endorsement: null,
        p_device_label: "Celular do teste",
      });
    }
  });

  /** Accepted group, actors registered at generation 1, keyring at epoch 1. */
  async function setupEncryptedGroup(): Promise<string> {
    const groupId = await withPg(async (db) =>
      (
        await db.query<{ id: string }>(
          `with new_group as (
             insert into public.groups (kind, name, creator_id)
             values ('group', 'Grupo disputa', $1)
             returning id
           ), inserted as (
             insert into public.group_members (group_id, user_id, status, accepted_at)
             select id, u, 'accepted', now()
             from new_group cross join unnest(array[$1::uuid, $2::uuid]) as u
             returning group_id
           )
           select group_id as id from inserted limit 1`,
          [alice.id, bruno.id],
        )
      ).rows[0].id,
    );
    await rpcOk(aliceClient, "initialize_group_keyring", {
      p_group_id: groupId,
      p_wraps: [alice, bruno].map((member) => ({
        epoch: 1,
        recipientId: member.id,
        recipientGeneration: 1,
        sealed: hex(48),
      })),
    });
    return groupId;
  }

  function appendV1Args(
    groupId: string,
    input: { expenseId?: string; clientId?: string; versionHash?: string; moneyCt?: string; receiptDigest?: string } = {},
  ): Record<string, unknown> {
    return {
      p_group_id: groupId,
      p_expense_id: input.expenseId ?? randomUUID(),
      p_client_id: input.clientId ?? randomUUID(),
      p_version_no: 1,
      p_expected_version_no: null,
      p_epoch: 1,
      p_author_generation: 1,
      p_schema_version: 1,
      p_lifecycle: "active",
      p_participant_user_ids: [alice.id, bruno.id].sort(),
      p_money_ct: input.moneyCt ?? hex(64),
      p_content_ct: hex(128),
      p_prev_hash: ZERO_PREV_HASH,
      p_signature: hex(64),
      p_version_hash: input.versionHash ?? hex(32),
      p_receipt_digest: input.receiptDigest ?? null,
      p_guest_ids: [],
    };
  }

  function appendNextArgs(
    groupId: string,
    expenseId: string,
    input: { versionHash?: string; moneyCt?: string; lifecycle?: "active" | "deleted"; versionNo?: number; expected?: number } = {},
  ): Record<string, unknown> {
    const expected = input.expected ?? 1;
    return {
      p_group_id: groupId,
      p_expense_id: expenseId,
      p_client_id: randomUUID(),
      p_version_no: input.versionNo ?? expected + 1,
      p_expected_version_no: expected,
      p_epoch: 1,
      p_author_generation: 1,
      p_schema_version: 1,
      p_lifecycle: input.lifecycle ?? "active",
      p_participant_user_ids: [alice.id, bruno.id].sort(),
      p_money_ct: input.moneyCt ?? hex(64),
      p_content_ct: hex(128),
      p_prev_hash: ZERO_PREV_HASH,
      p_signature: hex(64),
      p_version_hash: input.versionHash ?? hex(32),
      p_receipt_digest: null,
      p_guest_ids: [],
    };
  }

  function settlementArgs(
    groupId: string,
    input: { operationId?: string; settlementId?: string } = {},
  ): Record<string, unknown> {
    return {
      p_group_id: groupId,
      p_settlement_id: input.settlementId ?? randomUUID(),
      p_operation_id: input.operationId ?? randomUUID(),
      p_from_kind: "user",
      p_from_id: bruno.id,
      p_to_user_id: alice.id,
      p_epoch: 1,
      p_author_generation: 1,
      p_schema_version: 1,
      p_money_ct: hex(32),
      p_signature: hex(64),
    };
  }

  async function seedExpense(groupId: string): Promise<string> {
    const created = await rpcOk<{ expenseId: string }>(
      aliceClient,
      "append_expense_version",
      appendV1Args(groupId),
    );
    return created.expenseId;
  }

  async function expenseState(expenseId: string): Promise<{ versionNo: number; versionCount: number }> {
    return withPg(async (db) => {
      const expense = await db.query<{ current_version_no: number }>(
        "select current_version_no from public.ledger_expenses where id = $1",
        [expenseId],
      );
      const versions = await db.query<{ count: string }>(
        "select count(*) as count from public.ledger_expense_versions where expense_id = $1",
        [expenseId],
      );
      return {
        versionNo: expense.rows[0]?.current_version_no ?? 0,
        versionCount: Number(versions.rows[0].count),
      };
    });
  }

  it("lets exactly one of two same-version encrypted edits win", async () => {
    const groupId = await setupEncryptedGroup();
    const expenseId = await seedExpense(groupId);

    const { result, contention } = await forceLockContentionRace(
      databaseUrl,
      {
        lockSql: LOCK_GROUP_SQL,
        lockParams: [groupId],
        queryContains: ["append_expense_version"],
        expectedRacers: 2,
      },
      () =>
        Promise.allSettled([
          aliceClient.rpc("append_expense_version", appendNextArgs(groupId, expenseId, { versionHash: hex(32), moneyCt: hex(64) })),
          brunoClient.rpc("append_expense_version", appendNextArgs(groupId, expenseId, { versionHash: hex(32), moneyCt: hex(48) })),
        ]),
    );

    expect(contention.observed).toBe(true);
    const outcomes = summarize(result);
    expectNoLeakedInternals(outcomes);
    expect(outcomes.filter((outcome) => outcome.ok)).toHaveLength(1);
    expect(outcomes.find((outcome) => !outcome.ok)?.message).toBe("stale_version");

    const state = await expenseState(expenseId);
    expect(state.versionNo).toBe(2);
    expect(state.versionCount).toBe(2);
  });

  it("resolves a same-client-id create race into one expense and one rejection", async () => {
    const groupId = await setupEncryptedGroup();
    const expenseId = randomUUID();
    const clientId = randomUUID();

    const { result, contention } = await forceLockContentionRace(
      databaseUrl,
      {
        lockSql: LOCK_GROUP_SQL,
        lockParams: [groupId],
        queryContains: ["append_expense_version"],
        expectedRacers: 2,
      },
      () =>
        Promise.allSettled([
          aliceClient.rpc("append_expense_version", appendV1Args(groupId, { expenseId, clientId, versionHash: hex(32) })),
          brunoClient.rpc("append_expense_version", appendV1Args(groupId, { expenseId, clientId, versionHash: hex(32), moneyCt: hex(48) })),
        ]),
    );

    expect(contention.observed).toBe(true);
    const outcomes = summarize(result);
    expectNoLeakedInternals(outcomes);
    expect(outcomes.filter((outcome) => outcome.ok)).toHaveLength(1);
    expect(outcomes.find((outcome) => !outcome.ok)?.message).toBe("invalid_argument");

    const state = await withPg(async (db) => {
      const expenses = await db.query<{ count: string }>(
        "select count(*) as count from public.ledger_expenses where client_id = $1 and group_id = $2",
        [clientId, groupId],
      );
      const versions = await db.query<{ count: string }>(
        "select count(*) as count from public.ledger_expense_versions where expense_id = $1",
        [expenseId],
      );
      return { expenses: Number(expenses.rows[0].count), versions: Number(versions.rows[0].count) };
    });
    expect(state.expenses).toBe(1);
    expect(state.versions).toBe(1);
  });

  it("resolves a same-operation-id settlement race into one row and one rejection", async () => {
    const groupId = await setupEncryptedGroup();
    const sharedArgs = settlementArgs(groupId);

    const { result, contention } = await forceLockContentionRace(
      databaseUrl,
      {
        lockSql: LOCK_GROUP_SQL,
        lockParams: [groupId],
        queryContains: ["append_settlement"],
        expectedRacers: 2,
      },
      () =>
        Promise.allSettled([
          brunoClient.rpc("append_settlement", sharedArgs),
          aliceClient.rpc("append_settlement", sharedArgs),
        ]),
    );

    expect(contention.observed).toBe(true);
    const outcomes = summarize(result);
    expectNoLeakedInternals(outcomes);
    expect(outcomes.filter((outcome) => outcome.ok)).toHaveLength(1);
    expect(outcomes.find((outcome) => !outcome.ok)?.message).toBe("invalid_argument");

    const state = await withPg(async (db) => {
      const settlements = await db.query<{ count: string }>(
        "select count(*) as count from public.ledger_settlements where operation_id = $1",
        [sharedArgs.p_operation_id as string],
      );
      return Number(settlements.rows[0].count);
    });
    expect(state).toBe(1);
  });

  it("resolves an edit racing a delete into one of two consistent end states", async () => {
    const groupId = await setupEncryptedGroup();
    const expenseId = await seedExpense(groupId);

    const { result, contention } = await forceLockContentionRace(
      databaseUrl,
      {
        lockSql: LOCK_GROUP_SQL,
        lockParams: [groupId],
        queryContains: ["append_expense_version"],
        expectedRacers: 2,
      },
      () =>
        Promise.allSettled([
          aliceClient.rpc("append_expense_version", appendNextArgs(groupId, expenseId, { versionHash: hex(32), lifecycle: "active" })),
          brunoClient.rpc("append_expense_version", appendNextArgs(groupId, expenseId, { versionHash: hex(32), lifecycle: "deleted" })),
        ]),
    );

    expect(contention.observed).toBe(true);
    const [edit, remove] = summarize(result);
    expectNoLeakedInternals([edit, remove]);
    expect(edit.ok).not.toBe(remove.ok);
    expect(edit.ok ? remove.message : edit.message).toBe("stale_version");

    const state = await withPg(async (db) => {
      const expense = await db.query<{ status: string; current_version_no: number }>(
        "select status::text as status, current_version_no from public.ledger_expenses where id = $1",
        [expenseId],
      );
      const versions = await db.query<{ count: string }>(
        "select count(*) as count from public.ledger_expense_versions where expense_id = $1",
        [expenseId],
      );
      return {
        status: expense.rows[0].status,
        versionNo: expense.rows[0].current_version_no,
        versionCount: Number(versions.rows[0].count),
      };
    });
    expect(state.versionNo).toBe(2);
    expect(state.versionCount).toBe(2);
    expect(state.status).toBe(edit.ok ? "active" : "deleted");
  });

  it("keeps a settlement racing the delete of the expense behind the debt consistent", async () => {
    const groupId = await setupEncryptedGroup();
    const expenseId = await seedExpense(groupId);

    const { result, contention } = await forceLockContentionRace(
      databaseUrl,
      {
        lockSql: LOCK_GROUP_SQL,
        lockParams: [groupId],
        queryContains: ["append_settlement", "append_expense_version"],
        expectedRacers: 2,
      },
      () =>
        Promise.allSettled([
          brunoClient.rpc("append_settlement", settlementArgs(groupId)),
          aliceClient.rpc("append_expense_version", appendNextArgs(groupId, expenseId, { versionHash: hex(32), lifecycle: "deleted" })),
        ]),
    );

    expect(contention.observed).toBe(true);
    const [settlement, remove] = summarize(result);
    expectNoLeakedInternals([settlement, remove]);
    expect(settlement.ok).toBe(true);
    expect(remove.ok).toBe(true);

    const state = await withPg(async (db) => {
      const expense = await db.query<{ status: string }>(
        "select status::text as status from public.ledger_expenses where id = $1",
        [expenseId],
      );
      const settlements = await db.query<{ count: string }>(
        "select count(*) as count from public.ledger_settlements where group_id = $1 and from_id = $2",
        [groupId, bruno.id],
      );
      return { status: expense.rows[0].status, settlements: Number(settlements.rows[0].count) };
    });
    expect(state.status).toBe("deleted");
    expect(state.settlements).toBe(1);
  });

  it("never stores a settlement after the leaver's departed fact", async () => {
    const groupId = await setupEncryptedGroup();

    const { result, contention } = await forceLockContentionRace(
      databaseUrl,
      {
        lockSql: LOCK_GROUP_SQL,
        lockParams: [groupId],
        queryContains: ["leave_group", "append_settlement"],
        expectedRacers: 2,
      },
      () =>
        Promise.allSettled([
          brunoClient.rpc("leave_group", { p_group_id: groupId }),
          brunoClient.rpc("append_settlement", settlementArgs(groupId)),
        ]),
    );

    expect(contention.observed).toBe(true);
    const outcomes = summarize(result);
    expectNoLeakedInternals(outcomes);

    const state = await withPg(async (db) => {
      const departed = await db.query<{ seq: string }>(
        "select coalesce(max(seq), 0)::text as seq from public.ledger_membership_facts " +
          "where group_id = $1 and user_id = $2 and change = 'departed'",
        [groupId, bruno.id],
      );
      const settlements = await db.query<{ seqs: number[] }>(
        "select coalesce(array_agg(seq::int order by seq), '{}') as seqs from public.ledger_settlements " +
          "where group_id = $1 and from_id = $2",
        [groupId, bruno.id],
      );
      return { departedSeq: Number(departed.rows[0].seq), settlementSeqs: settlements.rows[0].seqs };
    });

    expect(state.departedSeq).toBeGreaterThan(0);
    for (const seq of state.settlementSeqs) {
      expect(seq).toBeLessThan(state.departedSeq);
    }

    const leaverOutcome = outcomes.find(
      (outcome) => typeof outcome.value === "object" && outcome.value !== null && "groupId" in (outcome.value as object),
    );
    const settlementOutcome = outcomes.find((outcome) => outcome !== leaverOutcome);
    expect(settlementOutcome).toBeDefined();
    if (settlementOutcome?.ok) {
      expect(state.settlementSeqs).toHaveLength(1);
    } else {
      expect(settlementOutcome?.message).toBe("not_a_member");
      expect(state.settlementSeqs).toHaveLength(0);
    }
  });

  it("keeps one active receipt when a restore races a create with the same digest", async () => {
    const groupId = await setupEncryptedGroup();
    const digest = hex(32);
    const created = await rpcOk<{ expenseId: string }>(
      aliceClient,
      "append_expense_version",
      appendV1Args(groupId, { receiptDigest: digest }),
    );
    await rpcOk(
      aliceClient,
      "append_expense_version",
      appendNextArgs(groupId, created.expenseId, { versionHash: hex(32), lifecycle: "deleted" }),
    );

    const { result, contention } = await forceLockContentionRace(
      databaseUrl,
      {
        lockSql: LOCK_GROUP_SQL,
        lockParams: [groupId],
        queryContains: ["append_expense_version"],
        expectedRacers: 2,
      },
      () =>
        Promise.allSettled([
          aliceClient.rpc(
            "append_expense_version",
            appendNextArgs(groupId, created.expenseId, { versionHash: hex(32), versionNo: 3, expected: 2, lifecycle: "active" }),
          ),
          aliceClient.rpc("append_expense_version", appendV1Args(groupId, { receiptDigest: digest })),
        ]),
    );

    expect(contention.observed).toBe(true);
    const outcomes = summarize(result);
    expectNoLeakedInternals(outcomes);
    expect(outcomes.filter((outcome) => outcome.ok)).toHaveLength(1);
    expect(outcomes.find((outcome) => !outcome.ok)?.message).toBe("duplicate_receipt");

    const active = await withPg(async (db) => {
      const rows = await db.query<{ count: string }>(
        "select count(*) as count from public.ledger_expenses " +
          "where creator_id = $1 and receipt_digest = $2 and status = 'active'",
        [alice.id, digest],
      );
      return Number(rows.rows[0].count);
    });
    expect(active).toBe(1);
  });

  /**
   * Polls pg_stat_activity on real wall-clock time until a backend running
   * `fnName` is blocked on a lock: the queue position this waits for is only
   * observable through the database (same approach as db-race-barrier).
   */
  async function waitUntilBackendWaiting(fnName: string, timeoutMs = 4000): Promise<void> {
    const monitor = new Client(databaseUrl);
    await monitor.connect();
    try {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const { rows } = await monitor.query<{ pid: number }>(
          "select pid from pg_stat_activity where state = 'active' and wait_event_type = 'Lock' and query ILIKE $1",
          [`%${fnName}%`],
        );
        if (rows.length > 0) return;
        const { promise, resolve } = Promise.withResolvers<void>();
        setTimeout(resolve, 2);
        await promise;
      }
      throw new Error(`no backend blocked on a lock while running ${fnName}`);
    } finally {
      await monitor.end();
    }
  }

  it("queues a rotation ahead of an append so the append fails stale and stores nothing", async () => {
    const groupId = await setupEncryptedGroup();
    const expenseId = await seedExpense(groupId);

    const rotateArgs = {
      p_group_id: groupId,
      p_expected_epoch: 1,
      p_wraps: [alice, bruno].map((member) => ({
        epoch: 2,
        recipientId: member.id,
        recipientGeneration: 1,
        sealed: hex(48),
      })),
    };

    const { result, contention } = await forceLockContentionRace(
      databaseUrl,
      {
        lockSql: LOCK_GROUP_SQL,
        lockParams: [groupId],
        queryContains: ["rotate_group_epoch", "append_expense_version"],
        expectedRacers: 2,
      },
      async () => {
        const rotation = dispatchSettled(aliceClient.rpc("rotate_group_epoch", rotateArgs));
        await waitUntilBackendWaiting("rotate_group_epoch");
        const append = dispatchSettled(
          brunoClient.rpc(
            "append_expense_version",
            appendNextArgs(groupId, expenseId, { versionHash: hex(32) }),
          ),
        );
        return Promise.all([rotation, append]);
      },
    );

    expect(contention.observed).toBe(true);
    const [rotateOutcome, appendOutcome] = result;
    expectNoLeakedInternals([rotateOutcome, appendOutcome]);

    if (!rotateOutcome.ok || appendOutcome.ok) {
      throw new Error(
        `unexpected race outcomes: rotate=${rotateOutcome.ok}/${rotateOutcome.message} append=${appendOutcome.ok}/${appendOutcome.message}`,
      );
    }
    expect(appendOutcome.message).toBe("stale_epoch");

    const state = await withPg(async (db) => {
      const epoch = await db.query<{ current_epoch: number }>(
        "select current_epoch from public.groups where id = $1",
        [groupId],
      );
      const versions = await db.query<{ count: string; stale_epoch_rows: string }>(
        "select count(*)::text as count, " +
          "count(*) filter (where epoch <> 1)::text as stale_epoch_rows " +
          "from public.ledger_expense_versions where expense_id = $1",
        [expenseId],
      );
      return {
        epoch: epoch.rows[0].current_epoch,
        versionCount: Number(versions.rows[0].count),
        staleEpochRows: Number(versions.rows[0].stale_epoch_rows),
      };
    });
    expect(state.epoch).toBe(2);
    expect(state.versionCount).toBe(1);
    expect(state.staleEpochRows).toBe(0);
  });

  it("stores two settlements racing for the same debt and lets the fold decide", async () => {
    const groupId = await setupEncryptedGroup();

    const { result, contention } = await forceLockContentionRace(
      databaseUrl,
      {
        lockSql: LOCK_GROUP_SQL,
        lockParams: [groupId],
        queryContains: ["append_settlement"],
        expectedRacers: 2,
      },
      () =>
        Promise.allSettled([
          brunoClient.rpc("append_settlement", settlementArgs(groupId)),
          aliceClient.rpc("append_settlement", settlementArgs(groupId)),
        ]),
    );

    expect(contention.observed).toBe(true);
    const outcomes = summarize(result);
    expectNoLeakedInternals(outcomes);
    expect(outcomes.every((outcome) => outcome.ok)).toBe(true);

    const state = await withPg(async (db) => {
      const settlements = await db.query<{ seqs: number[] }>(
        "select array_agg(seq::int order by seq) as seqs from public.ledger_settlements where group_id = $1",
        [groupId],
      );
      return settlements.rows[0].seqs;
    });
    expect(state).toHaveLength(2);
    expect(new Set(state).size).toBe(2);
  });
});

describe.skipIf(!isIntegrationTestReady)("encrypted actors racing for one expense", () => {
  async function race<T>(groupId: string, sends: ReadonlyArray<() => Promise<T>>) {
    return forceLockContentionRace(
      process.env.SUPABASE_DB_URL ?? "",
      { lockSql: LOCK_GROUP_SQL, lockParams: [groupId], queryContains: ["append_expense_version"], expectedRacers: sends.length },
      () => Promise.allSettled(sends.map((send) => send())),
    );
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

  function edit(meal: AppendNewExpenseInput, payload: ExpensePayload): AppendExpenseEditInput {
    const totalCents = payload.shares.reduce((sum, share) => sum + share, 0);
    return { groupId: meal.groupId, expenseId: meal.expenseId, expectedVersionNo: 1, header: { ...meal.header, totalCents }, payload };
  }

  it("lets one of two members editing the same version win and refuses the other with stale_version", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [owner, peer] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const meal = lunchExpense(groupId, [ana.id, bruno.id]);
    await owner.createExpense(meal);
    const outcomes: ExpenseFact[] = [
      { kind: "expense", expenseId: meal.expenseId, clientId: meal.clientId, status: "active", versionNo: 2, rows: [
        { participantId: ana.id, paidCents: 3000, shareCents: 1500 }, { participantId: bruno.id, paidCents: 0, shareCents: 1500 },
      ] },
      { kind: "expense", expenseId: meal.expenseId, clientId: meal.clientId, status: "active", versionNo: 2, rows: [
        { participantId: bruno.id, paidCents: 2000, shareCents: 1000 }, { participantId: ana.id, paidCents: 0, shareCents: 1000 },
      ] },
    ];
    const writes = await Promise.all([
      owner.prepareEdit(edit(meal, equalSplitPayload([ana.id, bruno.id], 3000))),
      peer.prepareEdit(edit(meal, equalSplitPayload([bruno.id, ana.id], 2000))),
    ]);

    const { result, contention } = await race(groupId, writes.map((write) => () => write.send()));

    expect(contention.observed).toBe(true);
    const winner = result.findIndex(({ status }) => status === "fulfilled");
    expect(result.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(result[1 - winner]).toMatchObject({ status: "rejected", reason: { code: "stale_version" } });
    expect(await storedFacts(meal.expenseId)).toEqual({ versions: [1, 2], events: ["expense_created", "expense_edited"] });
    await expectActorsAgree([owner, peer], groupId, [outcomes[winner]]);
  });

  it("acks one stored create when the same author's freshly sealed retry races it, and refuses another author", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [owner, peer] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const meal = lunchExpense(groupId, [ana.id, bruno.id]);
    const attempts = await Promise.all([owner.prepareExpense(meal), owner.prepareExpense(meal)]);

    const { result, contention } = await race(groupId, attempts.map((attempt) => () => attempt.send()));

    expect(contention.observed).toBe(true);
    const acks = result.map((outcome) => {
      if (outcome.status === "rejected") throw outcome.reason;
      return outcome.value;
    });
    expect(acks[0].ledgerVersion).toBe(acks[1].ledgerVersion);
    expect(acks.filter(({ eventId }) => eventId === null)).toHaveLength(1);
    expect(await storedFacts(meal.expenseId)).toEqual({ versions: [1], events: ["expense_created"] });

    await expect((await peer.prepareExpense(meal)).send()).rejects.toMatchObject({ code: "invalid_argument" });
    await expectActorsAgree([owner, peer], groupId, [{
      kind: "expense", expenseId: meal.expenseId, clientId: meal.clientId, status: "active", versionNo: 1, rows: [
        { participantId: ana.id, paidCents: 1600, shareCents: 800 }, { participantId: bruno.id, paidCents: 0, shareCents: 800 },
      ],
    }]);
  });
});
