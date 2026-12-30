import type { GroupSnapshot } from "@/groups/domain/group";
import type { ExpensePayload } from "@/ledger/domain/expense-record";
import type { PaymentRecord } from "@/ledger/domain/settlement-record";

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
  /** Their part of every bill in the group, with the change. */
  owesCents: number;
  paidCents: number;
  refundCents: number;
  receiverIds: string[];
  /** Null when what the viewer received does not cover the refund. */
  correction: GuestCorrection | null;
}

type GuestMoney = Pick<GroupSnapshot, "guests" | "balances" | "expenseBalances" | "payments">;

/** Each guest's part in a bill being saved. */
export function guestSharesOf({ participants, shares }: Pick<ExpensePayload, "participants" | "shares">): Map<string, number> {
  return new Map(
    participants.flatMap((participant, index) =>
      participant.kind === "guest" && participant.guestId !== null ? [[participant.guestId, shares[index]] as const] : [],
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

/** Undoes the newest payment that covers the refund alone, or the newest ones that cover it together. */
function correctionOf(received: readonly PaymentRecord[], refundCents: number): GuestCorrection | null {
  const alone = received.find(({ amountCents }) => amountCents >= refundCents);
  const paymentIds: string[] = [];
  let undoneCents = 0;
  for (const { id, amountCents } of alone ? [alone] : received) {
    if (undoneCents >= refundCents) break;
    paymentIds.push(id);
    undoneCents += amountCents;
  }
  return undoneCents < refundCents ? null : { paymentIds, keptCents: undoneCents - refundCents };
}

/** Who gets money back when a bill changes. A deleted bill leaves nobody with a part in it. */
export function guestRefunds(
  { guests, balances, expenseBalances, payments = [] }: GuestMoney,
  viewerId: string,
  { expenseId, shares }: { expenseId: string; shares: ReadonlyMap<string, number> },
): GuestRefund[] {
  return guests.flatMap(({ id: guestId }) => {
    const shareBefore = -netOf(expenseBalances?.[expenseId], guestId);
    const refundCents = netOf(balances, guestId) + shareBefore - (shares.get(guestId) ?? 0);
    if (refundCents <= 0) return [];
    const paid = payments.filter(({ fromId }) => fromId === guestId).sort(newestFirst);
    const paidCents = paid.reduce((sum, { amountCents }) => sum + amountCents, 0);
    return [{
      guestId,
      owesCents: paidCents - refundCents,
      paidCents,
      refundCents,
      receiverIds: [...new Set(paid.map(({ toUserId }) => toUserId))],
      correction: correctionOf(paid.filter(({ toUserId }) => toUserId === viewerId), refundCents),
    }];
  });
}
