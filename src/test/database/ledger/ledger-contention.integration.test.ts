import { describe, expect, it } from "vitest";
import type { ExpenseFact } from "@/test/ledger-model";
import type { AppendExpenseEditInput, AppendNewExpenseInput } from "@/ledger/application/write-inputs";
import { dispatchInOrder, forceLockContentionRace } from "@/test/db-race-barrier";
import { expectActorsAgree, fulfilled } from "@/test/e2ee-actor-assertions";
import { createKeyedGroup, expenseFact, lunchExpense, payment, paymentFact } from "@/test/e2ee-actor-fixtures";
import { createE2eeActor, createTestUsers, equalSplitPayload, withPg } from "@/test/integration-helpers";
import type { ExpensePayload } from "@/ledger/domain/expense-record";
import { isIntegrationTestReady } from "@/test/integration-setup";

const LOCK_GROUP_SQL = "select id from public.groups where id = $1 for update";
/** The advisory key that a create or restore carrying a receipt digest takes before the group lock. */
const LOCK_RECEIPT_SQL = "select pg_advisory_xact_lock(hashtextextended($1::text || ':' || $2, 0))";
const CHAVE = "35".repeat(22);

describe.skipIf(!isIntegrationTestReady)("encrypted actors racing for expenses, payments and receipts", () => {
  async function race<T>(groupId: string, startRace: () => Promise<T>) {
    return forceLockContentionRace(
      process.env.SUPABASE_DB_URL ?? "",
      {
        lockSql: LOCK_GROUP_SQL,
        lockParams: [groupId],
        queryContains: ["append_expense_version", "append_settlement"],
        expectedRacers: 2,
        expectedLockWaiters: 2,
      },
      startRace,
    );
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
      return {
        versions: versions.rows.map(({ version_no }) => version_no),
        events: events.rows.map(({ kind }) => kind),
      };
    });
  }

  function edit(meal: AppendNewExpenseInput, payload: ExpensePayload): AppendExpenseEditInput {
    const totalCents = payload.shares.reduce((sum, share) => sum + share, 0);
    return {
      groupId: meal.groupId,
      expenseId: meal.expenseId,
      expectedVersionNo: 1,
      header: { ...meal.header, totalCents },
      payload,
    };
  }

  async function storedPayments(groupId: string): Promise<{ seqs: number[]; events: number }> {
    return withPg(async (db) => {
      const payments = await db.query<{ seq: number }>(
        "SELECT seq::int AS seq FROM public.ledger_settlements WHERE group_id = $1 ORDER BY seq",
        [groupId],
      );
      const events = await db.query<{ count: number }>(
        "SELECT count(*)::int AS count FROM public.group_events WHERE group_id = $1 AND kind = 'settlement_recorded'",
        [groupId],
      );
      return { seqs: payments.rows.map(({ seq }) => seq), events: events.rows[0].count };
    });
  }

  async function activeReceipts(groupId: string): Promise<Array<{ id: string; creatorId: string; digest: string }>> {
    return withPg(
      async (db) =>
        (
          await db.query<{ id: string; creatorId: string; digest: string }>(
            `SELECT id, creator_id AS "creatorId", encode(receipt_digest, 'hex') AS digest FROM public.ledger_expenses
        WHERE group_id = $1 AND status = 'active' AND receipt_digest IS NOT NULL ORDER BY created_at`,
            [groupId],
          )
        ).rows,
    );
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
      {
        kind: "expense",
        expenseId: meal.expenseId,
        clientId: meal.clientId,
        status: "active",
        versionNo: 2,
        rows: [
          { participantId: ana.id, paidCents: 3000, shareCents: 1500 },
          { participantId: bruno.id, paidCents: 0, shareCents: 1500 },
        ],
      },
      {
        kind: "expense",
        expenseId: meal.expenseId,
        clientId: meal.clientId,
        status: "active",
        versionNo: 2,
        rows: [
          { participantId: bruno.id, paidCents: 2000, shareCents: 1000 },
          { participantId: ana.id, paidCents: 0, shareCents: 1000 },
        ],
      },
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
    expect(await storedFacts(meal.expenseId)).toEqual({
      versions: [1, 2],
      events: ["expense_created", "expense_edited"],
    });
    await expectActorsAgree([owner, peer], groupId, [outcomes[winner]]);
  });

  it("acks one stored create when the same author's freshly sealed retry races it, and refuses another author or expense", async () => {
    const { ana, bruno, groupId, owner, peer, meal } = await twoMembers();
    const attempts = await Promise.all([owner.prepareExpense(meal), owner.prepareExpense(meal)]);

    const { result, contention } = await race(groupId, () =>
      Promise.allSettled(attempts.map((attempt) => attempt.send())),
    );

    expect(contention.observed).toBe(true);
    const acks = result.map(fulfilled);
    expect(acks[0].ledgerVersion).toBe(acks[1].ledgerVersion);
    expect(acks.filter(({ eventId }) => eventId === null)).toHaveLength(1);
    expect(await storedFacts(meal.expenseId)).toEqual({ versions: [1], events: ["expense_created"] });

    await expect((await peer.prepareExpense(meal)).send()).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(
      (await owner.prepareExpense({ ...meal, expenseId: crypto.randomUUID() })).send(),
    ).rejects.toMatchObject({ code: "invalid_argument" });
    await expectActorsAgree([owner, peer], groupId, [
      {
        kind: "expense",
        expenseId: meal.expenseId,
        clientId: meal.clientId,
        status: "active",
        versionNo: 1,
        rows: [
          { participantId: ana.id, paidCents: 1600, shareCents: 800 },
          { participantId: bruno.id, paidCents: 0, shareCents: 800 },
        ],
      },
    ]);
  });

  it.each(["edit", "delete"] as const)(
    "gives version 2 to the %s that reaches the lock first and refuses the other with stale_version",
    async (first) => {
      const { ana, bruno, groupId, owner, peer, meal } = await twoMembers();
      await owner.createExpense(meal);
      const change = edit(meal, equalSplitPayload([ana.id, bruno.id], 3000));
      const [editing, deleting] = await Promise.all([owner.prepareEdit(change), peer.prepareDeletion(meal)]);
      const [ahead, behind] = first === "edit" ? [editing, deleting] : [deleting, editing];

      const { result, contention } = await race(groupId, () =>
        queued(
          () => ahead.send(),
          () => behind.send(),
        ),
      );

      expect(contention.observed).toBe(true);
      expect(result[0].status).toBe("fulfilled");
      expect(result[1]).toMatchObject({ status: "rejected", reason: { code: "stale_version" } });
      expect(await storedFacts(meal.expenseId)).toEqual({
        versions: [1, 2],
        events: ["expense_created", first === "edit" ? "expense_edited" : "expense_deleted"],
      });
      await expectActorsAgree([owner, peer], groupId, [
        first === "edit"
          ? expenseFact({ ...meal, payload: change.payload }, { versionNo: 2, status: "active" })
          : expenseFact(meal, { versionNo: 2, status: "deleted" }),
      ]);
    },
  );

  it("acks one stored payment when the same author's freshly sealed retry races it, and refuses another author or parties", async () => {
    const { ana, bruno, groupId, owner, peer, meal } = await twoMembers();
    await owner.createExpense(meal);
    const paid = payment({ groupId, fromId: bruno.id, toUserId: ana.id, amountCents: 800 });
    const attempts = await Promise.all([peer.prepareSettlement(paid), peer.prepareSettlement(paid)]);
    expect(attempts[0].args.p_money_ct).not.toBe(attempts[1].args.p_money_ct);

    const { result, contention } = await race(groupId, () =>
      Promise.allSettled(attempts.map((attempt) => attempt.send())),
    );

    expect(contention.observed).toBe(true);
    const acks = result.map(fulfilled);
    for (const ack of acks)
      expect(ack).toMatchObject({ settlementId: paid.settlementId, ledgerVersion: acks[0].ledgerVersion });
    expect(acks.filter(({ eventId }) => eventId === null)).toHaveLength(1);
    expect(await storedPayments(groupId)).toEqual({ seqs: [acks[0].ledgerVersion], events: 1 });

    await expect((await owner.prepareSettlement(paid)).send()).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(
      (await peer.prepareSettlement({ ...paid, fromId: ana.id, toUserId: bruno.id })).send(),
    ).rejects.toMatchObject({ code: "invalid_argument" });
    await expectActorsAgree([owner, peer], groupId, [expenseFact(meal), paymentFact(paid)]);
  });

  it.each(["payment", "delete"] as const)(
    "folds a payment against the delete behind its debt by seq when the %s reaches the lock first",
    async (first) => {
      const { ana, bruno, groupId, owner, peer, meal } = await twoMembers();
      await owner.createExpense(meal);
      const paid = payment({ groupId, fromId: bruno.id, toUserId: ana.id, amountCents: 800 });
      const [settling, deleting] = await Promise.all([peer.prepareSettlement(paid), owner.prepareDeletion(meal)]);
      const sends: Record<typeof first, () => Promise<{ ledgerVersion: number }>> = {
        payment: () => settling.send(),
        delete: () => deleting.send(),
      };

      const { result, contention } = await race(groupId, () =>
        queued(sends[first], sends[first === "payment" ? "delete" : "payment"]),
      );

      expect(contention.observed).toBe(true);
      const [aheadAck, behindAck] = result.map(fulfilled);
      expect(aheadAck.ledgerVersion).toBeLessThan(behindAck.ledgerVersion);
      const paidSeq = (first === "payment" ? aheadAck : behindAck).ledgerVersion;
      expect(await storedFacts(meal.expenseId)).toEqual({
        versions: [1, 2],
        events: ["expense_created", "expense_deleted"],
      });
      expect(await storedPayments(groupId)).toEqual({ seqs: [paidSeq], events: 1 });
      for (const actor of [owner, peer]) {
        expect((await actor.sync(groupId)).settlements.get(paid.settlementId)).toMatchObject({
          seq: paidSeq,
          voided: false,
          valid: first === "payment",
          reason: first === "payment" ? null : "settlement_overpay",
        });
      }
      await expectActorsAgree([owner, peer], groupId, [
        expenseFact(meal, { versionNo: 2, status: "deleted" }),
        ...(first === "payment" ? [paymentFact(paid)] : []),
      ]);
    },
  );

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
      seqs: [sentAck.ledgerVersion, receivedAck.ledgerVersion].sort((a, b) => a - b),
      events: 2,
    });
    const sentFirst = sentAck.ledgerVersion < receivedAck.ledgerVersion;
    const [first, later] = sentFirst ? [sent, received] : [received, sent];
    const [firstAuthor, laterAuthor] = sentFirst ? [peer, owner] : [owner, peer];
    await expect(firstAuthor.recordSettlement(first)).resolves.toMatchObject({
      settlementId: first.settlementId,
      eventId: null,
    });
    await expect(laterAuthor.recordSettlement(later)).rejects.toMatchObject({
      code: "fact_rejected",
      cause: "settlement_overpay",
    });
    const { settlements } = await expectActorsAgree([owner, peer], groupId, [expenseFact(meal), paymentFact(first)]);
    expect(settlements.map(({ id }) => id)).toEqual([first.settlementId]);
  });

  it.each(["restore", "create"] as const)(
    "keeps one active receipt when the author's %s with the same chave reaches the lock first, and leaves another creator alone",
    async (first) => {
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
        {
          lockSql: LOCK_RECEIPT_SQL,
          lockParams: [ana.id, digest],
          queryContains: ["append_expense_version"],
          expectedRacers: 2,
        },
        () =>
          queued(
            () => ahead.send(),
            () => behind.send(),
          ),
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
        expenseFact(kept, { versionNo: first === "restore" ? 3 : 1, status: "active" }),
        expenseFact(theirs),
      ]);
    },
  );
});
