import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { DecryptedFact, MoneyV1, ParticipantV1 } from "@/ledger/domain/facts";
import { planEpisode } from "@/test/ledger-walk";
import { factAuthor, factSeq, openLedgerFact } from "@/ledger/infrastructure/open-fact";
import { decodeLedgerSince, toCachedFacts } from "@/ledger/infrastructure/ledger-wire";
import type { E2eeActor } from "@/test/e2ee-actor";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { createActorKeyring } from "@/test/e2ee-actor-keyring";
import { type ActorSession, actorRpcValue, openActorAccount } from "@/test/e2ee-actor-rpc";
import { createE2eeActor, createTestUsers } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { referenceBalances, referenceFold, type ReferenceLedger } from "@/test/oracle/reference-fold";
import { propertyConfig } from "@/test/property";
import { WalkRun, ledgerActionId } from "@/test/walk-driver";
import type { ParticipantRef } from "@/ledger/domain/expense-record";

const OBSERVER_SEED = new Uint8Array(32).fill(42);
const OCCURRED_ON = "2026-11-01";
const EDITED_TITLE = "Conta revisada";
const PAGE_LIMIT = 500;

type EditInput = Parameters<E2eeActor["editExpense"]>[0];
type Tally = Record<"staleEdit" | "editRace" | "deleteRace" | "doubleDelete" | "restoreActive", number>;
type ActiveExpense = {
  expenseId: string;
  creatorId: string;
  lastVersionNo: number;
  money: MoneyV1;
  participants: string[];
};
type RaceTarget = ActiveExpense & { partnerId: string };

function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`no item at index ${index}`);
  return item;
}

function actorById(actors: readonly E2eeActor[], userId: string): E2eeActor {
  const actor = actors.find((candidate) => candidate.userId === userId);
  if (actor === undefined) throw new Error(`no actor for ${userId}`);
  return actor;
}

function sortedBy<T>(items: T[], key: (item: T) => string): T[] {
  return items.sort((left, right) => {
    const leftKey = key(left);
    const rightKey = key(right);
    if (leftKey === rightKey) return 0;
    return leftKey < rightKey ? -1 : 1;
  });
}

function balanceKey(row: { kind: string; participantId: string }): string {
  return `${row.kind}:${row.participantId}`;
}

function expectOneLanded(settled: PromiseSettledResult<unknown>[], refusedCodes: readonly string[]): void {
  const fulfilled = settled.filter((result) => result.status === "fulfilled");
  const refused = settled.flatMap((result) => (result.status === "rejected" ? [result.reason] : []));
  expect(fulfilled).toHaveLength(1);
  expect(refused).toHaveLength(1);
  expect(refusedCodes).toContain(refused[0]?.code);
}

function toParticipantRef(participant: ParticipantV1): ParticipantRef {
  return participant.kind === "user"
    ? { kind: "user", userId: participant.userId }
    : { kind: "guest", guestId: participant.guestId, displayName: participant.displayName };
}

function editInput(groupId: string, expenseId: string, expectedVersionNo: number, money: MoneyV1): EditInput {
  return {
    groupId,
    expenseId,
    expectedVersionNo,
    header: {
      title: EDITED_TITLE,
      occurredOn: OCCURRED_ON,
      expenseType: "single_amount",
      merchantName: null,
      totalCents: money.totalCents,
      serviceFeeBasisPoints: 0,
      fixedFeeCents: 0,
      discountCents: 0,
    },
    payload: {
      items: [],
      participants: money.participants.map(toParticipantRef),
      shares: [...money.shares],
      payers: money.payers.map((payer) => ({ ...payer })),
      itemAssignments: null,
    },
  };
}

async function observeLedger(actor: E2eeActor, groupId: string): Promise<ReferenceLedger> {
  const session: ActorSession = { userId: actor.userId, client: actor.client, seed: OBSERVER_SEED };
  const ring = createActorKeyring(session, await openActorAccount(session, new Map()));
  await ring.sync();
  const facts: DecryptedFact[] = [];
  let afterSeq = 0;
  for (;;) {
    const page = actorRpcValue(
      await actor.client.rpc("get_ledger_since", {
        p_group_id: groupId, p_after_seq: afterSeq, p_limit: PAGE_LIMIT, p_fact_version: 2,
      }),
      decodeLedgerSince,
    );
    const cached = await toCachedFacts(page.facts);
    const authorKey = await ring.resolveAuthors(cached.flatMap((fact) => factAuthor(fact)?.authorId ?? []));
    for (const fact of cached) {
      const opened = await openLedgerFact(fact, { authorKey, epochKey: ring.epochKey });
      if (opened === null) throw new Error(`ledger fact ${factSeq(fact)} did not open`);
      facts.push(opened);
      afterSeq = factSeq(fact);
    }
    if (!page.hasMore) return referenceFold(groupId, facts);
    if (cached.length === 0) throw new Error(`ledger page after ${afterSeq} is empty but hasMore`);
  }
}

function expectedSettlements(ledger: ReferenceLedger) {
  return sortedBy(
    [...ledger.settlements].flatMap(([id, settlement]) =>
      settlement.valid
        ? [
            {
              id,
              fromKind: settlement.fromKind,
              fromId: settlement.fromId,
              toUserId: settlement.toUserId,
              amountCents: settlement.amountCents,
              voided: settlement.voided,
            },
          ]
        : [],
    ),
    (settlement) => settlement.id,
  );
}

function expectedExpenses(ledger: ReferenceLedger) {
  return sortedBy(
    [...ledger.expenses].flatMap(([expenseId, entry]) =>
      entry.current === null || entry.unsupported
        ? []
        : [{ expenseId, versionNo: entry.lastVersionNo, lifecycle: entry.current.lifecycle }],
    ),
    (expense) => expense.expenseId,
  );
}

