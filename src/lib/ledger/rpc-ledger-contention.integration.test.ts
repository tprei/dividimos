import { beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Client } from "pg";
import type { ExpenseFact } from "@/lib/ledger/model";
import type { AppendExpenseEditInput, AppendNewExpenseInput } from "@/lib/sync/ledger-write";
import { dispatchInOrder, forceLockContentionRace } from "@/test/db-race-barrier";
import { expectActorsAgree, fulfilled } from "@/test/e2ee-actor-assertions";
import { createKeyedGroup, expenseFact, lunchExpense, payment, paymentFact } from "@/test/e2ee-actor-fixtures";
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
/** The advisory key that a create or restore carrying a receipt digest takes before the group lock. */
const LOCK_RECEIPT_SQL = "select pg_advisory_xact_lock(hashtextextended($1::text || ':' || $2, 0))";
const CHAVE = "35".repeat(22);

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

  function appendV1Args(groupId: string): Record<string, unknown> {
    return {
      p_group_id: groupId,
      p_expense_id: randomUUID(),
      p_client_id: randomUUID(),
      p_version_no: 1,
      p_expected_version_no: null,
      p_epoch: 1,
      p_author_generation: 1,
      p_schema_version: 1,
      p_lifecycle: "active",
      p_participant_user_ids: [alice.id, bruno.id].sort(),
      p_money_ct: hex(64),
      p_content_ct: hex(128),
      p_prev_hash: ZERO_PREV_HASH,
      p_signature: hex(64),
      p_version_hash: hex(32),
      p_receipt_digest: null,
      p_guest_ids: [],
    };
  }

  function appendNextArgs(groupId: string, expenseId: string): Record<string, unknown> {
    return {
      p_group_id: groupId,
      p_expense_id: expenseId,
      p_client_id: randomUUID(),
      p_version_no: 2,
      p_expected_version_no: 1,
      p_epoch: 1,
      p_author_generation: 1,
      p_schema_version: 1,
      p_lifecycle: "active",
      p_participant_user_ids: [alice.id, bruno.id].sort(),
      p_money_ct: hex(64),
      p_content_ct: hex(128),
      p_prev_hash: ZERO_PREV_HASH,
      p_signature: hex(64),
      p_version_hash: hex(32),
      p_receipt_digest: null,
      p_guest_ids: [],
    };
  }

  function settlementArgs(groupId: string): Record<string, unknown> {
    return {
      p_group_id: groupId,
      p_settlement_id: randomUUID(),
      p_operation_id: randomUUID(),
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
            appendNextArgs(groupId, expenseId),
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
});

