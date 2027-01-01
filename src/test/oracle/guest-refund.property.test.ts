import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { buildFactPayloads } from "@/ledger/domain/build-facts";
import { encodeMoneyV1 } from "@/ledger/domain/fact-codec";
import type { DecryptedFact, MoneyV1 } from "@/ledger/domain/facts";
import { applyFact, applyFacts, emptyGroupLedgerState, type GroupLedgerState } from "@/ledger/domain/fold";
import { balancesOf, expenseBalancesOf } from "@/ledger/domain/group-balances";
import { guestsOf, paymentsOf } from "@/ledger/domain/ledger-views";
import { refundBillId, refundBillOf, type HandedBack } from "@/ledger/domain/refund-bill";
import { agreedCorrections, guestRefunds, type GuestRefund } from "@/settlements/domain/guest-refund";
import { propertyConfig } from "@/test/property";
import { refusalToWrite } from "./new-write";
import {
  GROUP_ID,
  createRandom,
  eid,
  evenSplit,
  expenseFact,
  gid,
  membershipFact,
  moneyOf,
  pick,
  settlementFact,
  sid,
  uid,
  voidFact,
} from "./random-facts";

const USERS = [uid(1), uid(2), uid(3)];
const GUESTS = [gid(1), gid(2)];

function randomMoney(random: () => number, authorId: string): MoneyV1 {
  const users = USERS.filter((userId) => userId === authorId || random() < 0.5);
  const guests = GUESTS.filter(() => random() < 0.7);
  const shares = evenSplit(100 + Math.floor(random() * 9_900), users.length + guests.length);
  if (shares.length > 1) {
    const moved = Math.floor(random() * (shares[0] + 1));
    shares[0] -= moved;
    shares[shares.length - 1] += moved;
  }
  const totalCents = shares.reduce((sum, share) => sum + share, 0);
  return moneyOf(
    [
      ...users.map((userId) => ({ kind: "user" as const, userId })),
      ...guests.map((guestId) => ({ kind: "guest" as const, guestId, displayName: "Convidado" })),
    ],
    shares,
    [{ participantIndex: Math.floor(random() * users.length), amountCents: totalCents }],
    totalCents,
    null,
  );
}

function versionOf(
  state: GroupLedgerState,
  expenseId: string,
  authorId: string,
  lifecycle: "active" | "deleted",
  money: MoneyV1,
): DecryptedFact {
  const versionNo = (state.expenses.get(expenseId)?.lastVersionNo ?? 0) + 1;
  return expenseFact(state.lastSeq + 1, expenseId, versionNo, authorId, lifecycle, money, encodeMoneyV1(money));
}

/** What a bill adds to somebody's balance. */
function partOf(money: MoneyV1, userId: string): number {
  const index = money.participants.findIndex((person) => person.kind === "user" && person.userId === userId);
  if (index < 0) return 0;
  return (
    (money.payers.find(({ participantIndex }) => participantIndex === index)?.amountCents ?? 0) - money.shares[index]
  );
}

const netsOf = (state: GroupLedgerState) =>
  new Map(balancesOf(state).map(({ participantId, netCents }) => [participantId, netCents]));

/** Bills with guests on them, and guests paying whoever is owed. What the app would not send never happened. */
function randomTrip(random: () => number): GroupLedgerState {
  let state = applyFacts(
    emptyGroupLedgerState(GROUP_ID),
    USERS.map((userId, index) => membershipFact(index + 1, userId, "accepted")),
  );
  let bills = 0;
  let payments = 0;
  const attempt = (fact: DecryptedFact) => {
    if (refusalToWrite(state, fact) === null) state = applyFact(state, fact);
  };
  for (let step = 0; step < 14; step++) {
    const nets = balancesOf(state);
    const debtors = nets.filter(({ kind, netCents }) => kind === "guest" && netCents < 0);
    const received = [...state.settlements.values()].filter(({ voided }) => !voided);
    const roll = random();
    if (roll < 0.4 || debtors.length === 0) {
      const authorId = pick(random, USERS);
      const expenseId = eid(++bills);
      attempt(versionOf(state, expenseId, authorId, "active", randomMoney(random, authorId)));
    } else if (roll < 0.95 || received.length === 0) {
      const { participantId: guestId, netCents } = pick(random, debtors);
      const toUserId = pick(random, USERS);
      const amountCents = random() < 0.5 ? -netCents : 1 + Math.floor(random() * -netCents);
      const id = sid(++payments);
      const money = { v: 1, amountCents, allowOverpay: true } as const;
      attempt(settlementFact(state.lastSeq + 1, id, "guest", guestId, toUserId, toUserId, money));
    } else {
      const { settlementId, toUserId } = pick(random, received);
      attempt(voidFact(state.lastSeq + 1, settlementId, toUserId));
    }
  }
  return state;
}

