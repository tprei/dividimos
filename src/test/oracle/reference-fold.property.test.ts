import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { encodeMoneyV1 } from "@/ledger/domain/fact-codec";
import { applyFact, emptyGroupLedgerState, foldGroupLedger } from "@/ledger/domain/fold";
import { balancesOf } from "@/ledger/domain/group-balances";
import type { DecryptedFact, ParticipantV1, SettlementMoneyV1 } from "@/ledger/domain/facts";
import { propertyConfig } from "@/test/property";
import { refusalToWrite } from "./new-write";
import type { BalanceRow } from "@/ledger/domain/balances";
import {
  GROUP_ID,
  ROOM_ID,
  claimFact,
  createRandom,
  eid,
  evenSplit,
  expenseFact,
  gid,
  membershipFact,
  moneyOf,
  pick,
  settlementFact,
  shuffled,
  sid,
  uid,
  voidFact,
} from "./random-facts";
import { activeBillsOf, peopleOn, referenceBalances, referenceFold, type ReferenceLedger } from "./reference-fold";

function isFormerMemberOf(state: ReferenceLedger, userId: string): boolean {
  const status = state.members.get(userId);
  if (status === "accepted") return false;
  return status === undefined || state.departedUserIds.has(userId);
}

/** Now and then a bill loses its guests, or gets one who is on other bills of the group. */
function withOtherGuests(random: () => number, participants: ParticipantV1[], guestCount: number): ParticipantV1[] {
  const roll = random();
  if (roll < 0.15) return participants.filter(({ kind }) => kind === "user");
  const guestId = gid(1 + Math.floor(random() * guestCount));
  const listed = participants.some((participant) => participant.kind === "guest" && participant.guestId === guestId);
  if (roll > 0.4 || guestCount === 0 || listed) return participants;
  return [...participants, { kind: "guest", guestId, displayName: "Convidado" }];
}