describe.skipIf(!isIntegrationTestReady)("encrypted actors racing for expenses, payments and receipts", () => {
  async function race<T>(groupId: string, startRace: () => Promise<T>) {
    return forceLockContentionRace(
      process.env.SUPABASE_DB_URL ?? "",
      {
        lockSql: LOCK_GROUP_SQL, lockParams: [groupId],
        queryContains: ["append_expense_version", "append_settlement"], expectedRacers: 2,
      },
      startRace,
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

  async function storedPayments(groupId: string): Promise<{ seqs: number[]; events: number }> {
    return withPg(async (db) => {
      const payments = await db.query<{ seq: number }>(
        "SELECT seq::int AS seq FROM public.ledger_settlements WHERE group_id = $1 ORDER BY seq", [groupId]);
      const events = await db.query<{ count: number }>(
        "SELECT count(*)::int AS count FROM public.group_events WHERE group_id = $1 AND kind = 'settlement_recorded'", [groupId]);
      return { seqs: payments.rows.map(({ seq }) => seq), events: events.rows[0].count };
    });
  }

  async function activeReceipts(groupId: string): Promise<Array<{ id: string; creatorId: string; digest: string }>> {
    return withPg(async (db) => (await db.query<{ id: string; creatorId: string; digest: string }>(
      `SELECT id, creator_id AS "creatorId", encode(receipt_digest, 'hex') AS digest FROM public.ledger_expenses
        WHERE group_id = $1 AND status = 'active' AND receipt_digest IS NOT NULL ORDER BY created_at`, [groupId])).rows);
  }

  async function twoMembers() {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [owner, peer] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    return { ana, bruno, groupId, owner, peer, meal: lunchExpense(groupId, [ana.id, bruno.id]) };
  }

  function queued<A, B>(first: () => Promise<A>, second: () => Promise<B>) {
    return dispatchInOrder({ databaseUrl: process.env.SUPABASE_DB_URL ?? "", queryContains: "append_", first, second });
  }

  it("lets one of two members editing the same version win and refuses the other with stale_version", async () => {
    const { ana, bruno, groupId, owner, peer, meal } = await twoMembers();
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

    const { result, contention } = await race(groupId, () => Promise.allSettled(writes.map((write) => write.send())));

    expect(contention.observed).toBe(true);
    const winner = result.findIndex(({ status }) => status === "fulfilled");
    expect(result.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(result[1 - winner]).toMatchObject({ status: "rejected", reason: { code: "stale_version" } });
    expect(await storedFacts(meal.expenseId)).toEqual({ versions: [1, 2], events: ["expense_created", "expense_edited"] });
    await expectActorsAgree([owner, peer], groupId, [outcomes[winner]]);
  });

  it("acks one stored create when the same author's freshly sealed retry races it, and refuses another author or expense", async () => {
    const { ana, bruno, groupId, owner, peer, meal } = await twoMembers();
    const attempts = await Promise.all([owner.prepareExpense(meal), owner.prepareExpense(meal)]);

    const { result, contention } = await race(groupId, () => Promise.allSettled(attempts.map((attempt) => attempt.send())));

    expect(contention.observed).toBe(true);
    const acks = result.map(fulfilled);
    expect(acks[0].ledgerVersion).toBe(acks[1].ledgerVersion);
    expect(acks.filter(({ eventId }) => eventId === null)).toHaveLength(1);
    expect(await storedFacts(meal.expenseId)).toEqual({ versions: [1], events: ["expense_created"] });

    await expect((await peer.prepareExpense(meal)).send()).rejects.toMatchObject({ code: "invalid_argument" });
    await expect((await owner.prepareExpense({ ...meal, expenseId: crypto.randomUUID() })).send())
      .rejects.toMatchObject({ code: "invalid_argument" });
    await expectActorsAgree([owner, peer], groupId, [{
      kind: "expense", expenseId: meal.expenseId, clientId: meal.clientId, status: "active", versionNo: 1, rows: [
        { participantId: ana.id, paidCents: 1600, shareCents: 800 }, { participantId: bruno.id, paidCents: 0, shareCents: 800 },
      ],
    }]);
  });

  it.each(["edit", "delete"] as const)("gives version 2 to the %s that reaches the lock first and refuses the other with stale_version", async (first) => {
    const { ana, bruno, groupId, owner, peer, meal } = await twoMembers();
    await owner.createExpense(meal);
    const change = edit(meal, equalSplitPayload([ana.id, bruno.id], 3000));
    const [editing, deleting] = await Promise.all([owner.prepareEdit(change), peer.prepareDeletion(meal)]);
    const [ahead, behind] = first === "edit" ? [editing, deleting] : [deleting, editing];

    const { result, contention } = await race(groupId, () => queued(() => ahead.send(), () => behind.send()));

    expect(contention.observed).toBe(true);
    expect(result[0].status).toBe("fulfilled");
    expect(result[1]).toMatchObject({ status: "rejected", reason: { code: "stale_version" } });
    expect(await storedFacts(meal.expenseId)).toEqual({
      versions: [1, 2], events: ["expense_created", first === "edit" ? "expense_edited" : "expense_deleted"],
    });
    await expectActorsAgree([owner, peer], groupId, [first === "edit"
      ? expenseFact({ ...meal, payload: change.payload }, { versionNo: 2, status: "active" })
      : expenseFact(meal, { versionNo: 2, status: "deleted" })]);
  });

  it("acks one stored payment when the same author's freshly sealed retry races it, and refuses another author or parties", async () => {
    const { ana, bruno, groupId, owner, peer, meal } = await twoMembers();
    await owner.createExpense(meal);
    const paid = payment({ groupId, fromId: bruno.id, toUserId: ana.id, amountCents: 800 });
    const attempts = await Promise.all([peer.prepareSettlement(paid), peer.prepareSettlement(paid)]);
    expect(attempts[0].args.p_money_ct).not.toBe(attempts[1].args.p_money_ct);

    const { result, contention } = await race(groupId, () => Promise.allSettled(attempts.map((attempt) => attempt.send())));

    expect(contention.observed).toBe(true);
    const acks = result.map(fulfilled);
    for (const ack of acks) expect(ack).toMatchObject({ settlementId: paid.settlementId, ledgerVersion: acks[0].ledgerVersion });
    expect(acks.filter(({ eventId }) => eventId === null)).toHaveLength(1);
    expect(await storedPayments(groupId)).toEqual({ seqs: [acks[0].ledgerVersion], events: 1 });

    await expect((await owner.prepareSettlement(paid)).send()).rejects.toMatchObject({ code: "invalid_argument" });
    await expect((await peer.prepareSettlement({ ...paid, fromId: ana.id, toUserId: bruno.id })).send())
      .rejects.toMatchObject({ code: "invalid_argument" });
    await expectActorsAgree([owner, peer], groupId, [expenseFact(meal), paymentFact(paid)]);
  });

  it.each(["payment", "delete"] as const)("folds a payment against the delete behind its debt by seq when the %s reaches the lock first", async (first) => {
    const { ana, bruno, groupId, owner, peer, meal } = await twoMembers();
    await owner.createExpense(meal);
    const paid = payment({ groupId, fromId: bruno.id, toUserId: ana.id, amountCents: 800 });
    const [settling, deleting] = await Promise.all([peer.prepareSettlement(paid), owner.prepareDeletion(meal)]);
    const sends: Record<typeof first, () => Promise<{ ledgerVersion: number }>> = {
      payment: () => settling.send(), delete: () => deleting.send(),
    };

    const { result, contention } = await race(groupId, () => queued(sends[first], sends[first === "payment" ? "delete" : "payment"]));

    expect(contention.observed).toBe(true);
    const [aheadAck, behindAck] = result.map(fulfilled);
    expect(aheadAck.ledgerVersion).toBeLessThan(behindAck.ledgerVersion);
    const paidSeq = (first === "payment" ? aheadAck : behindAck).ledgerVersion;
    expect(await storedFacts(meal.expenseId)).toEqual({ versions: [1, 2], events: ["expense_created", "expense_deleted"] });
    expect(await storedPayments(groupId)).toEqual({ seqs: [paidSeq], events: 1 });
    for (const actor of [owner, peer]) {
      expect((await actor.sync(groupId)).settlements.get(paid.settlementId)).toMatchObject({
        seq: paidSeq, voided: false, valid: first === "payment", reason: first === "payment" ? null : "settlement_overpay",
      });
    }
    await expectActorsAgree([owner, peer], groupId, [
      expenseFact(meal, { versionNo: 2, status: "deleted" }), ...first === "payment" ? [paymentFact(paid)] : [],
    ]);
  });

  it("stores two whole-debt payments and folds the later seq as overpay for every actor and both authors", async () => {
    const { ana, bruno, groupId, owner, peer, meal } = await twoMembers();
    await owner.createExpense(meal);
    const sent = payment({ groupId, fromId: bruno.id, toUserId: ana.id, amountCents: 800 });
    const received = payment({ groupId, fromId: bruno.id, toUserId: ana.id, amountCents: 800 });
    const [sending, receiving] = await Promise.all([peer.prepareSettlement(sent), owner.prepareSettlement(received)]);

    const { result, contention } = await race(groupId, () => Promise.allSettled([sending.send(), receiving.send()]));

    expect(contention.observed).toBe(true);
    const [sentAck, receivedAck] = result.map(fulfilled);
    expect(await storedPayments(groupId)).toEqual({
      seqs: [sentAck.ledgerVersion, receivedAck.ledgerVersion].sort((a, b) => a - b), events: 2,
    });
    const sentFirst = sentAck.ledgerVersion < receivedAck.ledgerVersion;
    const [first, later] = sentFirst ? [sent, received] : [received, sent];
    const [firstAuthor, laterAuthor] = sentFirst ? [peer, owner] : [owner, peer];
    await expect(firstAuthor.recordSettlement(first)).resolves.toMatchObject({ settlementId: first.settlementId, eventId: null });
    await expect(laterAuthor.recordSettlement(later)).rejects.toMatchObject({ code: "fact_rejected", cause: "settlement_overpay" });
    const { settlements } = await expectActorsAgree([owner, peer], groupId, [expenseFact(meal), paymentFact(first)]);
    expect(settlements.map(({ id }) => id)).toEqual([first.settlementId]);
  });

  it.each(["restore", "create"] as const)("keeps one active receipt when the author's %s with the same chave reaches the lock first, and leaves another creator alone", async (first) => {
    const { ana, bruno, groupId, owner, peer } = await twoMembers();
    const original = { ...lunchExpense(groupId, [ana.id, bruno.id]), receiptAccessKey: CHAVE };
    const again = { ...lunchExpense(groupId, [ana.id, bruno.id]), receiptAccessKey: CHAVE };
    await owner.createExpense(original);
    await owner.deleteExpense(original);
    const [restoring, creating] = await Promise.all([owner.prepareRestore(original), owner.prepareExpense(again)]);
    const [ahead, behind] = first === "restore" ? [restoring, creating] : [creating, restoring];
    const digest = (creating.args.p_receipt_digest ?? "").slice(2);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);

    const { result, contention } = await forceLockContentionRace(
      process.env.SUPABASE_DB_URL ?? "",
      { lockSql: LOCK_RECEIPT_SQL, lockParams: [ana.id, digest], queryContains: ["append_expense_version"], expectedRacers: 2 },
      () => queued(() => ahead.send(), () => behind.send()),
    );

    expect(contention.observed).toBe(true);
    expect(result[0].status).toBe("fulfilled");
    expect(result[1]).toMatchObject({ status: "rejected", reason: { code: "duplicate_receipt" } });
    const kept = first === "restore" ? original : again;
    const theirs = { ...lunchExpense(groupId, [bruno.id]), receiptAccessKey: CHAVE };
    await peer.createExpense(theirs);
    expect(await activeReceipts(groupId)).toEqual([
      { id: kept.expenseId, creatorId: ana.id, digest },
      { id: theirs.expenseId, creatorId: bruno.id, digest: expect.not.stringMatching(digest) },
    ]);
    await expectActorsAgree([owner, peer], groupId, [
      expenseFact(kept, { versionNo: first === "restore" ? 3 : 1, status: "active" }), expenseFact(theirs),
    ]);
  });
});
