import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { encodeMoneyV1 } from "@/ledger/domain/fact-codec";
import type { DecryptedFact, MoneyV1 } from "@/ledger/domain/facts";
import { applyFact, applyFacts, emptyGroupLedgerState, type GroupLedgerState } from "@/ledger/domain/fold";
import { balancesOf, expenseShareOf, pairwiseEdgesOf } from "@/ledger/domain/group-balances";
import { groupSpendingOf } from "@/ledger/domain/group-spending";
import { transfersFromBalances } from "@/ledger/domain/transfers";
import { propertyConfig } from "@/test/property";
import { refusalToWrite } from "./new-write";
import {
  GROUP_ID,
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
  sid,
  uid,
  voidFact,
} from "./random-facts";

/** The account two people end up with, and the guest each one starts as. */
const GUESTS = new Map([
  [uid(8), gid(1)],
  [uid(9), gid(2)],
]);

/** What somebody does on the screen. People go by their account here, whether or not the group has it yet. */
type Tap =
  | {
      do: "save";
      expenseId: string;
      authorId: string;
      people: string[];
      shares: number[];
      payerId: string;
      openedBeforeClaim: boolean;
    }
  | { do: "delete" | "restore"; expenseId: string; authorId: string }
  | {
      do: "pay";
      paymentId: string;
      fromId: string;
      toId: string;
      authorId: string;
      amountCents: number;
      allowOverpay: boolean;
    }
  | { do: "undo"; paymentId: string; authorId: string }
  | { do: "enter" | "leave"; userId: string }
  | { do: "claim"; userId: string };

/** The same group twice: once with guests who claim their place at some point, once where they always had an account. */
interface Group {
  startsWithGuests: boolean;
  state: GroupLedgerState;
}

function guestIdIn(group: Group, userId: string): string | undefined {
  const guestId = group.startsWithGuests ? GUESTS.get(userId) : undefined;
  return guestId === undefined || group.state.guestClaims.has(guestId) ? undefined : guestId;
}

function moneyIn(group: Group, tap: Extract<Tap, { do: "save" }>): MoneyV1 {
  const listed = group.state.expenses.get(tap.expenseId)?.current?.money.participants ?? [];
  const participants = tap.people.map((userId): MoneyV1["participants"][number] => {
    const stillGuest = listed.find((person) => person.kind === "guest" && person.guestId === GUESTS.get(userId));
    if (tap.openedBeforeClaim && userId !== tap.payerId && stillGuest) return stillGuest;
    const guestId = guestIdIn(group, userId);
    return guestId === undefined ? { kind: "user", userId } : { kind: "guest", guestId, displayName: "Convidado" };
  });
  const totalCents = tap.shares.reduce((sum, share) => sum + share, 0);
  const payers = [{ participantIndex: tap.people.indexOf(tap.payerId), amountCents: totalCents }];
  return moneyOf(participants, tap.shares, payers, totalCents, null);
}

/** What this group's phones write for the tap. */
function factsOf(group: Group, tap: Tap, seq: number): DecryptedFact[] {
  switch (tap.do) {
    case "save":
    case "delete":
    case "restore": {
      const entry = group.state.expenses.get(tap.expenseId);
      const money = tap.do === "save" ? moneyIn(group, tap) : entry?.current?.money;
      if (money === undefined) return [];
      const lifecycle = tap.do === "delete" ? "deleted" : "active";
      const versionNo = (entry?.lastVersionNo ?? 0) + 1;
      return [expenseFact(seq, tap.expenseId, versionNo, tap.authorId, lifecycle, money, encodeMoneyV1(money))];
    }
    case "pay": {
      const { paymentId, fromId, toId, authorId, amountCents, allowOverpay } = tap;
      const guestId = guestIdIn(group, fromId);
      const [kind, id] = guestId === undefined ? ["user" as const, fromId] : ["guest" as const, guestId];
      return [settlementFact(seq, paymentId, kind, id, toId, authorId, { v: 1, amountCents, allowOverpay })];
    }
    case "undo":
      return [voidFact(seq, tap.paymentId, tap.authorId)];
    case "enter":
    case "leave":
      return [membershipFact(seq, tap.userId, tap.do === "enter" ? "accepted" : "departed")];
    case "claim": {
      const guestId = guestIdIn(group, tap.userId);
      if (guestId === undefined) return [];
      return [membershipFact(seq, tap.userId, "accepted"), claimFact(seq + 1, guestId, tap.userId)];
    }
  }
}