function episodeFacts(seed: number, steps: number): DecryptedFact[] {
  const random = createRandom(seed);
  const memberCount = 2 + Math.floor(random() * 3);
  const memberIds = Array.from({ length: memberCount }, (_, index) => uid(index + 1));
  const facts: DecryptedFact[] = memberIds.map((userId, index) => membershipFact(index + 1, userId, "accepted"));
  let seq = memberCount;
  let expenseCounter = 0;
  let settlementCounter = 0;
  let guestCounter = 0;
  let invitedCounter = 0;
  const expenseIds: string[] = [];
  const settlementIds: string[] = [];
  const invitedIds: string[] = [];

  for (let step = 0; step < steps; step++) {
    const state = referenceFold(GROUP_ID, facts);
    const accepted = memberIds.filter((userId) => state.members.get(userId) === "accepted");
    const choices: Array<() => void> = [];

    if (accepted.length > 0) {
      choices.push(() => {
        expenseCounter += 1;
        const expenseId = eid(expenseCounter);
        const authorId = pick(random, accepted);
        const companions = shuffled(random, [...memberIds.filter((id) => id !== authorId), ...invitedIds]).slice(
          0,
          1 + Math.floor(random() * 2),
        );
        const participants: ParticipantV1[] = [
          { kind: "user", userId: authorId },
          ...companions.map((userId): ParticipantV1 => ({ kind: "user", userId })),
        ];
        if (random() < 0.45) {
          const reuse = guestCounter > 0 && random() < 0.5;
          guestCounter += reuse ? 0 : 1;
          const guestId = gid(reuse ? 1 + Math.floor(random() * guestCounter) : guestCounter);
          participants.push({ kind: "guest", guestId, displayName: "Convidado" });
        }
        const totalCents = 100 + Math.floor(random() * 9_900);
        const shares = evenSplit(totalCents, participants.length);
        const payers =
          participants.length < 2 || random() < 0.5
            ? [{ participantIndex: 0, amountCents: totalCents }]
            : [
                { participantIndex: 0, amountCents: totalCents - 1 },
                { participantIndex: 1, amountCents: 1 },
              ];
        const assignmentRoomId = random() < 0.15 ? ROOM_ID : null;
        const money = moneyOf(participants, shares, payers, totalCents, assignmentRoomId);
        facts.push(expenseFact(++seq, expenseId, 1, authorId, "active", money, encodeMoneyV1(money)));
        expenseIds.push(expenseId);
      });
    }

    const activeExpenses = expenseIds.flatMap((expenseId) => {
      const entry = state.expenses.get(expenseId);
      if (entry === undefined || entry.current === null || entry.current.lifecycle !== "active") return [];
      return [{ expenseId, entry, current: entry.current }];
    });
    if (activeExpenses.length > 0) {
      choices.push(() => {
        const { expenseId, entry, current } = pick(random, activeExpenses);
        const authorRoll = random();
        const authorId =
          authorRoll < 0.8
            ? (entry.creatorId ?? memberIds[0])
            : authorRoll < 0.95
              ? pick(random, peopleOn(state, current.money))
              : pick(random, memberIds);
        const formerUserIds = new Set(memberIds.filter((userId) => isFormerMemberOf(state, userId)));
        const preservedIndexes: number[] = [];
        current.money.participants.forEach((participant, index) => {
          if (participant.kind === "user") {
            if (formerUserIds.has(participant.userId)) preservedIndexes.push(index);
            return;
          }
          const claimerId = state.guestClaims.get(participant.guestId);
          if (claimerId !== undefined && formerUserIds.has(claimerId)) preservedIndexes.push(index);
        });

        let participants = current.money.participants;
        let shares: number[];
        let payers: { participantIndex: number; amountCents: number }[];
        if (preservedIndexes.length === 0) {
          participants = withOtherGuests(random, participants, guestCounter);
          const totalCents = 100 + Math.floor(random() * 9_900);
          shares = evenSplit(totalCents, participants.length);
          payers =
            participants.length < 2 || random() < 0.5
              ? [{ participantIndex: 0, amountCents: totalCents }]
              : [
                  { participantIndex: 0, amountCents: totalCents - 1 },
                  { participantIndex: 1, amountCents: 1 },
                ];
        } else {
          const preservedSet = new Set(preservedIndexes);
          const preservedSharesTotal = preservedIndexes.reduce((sum, index) => sum + current.money.shares[index], 0);
          const preservedPayers = current.money.payers.filter((payer) => preservedSet.has(payer.participantIndex));
          const preservedPaidTotal = preservedPayers.reduce((sum, payer) => sum + payer.amountCents, 0);
          const movableCount = current.money.participants.length - preservedIndexes.length;
          const free = movableCount === 0 ? 0 : 100 + Math.floor(random() * 9_900);
          const violating = random() < 0.3;
          const bump = violating ? 1 + Math.floor(random() * 50) : 0;
          const movableShares =
            movableCount === 0
              ? []
              : evenSplit(
                  Math.max(preservedSharesTotal, preservedPaidTotal) + free - preservedSharesTotal,
                  movableCount,
                );
          shares = [...current.money.shares];
          let movableCursor = 0;
          current.money.participants.forEach((_participant, index) => {
            if (preservedSet.has(index)) return;
            shares[index] = movableShares[movableCursor] ?? 0;
            movableCursor += 1;
          });
          if (violating) {
            shares[pick(random, preservedIndexes)] += bump;
          }
          const firstMovable = current.money.participants.findIndex((_participant, index) => !preservedSet.has(index));
          const totalAfter = shares.reduce((sum, share) => sum + share, 0);
          payers =
            movableCount === 0
              ? [...current.money.payers]
              : [...preservedPayers, { participantIndex: firstMovable, amountCents: totalAfter - preservedPaidTotal }];
        }

        const nextMoney = moneyOf(
          participants,
          shares,
          payers,
          shares.reduce((sum, share) => sum + share, 0),
          current.money.assignmentRoomId,
        );
        const versionNo = entry.lastVersionNo + (random() < 0.05 ? 0 : 1);
        facts.push(
          expenseFact(++seq, expenseId, versionNo, authorId, "active", nextMoney, encodeMoneyV1(nextMoney), {
            schemaVersion: random() < 0.08 ? 2 : 1,
            signatureValid: random() >= 0.04,
          }),
        );
      });
    }

    if (activeExpenses.length > 0) {
      choices.push(() => {
        const { expenseId, entry, current } = pick(random, activeExpenses);
        const authorRoll = random();
        const authorId =
          authorRoll < 0.8
            ? (entry.creatorId ?? memberIds[0])
            : authorRoll < 0.95
              ? pick(random, peopleOn(state, current.money))
              : pick(random, memberIds);
        facts.push(
          expenseFact(++seq, expenseId, entry.lastVersionNo + 1, authorId, "deleted", current.money, current.moneyJson),
        );
      });
    }

    const deletedExpenses = expenseIds.flatMap((expenseId) => {
      const entry = state.expenses.get(expenseId);
      if (entry === undefined || entry.current === null || entry.current.lifecycle !== "deleted") return [];
      return [{ expenseId, entry, current: entry.current }];
    });
    if (deletedExpenses.length > 0) {
      choices.push(() => {
        const { expenseId, entry, current } = pick(random, deletedExpenses);
        facts.push(
          expenseFact(
            ++seq,
            expenseId,
            entry.lastVersionNo + 1,
            entry.creatorId ?? memberIds[0],
            "active",
            current.money,
            current.moneyJson,
          ),
        );
      });
    }

    if (guestCounter > 0 && accepted.length > 0) {
      choices.push(() => {
        const guestId = gid(1 + Math.floor(random() * guestCounter));
        const onTheirBills = activeBillsOf(state, guestId).flatMap((money) => peopleOn(state, money));
        const pool = random() < 0.75 ? accepted.filter((userId) => !onTheirBills.includes(userId)) : accepted;
        if (pool.length === 0) return;
        facts.push(claimFact(++seq, guestId, pick(random, pool)));
      });
    }

    const displayedRows = referenceBalances(state);
    const debtors = displayedRows.filter((row) => row.kind === "user" && row.netCents < 0);
    const creditors = displayedRows.filter((row) => row.kind === "user" && row.netCents > 0);
    if (debtors.length > 0 && creditors.length > 0) {
      choices.push(() => {
        settlementCounter += 1;
        const settlementId = sid(settlementCounter);
        const debtor = pick(random, debtors);
        const creditor = pick(random, creditors);
        const payable = Math.min(-debtor.netCents, creditor.netCents);
        const roll = random();
        const mode = roll < 0.45 ? "capped" : roll < 0.65 ? "flagged" : "refused";
        const amountCents = mode === "capped" ? payable : payable + 1 + Math.floor(random() * 500);
        const authorId = roll < 0.5 ? debtor.participantId : creditor.participantId;
        const money: SettlementMoneyV1 = { v: 1, amountCents, allowOverpay: mode === "flagged" };
        facts.push(
          settlementFact(++seq, settlementId, "user", debtor.participantId, creditor.participantId, authorId, money),
        );
        settlementIds.push(settlementId);
      });
    }

    const guestDebtors = state.balances.filter((row) => row.kind === "guest" && row.netCents < 0);
    if (guestDebtors.length > 0 && creditors.length > 0) {
      choices.push(() => {
        settlementCounter += 1;
        const settlementId = sid(settlementCounter);
        const guest = pick(random, guestDebtors);
        const creditor = pick(random, creditors);
        const roll = random();
        const amountCents =
          roll < 0.6
            ? Math.max(1, Math.floor(-guest.netCents * (0.3 + random() * 0.7)))
            : -guest.netCents + 1 + Math.floor(random() * 200);
        const money: SettlementMoneyV1 = { v: 1, amountCents, allowOverpay: random() < 0.4 };
        facts.push(
          settlementFact(
            ++seq,
            settlementId,
            "guest",
            guest.participantId,
            creditor.participantId,
            creditor.participantId,
            money,
          ),
        );
        settlementIds.push(settlementId);
      });
    }

    if (settlementIds.length > 0) {
      choices.push(() => {
        const settlementId = pick(random, settlementIds);
        const record = state.settlements.get(settlementId);
        const roll = random();
        const authorId =
          record === undefined
            ? pick(random, memberIds)
            : roll < 0.6
              ? record.toUserId
              : roll < 0.85
                ? record.fromKind === "user"
                  ? record.fromId
                  : record.toUserId
                : pick(random, memberIds);
        facts.push(voidFact(++seq, settlementId, authorId));
      });
    }

    if (accepted.length > 1) {
      choices.push(() => {
        facts.push(membershipFact(++seq, pick(random, accepted), "departed"));
      });
    }

    const departedMembers = memberIds.filter((userId) => state.members.get(userId) === "departed");
    if (departedMembers.length > 0) {
      choices.push(() => {
        facts.push(membershipFact(++seq, pick(random, departedMembers), "accepted"));
      });
    }

    choices.push(() => {
      invitedCounter += 1;
      const userId = uid(900 + invitedCounter);
      invitedIds.push(userId);
      facts.push(membershipFact(++seq, userId, "invited"));
    });

    choices[Math.floor(random() * choices.length)]();
  }

  return facts;
}