async function runEpisode(seed: number, memberCount: number, steps: number, tally: Tally): Promise<void> {
  const users = await createTestUsers(memberCount);
  const groupId = await createKeyedGroup({ owner: at(users, 0), accepted: users.slice(1) });
  const actors = await Promise.all(users.map((user) => createE2eeActor(user)));
  const run = new WalkRun({
    groupId,
    memberIds: actors.map((actor) => actor.userId),
    actorFor: (member) => at(actors, member),
    uuidFor: (key) => ledgerActionId(groupId, key),
    occurredOn: OCCURRED_ON,
  });
  for (const action of planEpisode({ seed, memberCount, steps }).actions) {
    await run.apply(action);
  }

  const owner = at(actors, 0);
  const before = await observeLedger(owner, groupId);
  const active = [...before.expenses].flatMap(([expenseId, entry]): ActiveExpense[] => {
    const current = entry.current;
    if (current === null || entry.unsupported || entry.creatorId === null || current.lifecycle !== "active") {
      return [];
    }
    return [
      {
        expenseId,
        creatorId: entry.creatorId,
        lastVersionNo: entry.lastVersionNo,
        money: current.money,
        participants: current.participantUserIds,
      },
    ];
  });
  const raceable = active.flatMap((expense): RaceTarget[] => {
    const partnerId = expense.participants.find((userId) => userId !== expense.creatorId);
    return partnerId === undefined ? [] : [{ ...expense, partnerId }];
  });
  const landed = new Map<string, number>();
  const land = (expenseId: string): void => {
    landed.set(expenseId, (landed.get(expenseId) ?? 0) + 1);
  };

  const stale = active.find((expense) => expense.lastVersionNo >= 2);
  if (stale !== undefined) {
    await expect(
      actorById(actors, stale.creatorId).editExpense(
        editInput(groupId, stale.expenseId, stale.lastVersionNo - 1, stale.money),
      ),
    ).rejects.toMatchObject({ code: "stale_version" });
    tally.staleEdit += 1;
  }

  const editTarget = raceable[0];
  if (editTarget !== undefined) {
    const settled = await Promise.allSettled(
      [editTarget.creatorId, editTarget.partnerId].map((userId) =>
        actorById(actors, userId).editExpense(
          editInput(groupId, editTarget.expenseId, editTarget.lastVersionNo, editTarget.money),
        ),
      ),
    );
    expectOneLanded(settled, ["stale_version"]);
    land(editTarget.expenseId);
    tally.editRace += 1;
  }

  const deleteTarget = raceable[raceable.length - 1];
  if (deleteTarget !== undefined) {
    const deletion = { groupId, expenseId: deleteTarget.expenseId };
    const settled = await Promise.allSettled(
      [deleteTarget.creatorId, deleteTarget.partnerId].map((userId) =>
        actorById(actors, userId).deleteExpense(deletion),
      ),
    );
    expectOneLanded(settled, ["stale_version", "expense_deleted"]);
    land(deleteTarget.expenseId);
    tally.deleteRace += 1;
    await expect(actorById(actors, deleteTarget.creatorId).deleteExpense(deletion)).rejects.toMatchObject({
      code: "expense_deleted",
    });
    tally.doubleDelete += 1;
  }

  const restored = active.find((expense) => expense.expenseId !== deleteTarget?.expenseId);
  if (restored !== undefined) {
    await expect(
      actorById(actors, restored.creatorId).restoreExpense({ groupId, expenseId: restored.expenseId }),
    ).rejects.toMatchObject({ code: "expense_not_deleted" });
    tally.restoreActive += 1;
  }

  const after = await observeLedger(owner, groupId);
  const oracleBalances = referenceBalances(after);
  expect(oracleBalances.reduce((sum, row) => sum + row.netCents, 0)).toBe(0);
  expect(after.expenses.size).toBe(before.expenses.size);
  for (const [expenseId, entry] of before.expenses) {
    expect(after.expenses.get(expenseId)?.lastVersionNo, expenseId).toBe(
      entry.lastVersionNo + (landed.get(expenseId) ?? 0),
    );
  }
  for (const actor of actors) {
    await actor.sync(groupId);
    const view = actor.projection(groupId);
    expect(sortedBy([...view.balances], balanceKey), actor.userId).toEqual(
      sortedBy([...oracleBalances], balanceKey),
    );
    expect(sortedBy([...view.settlements], (settlement) => settlement.id), actor.userId).toEqual(
      expectedSettlements(after),
    );
    expect(
      sortedBy(
        view.expenses.map(({ expenseId, versionNo, lifecycle }) => ({ expenseId, versionNo, lifecycle })),
        (expense) => expense.expenseId,
      ),
      actor.userId,
    ).toEqual(expectedExpenses(after));
  }
}

describe.skipIf(!isIntegrationTestReady)("encrypted expense writes checked against the reference fold", () => {
  it(
    "keeps balances, settlements and expense versions equal to the oracle under races and refused writes",
    async () => {
      const tally: Tally = { staleEdit: 0, editRace: 0, deleteRace: 0, doubleDelete: 0, restoreActive: 0 };
      await fc.assert(
        fc.asyncProperty(
          fc.nat(0x7fffffff),
          fc.integer({ min: 2, max: 4 }),
          fc.integer({ min: 4, max: 12 }),
          (seed, memberCount, steps) => runEpisode(seed, memberCount, steps, tally),
        ),
        propertyConfig(15),
      );
      for (const [name, count] of Object.entries(tally)) {
        expect(count, name).toBeGreaterThan(0);
      }
    },
    3_600_000,
  );
});