function tryOn(group: Group, tap: Tap, seq: number): { state: GroupLedgerState; refusal: string | null } {
  const facts = factsOf(group, tap, seq);
  const [first] = facts;
  const refusal = first === undefined ? null : refusalToWrite(group.state, first);
  return { state: applyFacts(group.state, facts), refusal };
}

/**
 * A bill stays deleted while somebody on it is out of the group. The fold looks for accounts on the bill first and for
 * moved balances second, so a bill that still lists a claimed guest is refused by the second rule.
 */
function reasonFor(tap: Tap, refusal: string | null): string | null {
  const somebodyLeft = tap.do === "restore" && refusal === "departed_member_net_change";
  return somebodyLeft ? "restore_participant_not_accepted" : refusal;
}

/** Everyone the tap is about, those the bill listed before it included. */
function peopleIn(withAccounts: Group, tap: Tap): string[] {
  const { expenses, settlements } = withAccounts.state;
  if ("userId" in tap) return [tap.userId];
  if ("expenseId" in tap) {
    const before = expenses.get(tap.expenseId)?.current?.participantUserIds ?? [];
    return tap.do === "save" ? [...before, ...tap.people] : before;
  }
  if (tap.do === "pay") return [tap.fromId, tap.toId];
  const payment = settlements.get(tap.paymentId);
  return payment === undefined ? [] : [payment.fromId, payment.toUserId];
}

/** What the screens read, with a guest who has not claimed yet under the account they will have. */
function shownBy({ state }: Group) {
  const accounts = new Map([...GUESTS].map(([userId, guestId]) => [guestId, userId]));
  const nameOf = (id: string) => accounts.get(id) ?? id;
  const byPerson = <Row>(rows: [string, Row][]) => Object.fromEntries(rows.sort(([a], [b]) => (a < b ? -1 : 1)));
  return {
    balances: byPerson(balancesOf(state).map((row) => [nameOf(row.participantId), row.netCents])),
    spending: byPerson(
      groupSpendingOf(state).participants.flatMap((row): [string, number[]][] =>
        row.shareCents === 0 && row.paidCents === 0
          ? []
          : [[nameOf(row.participantId), [row.shareCents, row.paidCents]]],
      ),
    ),
  };
}

function nextTap(
  random: () => number,
  guests: Group,
  withAccounts: Group,
  users: string[],
  ids: { bills: number; payments: number },
): Tap | null {
  const { state } = withAccounts;
  const everyone = [...users, ...GUESTS.keys()];
  const signedIn = everyone.filter((userId) => guestIdIn(guests, userId) === undefined);
  const authorId = pick(random, signedIn);
  const active = [...state.expenses].filter(([, { current }]) => current?.lifecycle === "active");
  const deleted = [...state.expenses].filter(([, { current }]) => current?.lifecycle === "deleted");
  const roll = random();

  if (roll < 0.55 || active.length === 0) {
    const isNew = roll < 0.27 || active.length === 0;
    const [expenseId, bill] = isNew ? [eid(ids.bills + 1), undefined] : pick(random, active);
    const before = random() < 0.75 ? (bill?.current?.participantUserIds ?? [authorId]) : [authorId];
    const people = [...new Set([...before, ...everyone.filter(() => random() < 0.35)])];
    const canPay = people.filter((userId) => signedIn.includes(userId));
    if (canPay.length === 0) return null;
    const shares = evenSplit(100 + Math.floor(random() * 9_900), people.length);
    if (random() < 0.4 && people.length > 1) {
      const moved = Math.floor(random() * (shares[0] + 1));
      shares[0] -= moved;
      shares[1] += moved;
    }
    return {
      do: "save",
      expenseId,
      authorId,
      people,
      shares,
      payerId: pick(random, canPay),
      openedBeforeClaim: random() < 0.25,
    };
  }
  if (roll < 0.62) return { do: "delete", expenseId: pick(random, active)[0], authorId };
  if (roll < 0.67)
    return deleted.length === 0 ? null : { do: "restore", expenseId: pick(random, deleted)[0], authorId };
  if (roll < 0.82) {
    const nets = balancesOf(state);
    const debtors = nets.filter(({ netCents }) => netCents < 0);
    const creditors = nets.filter(({ netCents, participantId }) => netCents > 0 && signedIn.includes(participantId));
    if (debtors.length === 0) return null;
    const { participantId: fromId, netCents } = pick(random, debtors);
    const toId = creditors.length > 0 && random() < 0.9 ? pick(random, creditors).participantId : authorId;
    const amountCents = random() < 0.5 ? -netCents : 1 + Math.floor(random() * (50 - netCents));
    const writer = signedIn.includes(fromId) ? pick(random, [fromId, toId, authorId]) : toId;
    return {
      do: "pay",
      paymentId: sid(ids.payments + 1),
      fromId,
      toId,
      authorId: writer,
      amountCents,
      allowOverpay: random() < 0.2,
    };
  }
  if (roll < 0.88)
    return ids.payments === 0
      ? null
      : { do: "undo", paymentId: sid(1 + Math.floor(random() * ids.payments)), authorId };
  if (roll < 0.93) return { do: state.members.get(authorId) === "accepted" ? "leave" : "enter", userId: authorId };
  const waiting = [...GUESTS].filter(
    ([userId, guestId]) =>
      guestIdIn(guests, userId) !== undefined &&
      [...guests.state.expenses.values()].some(
        ({ current }) =>
          current?.lifecycle === "active" &&
          current.money.participants.some((person) => person.kind === "guest" && person.guestId === guestId),
      ),
  );
  return waiting.length === 0 ? null : { do: "claim", userId: pick(random, waiting)[0] };
}

