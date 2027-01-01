import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { projectBalances, projectPairwiseEdges } from "@/test/ledger-model";
import { factsAfter, planEpisode, type EpisodePlan } from "@/test/ledger-walk";
import { propertyConfig } from "@/test/property";

import { decodeMoneyV1, encodeMoneyV1 } from "@/ledger/domain/fact-codec";
import { foldGroupLedger, type GroupLedgerState } from "./fold";
import { balancesOf, expenseShareOf, pairwiseEdgesOf } from "./group-balances";
import type { DecryptedExpenseVersion, DecryptedFact, MoneyV1, SettlementMoneyV1 } from "./facts";

const GROUP_ID = "20000000-0000-0000-0000-000000000001";
const FRESH_EXPENSE_ID = "30000000-0000-0000-0000-000000000009";
const FRESH_SETTLEMENT_ID = "40000000-0000-0000-0000-000000000009";
const VOID_TARGET_ID = "40000000-0000-0000-0000-000000000008";
const EXTRA_USER_ID = "00000000-0000-0000-0000-000000000900";
const CREATED_AT = "2026-11-02T10:00:00Z";

const uid = (n: number): string => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const eid = (n: number): string => `30000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const sid = (n: number): string => `40000000-0000-0000-0000-${String(n).padStart(12, "0")}`;

interface ExpenseSnapshot {
  participants: number[];
  totalCents: number;
  shares: number[];
  payers: { participantIndex: number; amountCents: number }[];
}

function moneyFromSnapshot(snapshot: ExpenseSnapshot, ids: readonly string[]): MoneyV1 {
  return {
    v: 1,
    expenseType: "single_amount",
    totalCents: snapshot.totalCents,
    participants: snapshot.participants.map((index) => ({ kind: "user", userId: ids[index] })),
    shares: snapshot.shares,
    payers: snapshot.payers,
    assignmentRoomId: null,
  };
}

function sortedParticipantUserIds(money: MoneyV1): string[] {
  return money.participants.flatMap((participant) => (participant.kind === "user" ? [participant.userId] : [])).sort();
}

function versionFact(
  seq: number,
  expenseId: string,
  versionNo: number,
  authorId: string,
  lifecycle: "active" | "deleted",
  money: MoneyV1 | null,
  moneyJson: string | null,
): DecryptedExpenseVersion {
  return {
    kind: "expense_version",
    seq,
    groupId: GROUP_ID,
    expenseId,
    versionNo,
    authorId,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    lifecycle,
    participantUserIds: money === null ? [] : sortedParticipantUserIds(money),
    guestIds: money?.participants.flatMap((p) => (p.kind === "guest" ? [p.guestId] : [])).sort() ?? [],
    money,
    moneyJson,
    signatureValid: true,
    createdAt: CREATED_AT,
  };
}

interface Episode {
  plan: EpisodePlan;
  ids: string[];
  facts: DecryptedFact[];
  actionFacts: DecryptedFact[];
}

/**
 * Replays a walk plan into E2EE fact stream: one membership `accepted` fact
 * per member, then one expense-version, settlement, or void fact per action.
 * Delete and restore reuse the previous version's money JSON byte-equal, as
 * rule 7 demands, so every fact in the stream passes the frozen validators.
 */
function episodeOf(seed: number, memberCount: number, steps: number): Episode {
  const plan = planEpisode({ seed, memberCount, steps });
  const ids = Array.from({ length: memberCount }, (_, index) => uid(index + 1));
  const membership: DecryptedFact[] = ids.map((userId, index) => ({
    kind: "membership",
    seq: index + 1,
    groupId: GROUP_ID,
    userId,
    change: "accepted",
    createdAt: CREATED_AT,
  }));

  const expenses = new Map<string, { id: string; snapshot: ExpenseSnapshot; versions: number; moneyJson: string }>();
  const settlements = new Map<string, { id: string }>();
  let expenseCounter = 0;
  let settlementCounter = 0;
  const actionFacts: DecryptedFact[] = [];

  plan.actions.forEach((action, index) => {
    const seq = memberCount + index + 1;
    switch (action.kind) {
      case "create": {
        expenseCounter += 1;
        const id = eid(expenseCounter);
        const snapshot: ExpenseSnapshot = {
          participants: action.plan.participants,
          totalCents: action.plan.totalCents,
          shares: action.plan.shares,
          payers: action.plan.payers,
        };
        const money = moneyFromSnapshot(snapshot, ids);
        const moneyJson = encodeMoneyV1(money);
        expenses.set(action.key, { id, snapshot, versions: 1, moneyJson });
        actionFacts.push(versionFact(seq, id, 1, ids[action.actor], "active", money, moneyJson));
        break;
      }
      case "edit": {
        const expense = expenses.get(action.targetKey);
        if (expense === undefined) throw new Error(`edit before create: ${action.targetKey}`);
        expense.versions += 1;
        expense.snapshot.shares = action.shares;
        const money = moneyFromSnapshot(expense.snapshot, ids);
        const moneyJson = encodeMoneyV1(money);
        expense.moneyJson = moneyJson;
        actionFacts.push(versionFact(seq, expense.id, expense.versions, ids[action.actor], "active", money, moneyJson));
        break;
      }
      case "delete":
      case "restore": {
        const expense = expenses.get(action.targetKey);
        if (expense === undefined) throw new Error(`${action.kind} before create: ${action.targetKey}`);
        expense.versions += 1;
        const decoded = decodeMoneyV1(expense.moneyJson);
        if (!decoded.ok) throw new Error(`lifecycle money json broke: ${JSON.stringify(decoded.issue)}`);
        actionFacts.push(
          versionFact(
            seq,
            expense.id,
            expense.versions,
            ids[action.actor],
            action.kind === "delete" ? "deleted" : "active",
            decoded.value,
            expense.moneyJson,
          ),
        );
        break;
      }
      case "settle": {
        // A refused payment is never sent, so it leaves a gap in the sequence.
        if (action.aboveDebt) break;
        settlementCounter += 1;
        const id = sid(settlementCounter);
        settlements.set(action.key, { id });
        const money: SettlementMoneyV1 = { v: 1, amountCents: action.amountCents, allowOverpay: action.allowOverpay };
        actionFacts.push({
          kind: "settlement",
          seq,
          groupId: GROUP_ID,
          settlementId: id,
          operationId: id,
          fromKind: "user",
          fromId: ids[action.from],
          toUserId: ids[action.to],
          authorId: ids[action.actor],
          authorGeneration: 1,
          epoch: 1,
          schemaVersion: 1,
          allowOverpay: money.allowOverpay,
          money,
          signatureValid: true,
          createdAt: CREATED_AT,
        });
        break;
      }
      case "void": {
        const settlement = settlements.get(action.targetKey);
        if (settlement === undefined) throw new Error(`void before settle: ${action.targetKey}`);
        actionFacts.push({
          kind: "settlement_void",
          seq,
          groupId: GROUP_ID,
          settlementId: settlement.id,
          authorId: ids[action.actor],
          authorGeneration: 1,
          signatureValid: true,
          createdAt: CREATED_AT,
        });
        break;
      }
    }
  });

  return { plan, ids, facts: [...membership, ...actionFacts], actionFacts };
}

const episodeInputs = fc.record({
  seed: fc.nat(0x7fffffff),
  memberCount: fc.integer({ min: 2, max: 4 }),
  steps: fc.integer({ min: 0, max: 8 }),
});

const OTHER_GROUP_ID = "20000000-0000-0000-0000-000000000002";

function soloMoney(ids: readonly string[]): MoneyV1 {
  return moneyFromSnapshot(
    { participants: [0], totalCents: 10, shares: [10], payers: [{ participantIndex: 0, amountCents: 10 }] },
    ids,
  );
}

function settlementOf(input: {
  id: string;
  fromId: string;
  toUserId: string;
  authorId: string;
  money: SettlementMoneyV1;
  signatureValid?: boolean;
}): DecryptedFact {
  return {
    kind: "settlement",
    seq: 0,
    groupId: GROUP_ID,
    settlementId: input.id,
    operationId: input.id,
    fromKind: "user",
    fromId: input.fromId,
    toUserId: input.toUserId,
    authorId: input.authorId,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    allowOverpay: input.money.allowOverpay,
    money: input.money,
    signatureValid: input.signatureValid ?? true,
    createdAt: CREATED_AT,
  };
}

function voidOf(settlementId: string, authorId: string): DecryptedFact {
  return {
    kind: "settlement_void",
    seq: 0,
    groupId: GROUP_ID,
    settlementId,
    authorId,
    authorGeneration: 1,
    signatureValid: true,
    createdAt: CREATED_AT,
  };
}

type InvalidFactMaker = (ids: readonly string[], existingSettlementId: string | null) => DecryptedFact[];

const invalidFactMakers: InvalidFactMaker[] = [
  (ids) => {
    const money = soloMoney(ids);
    return [
      { ...versionFact(0, FRESH_EXPENSE_ID, 1, ids[0], "active", money, encodeMoneyV1(money)), signatureValid: false },
    ];
  },
  () => [versionFact(0, FRESH_EXPENSE_ID, 1, EXTRA_USER_ID, "active", null, null)],
  (ids) => [
    settlementOf({
      id: FRESH_SETTLEMENT_ID,
      fromId: ids[0],
      toUserId: ids[ids.length - 1],
      authorId: EXTRA_USER_ID,
      money: { v: 1, amountCents: 1, allowOverpay: false },
    }),
  ],
  (ids) => [
    settlementOf({
      id: FRESH_SETTLEMENT_ID,
      fromId: ids[0],
      toUserId: ids[ids.length - 1],
      authorId: ids[0],
      money: { v: 1, amountCents: 99_999_999, allowOverpay: false },
    }),
    voidOf(FRESH_SETTLEMENT_ID, ids[ids.length - 1]),
  ],
  () => [voidOf(VOID_TARGET_ID, EXTRA_USER_ID)],
  (ids, existingSettlementId) =>
    existingSettlementId === null
      ? []
      : [
          settlementOf({
            id: existingSettlementId,
            fromId: ids[0],
            toUserId: ids[ids.length - 1],
            authorId: ids[0],
            money: { v: 1, amountCents: 1, allowOverpay: true },
            signatureValid: false,
          }),
        ],
  (ids) => {
    const collision: MoneyV1 = {
      ...soloMoney(ids),
      participants: [
        { kind: "user", userId: ids[0] },
        { kind: "guest", guestId: ids[0], displayName: "Convidado" },
      ],
      shares: [5, 5],
    };
    return [versionFact(0, FRESH_EXPENSE_ID, 1, ids[0], "active", collision, encodeMoneyV1(collision))];
  },
  (ids) => {
    const pair: MoneyV1 = {
      ...soloMoney(ids),
      participants: [
        { kind: "user", userId: ids[0] },
        { kind: "user", userId: ids[ids.length - 1] },
      ],
      shares: [0, 10],
    };
    const author = ids.length > 2 ? ids[1] : EXTRA_USER_ID;
    return [
      versionFact(0, FRESH_EXPENSE_ID, 1, author, "active", pair, encodeMoneyV1(pair)),
      versionFact(0, FRESH_EXPENSE_ID, 2, author, "active", pair, encodeMoneyV1(pair)),
    ];
  },
  (ids) => {
    const money = soloMoney(ids);
    return [
      {
        ...versionFact(0, FRESH_EXPENSE_ID, 1, ids[0], "active", money, encodeMoneyV1(money)),
        groupId: OTHER_GROUP_ID,
      },
    ];
  },
  (ids) => [
    settlementOf({
      id: FRESH_SETTLEMENT_ID,
      fromId: ids[0],
      toUserId: ids[0],
      authorId: ids[0],
      money: { v: 1, amountCents: 700, allowOverpay: true },
    }),
  ],
];

function verdictsOf(state: GroupLedgerState, expenseIds: readonly string[], settlementIds: readonly string[]) {
  return {
    expenses: expenseIds.map((expenseId) => state.expenses.get(expenseId)?.versions.map((v) => v.valid)),
    settlements: settlementIds.map((settlementId) => {
      const settlement = state.settlements.get(settlementId);
      return settlement === undefined ? undefined : [settlement.valid, settlement.voided, settlement.amountCents];
    }),
  };
}

describe("fold over planned episodes", () => {
  it("matches the model balances and pairwise edges at every prefix with zero-sum balances", () => {
    fc.assert(
      fc.property(episodeInputs, ({ seed, memberCount, steps }) => {
        const { plan, ids, facts } = episodeOf(seed, memberCount, steps);

        for (let count = 0; count <= plan.actions.length; count++) {
          const sent = facts.filter((fact) => fact.seq <= memberCount + count);
          const state = foldGroupLedger(GROUP_ID, sent);
          const model = factsAfter(plan, count, ids);
          const balances = balancesOf(state);
          expect(balances).toEqual(projectBalances(model));
          expect(pairwiseEdgesOf(state)).toEqual(projectPairwiseEdges(model));
          expect(balances.reduce((total, row) => total + row.netCents, 0)).toBe(0);
        }
      }),
      propertyConfig(100),
    );
  });

  it("ends every planned episode with zeroed balances", () => {
    fc.assert(
      fc.property(episodeInputs, ({ seed, memberCount, steps }) => {
        const { facts } = episodeOf(seed, memberCount, steps);
        expect(balancesOf(foldGroupLedger(GROUP_ID, facts))).toEqual([]);
      }),
      propertyConfig(100),
    );
  });

  it("keeps every original verdict and projection when invalid facts are spliced in", () => {
    fc.assert(
      fc.property(episodeInputs, ({ seed, memberCount, steps }) => {
        const { ids, facts } = episodeOf(seed, memberCount, steps);
        const expenseIds = [...new Set(facts.flatMap((f) => (f.kind === "expense_version" ? [f.expenseId] : [])))];
        const settlementIds = [...new Set(facts.flatMap((f) => (f.kind === "settlement" ? [f.settlementId] : [])))];
        const project = (state: GroupLedgerState) => ({
          verdicts: verdictsOf(state, expenseIds, settlementIds),
          balances: balancesOf(state),
          edges: pairwiseEdgesOf(state),
          shares: expenseIds.map((expenseId) => expenseShareOf(state, expenseId, ids[0])),
        });
        const expected = project(foldGroupLedger(GROUP_ID, facts));

        for (const maker of invalidFactMakers) {
          const made = maker(ids, settlementIds[0] ?? null);
          if (made.length === 0) continue;
          for (let position = 0; position <= facts.length; position++) {
            const reusesLaterId = made.some(
              (fact) =>
                fact.kind === "settlement" &&
                facts
                  .slice(position)
                  .some((later) => later.kind === "settlement" && later.settlementId === fact.settlementId),
            );
            if (reusesLaterId) continue;
            const spliced = [...facts.slice(0, position), ...made, ...facts.slice(position)].map((fact, index) => ({
              ...fact,
              seq: index + 1,
            }));
            expect(project(foldGroupLedger(GROUP_ID, spliced))).toEqual(expected);
          }
        }
      }),
      propertyConfig(25),
    );
  });
});