describe("reference fold oracle", () => {
  it("never leaves a guest with money to receive when only what the app would send is recorded", () => {
    fc.assert(
      fc.property(
        fc.record({ seed: fc.nat(0x7fffffff), steps: fc.integer({ min: 0, max: 14 }) }),
        ({ seed, steps }) => {
          let state = emptyGroupLedgerState(GROUP_ID);
          for (const fact of episodeFacts(seed, steps)) {
            if (refusalToWrite(state, fact) !== null) continue;
            state = applyFact(state, fact);
            expect(balancesOf(state).filter(({ kind, netCents }) => kind === "guest" && netCents > 0)).toEqual([]);
          }
        },
      ),
      propertyConfig(100),
    );
  });

  it("agrees with the fold on every prefix of a generated guest-and-user episode", () => {
    fc.assert(
      fc.property(
        fc.record({ seed: fc.nat(0x7fffffff), steps: fc.integer({ min: 0, max: 14 }) }),
        ({ seed, steps }) => {
          const facts = episodeFacts(seed, steps);
          for (let count = 0; count <= facts.length; count++) {
            const prefix = facts.slice(0, count);
            const expected = referenceBalances(referenceFold(GROUP_ID, prefix));
            const actual = balancesOf(foldGroupLedger(GROUP_ID, prefix));
            expect(actual).toEqual(expected);
            expect(actual.reduce((sum, row) => sum + row.netCents, 0)).toBe(0);
          }
        },
      ),
      propertyConfig(100),
    );
  });

  it("moves a claimed guest's cents to the claimer and refuses a second claim on the same guest", () => {
    const alice = uid(1);
    const bruno = uid(2);
    const carla = uid(3);
    const guest = gid(1);
    const expense = eid(1);
    const money = moneyOf(
      [
        { kind: "user", userId: alice },
        { kind: "guest", guestId: guest, displayName: "Convidado" },
      ],
      [400, 600],
      [{ participantIndex: 0, amountCents: 1_000 }],
      1_000,
      null,
    );
    const facts: DecryptedFact[] = [
      membershipFact(1, alice, "accepted"),
      membershipFact(2, bruno, "accepted"),
      membershipFact(3, carla, "accepted"),
      expenseFact(4, expense, 1, alice, "active", money, encodeMoneyV1(money)),
      claimFact(5, guest, bruno),
      claimFact(6, guest, carla),
    ];
    const expected: BalanceRow[] = [
      { kind: "user", participantId: alice, netCents: 600 },
      { kind: "user", participantId: bruno, netCents: -600 },
    ];
    expect(referenceBalances(referenceFold(GROUP_ID, facts))).toEqual(expected);
    expect(balancesOf(foldGroupLedger(GROUP_ID, facts))).toEqual(expected);
  });

  it("freezes a departed member's net and refuses an edit that would move it", () => {
    const alice = uid(1);
    const bruno = uid(2);
    const expense = eid(1);
    const participants = [
      { kind: "user", userId: alice },
      { kind: "user", userId: bruno },
    ] satisfies ParticipantV1[];
    const first = moneyOf(participants, [500, 500], [{ participantIndex: 0, amountCents: 1_000 }], 1_000, null);
    const settled = moneyOf(participants, [300, 500], [{ participantIndex: 0, amountCents: 800 }], 800, null);
    const moved = moneyOf(participants, [400, 400], [{ participantIndex: 0, amountCents: 800 }], 800, null);
    const facts: DecryptedFact[] = [
      membershipFact(1, alice, "accepted"),
      membershipFact(2, bruno, "accepted"),
      expenseFact(3, expense, 1, alice, "active", first, encodeMoneyV1(first)),
      membershipFact(4, bruno, "departed"),
      expenseFact(5, expense, 2, alice, "active", settled, encodeMoneyV1(settled)),
      expenseFact(6, expense, 3, alice, "active", moved, encodeMoneyV1(moved)),
    ];
    const expected: BalanceRow[] = [
      { kind: "user", participantId: alice, netCents: 500 },
      { kind: "user", participantId: bruno, netCents: -500 },
    ];
    expect(referenceBalances(referenceFold(GROUP_ID, facts))).toEqual(expected);
    expect(balancesOf(foldGroupLedger(GROUP_ID, facts))).toEqual(expected);
  });

  it("caps a settlement at the debt and only lifts the cap with the overpay flag", () => {
    const alice = uid(1);
    const bruno = uid(2);
    const expense = eid(1);
    const money = moneyOf(
      [
        { kind: "user", userId: alice },
        { kind: "user", userId: bruno },
      ],
      [500, 500],
      [{ participantIndex: 0, amountCents: 1_000 }],
      1_000,
      null,
    );
    const facts: DecryptedFact[] = [
      membershipFact(1, alice, "accepted"),
      membershipFact(2, bruno, "accepted"),
      expenseFact(3, expense, 1, alice, "active", money, encodeMoneyV1(money)),
      settlementFact(4, sid(1), "user", bruno, alice, bruno, { v: 1, amountCents: 499, allowOverpay: false }),
      settlementFact(5, sid(2), "user", bruno, alice, bruno, { v: 1, amountCents: 2, allowOverpay: false }),
      settlementFact(6, sid(3), "user", bruno, alice, bruno, { v: 1, amountCents: 2, allowOverpay: true }),
    ];
    const expected: BalanceRow[] = [
      { kind: "user", participantId: alice, netCents: -1 },
      { kind: "user", participantId: bruno, netCents: 1 },
    ];
    expect(referenceBalances(referenceFold(GROUP_ID, facts))).toEqual(expected);
    expect(balancesOf(foldGroupLedger(GROUP_ID, facts))).toEqual(expected);
  });
});