/** Records every payment the app suggests, each by somebody allowed to, and returns what is left to pay. */
function payEverything(start: GroupLedgerState) {
  let state = start;
  for (let payment = 1; ; payment++) {
    const [transfer] = transfersFromBalances(balancesOf(state));
    if (transfer === undefined) return balancesOf(state);
    const { fromKind, fromId, toId, amountCents } = transfer;
    const authorId = fromKind === "guest" ? toId : fromId;
    const paymentId = sid(9_000 + payment);
    const money = { v: 1, amountCents, allowOverpay: false } as const;
    state = applyFact(state, settlementFact(state.lastSeq + 1, paymentId, fromKind, fromId, toId, authorId, money));
    expect(state.settlements.get(paymentId)?.reason).toBeNull();
  }
}

describe("a claimed guest", () => {
  it("cannot be told apart from somebody who always had an account", () => {
    fc.assert(
      fc.property(fc.record({ seed: fc.nat(0x7fffffff), taps: fc.integer({ min: 4, max: 36 }) }), ({ seed, taps }) => {
        const random = createRandom(seed);
        const users = Array.from({ length: 2 + Math.floor(random() * 3) }, (_, index) => uid(index + 1));
        const guests: Group = { startsWithGuests: true, state: emptyGroupLedgerState(GROUP_ID) };
        const withAccounts: Group = { startsWithGuests: false, state: emptyGroupLedgerState(GROUP_ID) };
        const ids = { bills: 0, payments: 0 };
        let seq = 1;
        for (const userId of [...users, ...GUESTS.keys()]) {
          const fact = membershipFact(seq++, userId, "accepted");
          if (!GUESTS.has(userId)) guests.state = applyFact(guests.state, fact);
          withAccounts.state = applyFact(withAccounts.state, fact);
        }

        for (let count = 0; count < taps; count++) {
          const tap = nextTap(random, guests, withAccounts, users, ids);
          if (tap === null) continue;
          const aboutGuests = peopleIn(withAccounts, tap).some((userId) => guestIdIn(guests, userId) !== undefined);
          const [first, second] = [tryOn(guests, tap, seq), tryOn(withAccounts, tap, seq)];
          if (!aboutGuests || first.refusal === null) {
            expect([tap, reasonFor(tap, first.refusal)]).toEqual([tap, reasonFor(tap, second.refusal)]);
          }
          if (first.refusal !== null) continue;

          seq += 2;
          guests.state = first.state;
          withAccounts.state = second.state;
          if (tap.do === "save") ids.bills = Math.max(ids.bills, Number(tap.expenseId.slice(-12)));
          if (tap.do === "pay") ids.payments += 1;
          expect(shownBy(guests)).toEqual(shownBy(withAccounts));
          if ([...GUESTS.values()].every((guestId) => guests.state.guestClaims.has(guestId))) {
            expect(pairwiseEdgesOf(guests.state)).toEqual(pairwiseEdgesOf(withAccounts.state));
            for (const [userId] of GUESTS) {
              for (const expenseId of withAccounts.state.expenses.keys()) {
                expect(expenseShareOf(guests.state, expenseId, userId)).toEqual(
                  expenseShareOf(withAccounts.state, expenseId, userId),
                );
              }
            }
          }
        }
        if ([...guests.state.members.values()].every((status) => status === "accepted")) {
          expect(payEverything(guests.state)).toEqual([]);
        }
      }),
      { ...propertyConfig<[{ seed: number; taps: number }]>(200), examples: [[{ seed: 1416422772, taps: 16 }]] },
    );
  });
});