/** The bill of what the viewer gives back beyond what they received, as the app builds it. */
function recordRefundBill(
  state: GroupLedgerState,
  viewerId: string,
  handedBack: readonly HandedBack[],
): GroupLedgerState {
  if (handedBack.length === 0) return state;
  const built = buildFactPayloads({
    ...refundBillOf(
      viewerId,
      handedBack.map((given) => ({ ...given, displayName: "Convidado" })),
      "2027-01-01",
    ),
    assignmentRoomId: null,
    mintGuestId: () => {
      throw new Error("every guest on it already has an id");
    },
  });
  if (!built.ok) throw new Error(built.issue.code);
  const bill = versionOf(state, refundBillId(eid(900)), viewerId, "active", built.value.money);
  expect(refusalToWrite(state, bill)).toBeNull();
  return applyFact(state, bill);
}

/** What the viewer's phone writes before the change, in the order it writes it. */
function correct(
  start: GroupLedgerState,
  viewerId: string,
  refunds: readonly GuestRefund[],
  handedBack: readonly HandedBack[],
): GroupLedgerState {
  let state = start;
  let recorded = 500;
  for (const { guestId, correction } of refunds) {
    if (correction === null) continue;
    for (const paymentId of correction.paymentIds) {
      state = applyFact(state, voidFact(state.lastSeq + 1, paymentId, viewerId));
      expect(state.settlements.get(paymentId)?.voided).toBe(true);
    }
    if (correction.keptCents === 0) continue;
    const id = sid(++recorded);
    const money = { v: 1, amountCents: correction.keptCents, allowOverpay: true } as const;
    state = applyFact(state, settlementFact(state.lastSeq + 1, id, "guest", guestId, viewerId, viewerId, money));
    expect(state.settlements.get(id)?.reason).toBeNull();
  }
  return recordRefundBill(state, viewerId, handedBack);
}

describe("a guest who already paid more than a changed bill leaves them owing", () => {
  it("is found exactly when the app would not send the change, which any viewer gets through with the whole refund", () => {
    fc.assert(
      fc.property(fc.nat(0x7fffffff), (seed) => {
        const random = createRandom(seed);
        const state = randomTrip(random);
        const active = [...state.expenses].filter(([, { current }]) => current?.lifecycle === "active");
        if (active.length === 0) return;
        const [expenseId, bill] = pick(random, active);
        const authorId = bill.creatorId ?? USERS[0];
        const before = bill.current?.money as MoneyV1;
        const deletes = random() < 0.4;
        const money = deletes ? before : randomMoney(random, authorId);
        const change = (from: GroupLedgerState) =>
          versionOf(from, expenseId, authorId, deletes ? "deleted" : "active", money);
        const shares = new Map(
          deletes
            ? []
            : money.participants.flatMap((person, index) =>
                person.kind === "guest" ? [[person.guestId, money.shares[index]] as const] : [],
              ),
        );
        const refusal = refusalToWrite(state, change(state));

        for (const viewerId of USERS) {
          const shown = {
            guests: guestsOf(state),
            balances: balancesOf(state),
            expenseBalances: expenseBalancesOf(state),
            payments: paymentsOf(state),
          };
          const refunds = guestRefunds(shown, viewerId, { expenseId, shares });
          expect(refusal).toBe(refunds.length > 0 ? "guest_would_be_owed" : null);
          for (const { guestId, paidCents, refundCents, returns } of refunds) {
            const receivedCents = shown.payments
              .filter(({ fromId, toUserId }) => fromId === guestId && toUserId === viewerId)
              .reduce((sum, { amountCents }) => sum + amountCents, 0);
            expect(paidCents).toBeGreaterThanOrEqual(refundCents);
            expect(returns.reduce((sum, { cents }) => sum + cents, 0)).toBe(refundCents);
            const own = returns.find(({ receiverId }) => receiverId === viewerId);
            expect(own?.cents ?? 0).toBe(Math.min(receivedCents, refundCents));
          }

          const { handedBack } = agreedCorrections(
            refunds,
            viewerId,
            { expenseId, shares },
            { shown: [], on: () => [] },
          );
          const corrected = correct(state, viewerId, refunds, handedBack);
          expect(refusalToWrite(corrected, change(corrected))).toBeNull();
          const after = applyFact(corrected, change(corrected));
          const [were, are] = [netsOf(state), netsOf(after)];
          for (const guestId of GUESTS) expect(are.get(guestId) ?? 0).toBeLessThanOrEqual(0);
          for (const { guestId } of refunds) expect(are.get(guestId) ?? 0).toBe(0);
          const refunded = refunds.reduce((sum, { refundCents }) => sum + refundCents, 0);
          for (const userId of USERS) {
            const moved = (deletes ? 0 : partOf(money, userId)) - partOf(before, userId);
            const returned = userId === viewerId ? refunded : 0;
            expect(are.get(userId) ?? 0).toBe((were.get(userId) ?? 0) + moved + returned);
          }
        }
      }),
      propertyConfig(200),
    );
  });
});
