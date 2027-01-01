import type { GroupSnapshot } from "@/groups/domain/group";
import type { ExpensePayload } from "@/ledger/domain/expense-record";
import { balancesOf, expenseBalancesOf } from "@/ledger/domain/group-balances";
import { guestsOf, paymentsOf } from "@/ledger/domain/ledger-views";
import type { AgreedCorrections, PaymentChange, PaymentRecord } from "@/ledger/domain/settlement-record";
import type { DebtAfter } from "@/settlements/domain/debts-after";

/** How to put a guest's payments right: these are undone, and what stays of them is recorded again as one. */
export interface GuestCorrection {
  paymentIds: string[];
  keptCents: number;
}

/**
 * A guest who already paid more than a changed bill leaves them owing. The app cannot pay a guest back, so the
 * ledger refuses the change until whoever received the money returns the difference and corrects the payment.
 */
export interface GuestRefund {
  guestId: string;
  paidCents: number;
  refundCents: number;
  /** Who gives the refund back. Whatever the viewer received goes first, and others give only what is missing. */
  returns: { receiverId: string; cents: number }[];
  /** How the viewer's part is corrected. Null when they received nothing from the guest. */
  correction: GuestCorrection | null;
  /** What the viewer gives back beyond what they received. Only whoever received a payment can correct it. */
  beyondReceivedCents: number;
}

type LedgerMoney = Pick<GroupSnapshot, "guests" | "balances" | "expenseBalances" | "payments">;

/** The debts a dialog showed, and how to work them out again on the money of another ledger. */
export interface ShownDebts {
  shown: readonly DebtAfter[];
  on: (money: LedgerMoney) => readonly DebtAfter[];
}

/** A bill as it will be saved. A deleted one leaves nobody with a part in it. */
export interface BillShares {
  expenseId: string;
  shares: ReadonlyMap<string, number>;
}

/** The server corrects at most this many payments in one write. */
export const MAX_CORRECTED_PAYMENTS = 200;

/** The corrections, payment by payment. Only the last one keeps something, because the refund takes the others whole. */
export function paymentChanges(refunds: readonly GuestRefund[]): PaymentChange[] {
  return refunds.flatMap(
    ({ correction }) =>
      correction?.paymentIds.map((paymentId, place, { length }) => ({
        paymentId,
        keptCents: place === length - 1 ? correction.keptCents : 0,
      })) ?? [],
  );
}

/** Who has to correct a payment before the bill can change. Undefined when the viewer can do it all. */
export function receiverToAsk(refunds: readonly GuestRefund[], viewerId: string): string | undefined {
  return refunds.flatMap(({ returns }) => returns).find(({ receiverId }) => receiverId !== viewerId)?.receiverId;
}

/** Each guest's part in a bill being saved. */
export function guestSharesOf({
  participants,
  shares,
}: Pick<ExpensePayload, "participants" | "shares">): Map<string, number> {
  return new Map(
    participants.flatMap((participant, index) =>
      participant.kind === "guest" && participant.guestId !== null
        ? [[participant.guestId, shares[index]] as const]
        : [],
    ),
  );
}

function netOf(rows: GroupSnapshot["balances"] | undefined, guestId: string): number {
  return rows?.find(({ kind, participantId }) => kind === "guest" && participantId === guestId)?.netCents ?? 0;
}

function newestFirst(a: PaymentRecord, b: PaymentRecord): number {
  if (a.createdAt !== b.createdAt) return a.createdAt > b.createdAt ? -1 : 1;
  return a.id > b.id ? -1 : 1;
}

/** The first amount that covers the refund alone, or the first ones that cover it together, or all of them. */
function coveringOf<Paid extends { amountCents: number }>(paid: readonly Paid[], refundCents: number): Paid[] {
  const alone = paid.find(({ amountCents }) => amountCents >= refundCents);
  if (alone) return [alone];
  let coveredCents = 0;
  return paid.filter(({ amountCents }) => {
    const needed = coveredCents < refundCents;
    if (needed) coveredCents += amountCents;
    return needed;
  });
}

function totalOf(paid: readonly { amountCents: number }[]): number {
  return paid.reduce((sum, { amountCents }) => sum + amountCents, 0);
}

function byReceiver(paid: readonly PaymentRecord[]): { receiverId: string; amountCents: number }[] {
  const totals = new Map<string, number>();
  for (const { toUserId, amountCents } of paid) totals.set(toUserId, (totals.get(toUserId) ?? 0) + amountCents);
  return Array.from(totals, ([receiverId, amountCents]) => ({ receiverId, amountCents }));
}

/** The viewer gives back all they can, because their own payments are the only ones they can correct. */
function returnsOf(paid: readonly PaymentRecord[], viewerId: string, refundCents: number): GuestRefund["returns"] {
  const totals = byReceiver(paid);
  const own = totals.filter(({ receiverId }) => receiverId === viewerId);
  const missingCents = Math.max(refundCents - totalOf(own), 0);
  const others = totals.filter(({ receiverId }) => receiverId !== viewerId);
  const returns: GuestRefund["returns"] = [];
  let leftCents = refundCents;
  for (const { receiverId, amountCents } of [...own, ...(missingCents > 0 ? coveringOf(others, missingCents) : [])]) {
    const cents = Math.min(amountCents, leftCents);
    returns.push({ receiverId, cents });
    leftCents -= cents;
  }
  return returns;
}

function correctionOf(received: readonly PaymentRecord[], refundCents: number): GuestCorrection | null {
  if (received.length === 0) return null;
  const undone = coveringOf(received, refundCents);
  return { paymentIds: undone.map(({ id }) => id), keptCents: Math.max(totalOf(undone) - refundCents, 0) };
}

function numbersRead(refunds: readonly GuestRefund[], debts: readonly DebtAfter[]): string {
  return JSON.stringify([refunds, debts.map(({ from, to, amountCents }) => [from.id, to.id, amountCents])]);
}

/**
 * What the person agrees to by confirming these refunds and debts. They are worked out again on the ledger the write
 * goes to, and another bill, payment or claim that changes any amount or person stops it.
 */
export function agreedCorrections(
  refunds: readonly GuestRefund[],
  viewerId: string,
  bill: BillShares,
  debts: ShownDebts,
): AgreedCorrections {
  const shown = numbersRead(refunds, debts.shown);
  return {
    changes: paymentChanges(refunds),
    handedBack: refunds.flatMap(({ guestId, beyondReceivedCents }) =>
      beyondReceivedCents > 0 ? [{ guestId, cents: beyondReceivedCents }] : [],
    ),
    shown,
    holdOn: (state) => {
      const money: LedgerMoney = {
        guests: guestsOf(state),
        balances: balancesOf(state),
        expenseBalances: expenseBalancesOf(state),
        payments: paymentsOf(state),
      };
      return numbersRead(guestRefunds(money, viewerId, bill), debts.on(money)) === shown;
    },
  };
}

/** Who gets money back when a bill changes. */
export function guestRefunds(
  { guests, balances, expenseBalances, payments = [] }: LedgerMoney,
  viewerId: string,
  { expenseId, shares }: BillShares,
): GuestRefund[] {
  return guests.flatMap(({ id: guestId }) => {
    const shareBefore = -netOf(expenseBalances?.[expenseId], guestId);
    const loweredCents = shareBefore - (shares.get(guestId) ?? 0);
    const refundCents = netOf(balances, guestId) + loweredCents;
    if (loweredCents <= 0 || refundCents <= 0) return [];
    const paid = payments.filter(({ fromId }) => fromId === guestId).sort(newestFirst);
    const received = paid.filter(({ toUserId }) => toUserId === viewerId);
    return [
      {
        guestId,
        paidCents: totalOf(paid),
        refundCents,
        returns: returnsOf(paid, viewerId, refundCents),
        correction: correctionOf(received, refundCents),
        beyondReceivedCents: Math.max(refundCents - totalOf(received), 0),
      },
    ];
  });
}
