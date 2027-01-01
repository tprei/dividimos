import type { ExpenseHeader, ExpensePayload } from "@/ledger/domain/expense-record";

export interface HandedBack {
  guestId: string;
  cents: number;
}

const MARK_AT = 14;
const MARK = "8";

/** The id of a bill that records money given back to guests. Ids made at random have a 4 in that place. */
export function refundBillId(randomId: string): string {
  return `${randomId.slice(0, MARK_AT)}${MARK}${randomId.slice(MARK_AT + 1)}`;
}

/** Whether a bill records money given back to guests, which nobody spent. */
export function isRefundBill(expenseId: string): boolean {
  return expenseId[MARK_AT] === MARK;
}

export function refundBillOf(
  giverId: string,
  handedBack: readonly (HandedBack & { displayName: string })[],
  occurredOn: string,
): { header: ExpenseHeader; payload: ExpensePayload } {
  const totalCents = handedBack.reduce((sum, { cents }) => sum + cents, 0);
  const receivers = handedBack.length === 1 ? handedBack[0].displayName : `${handedBack.length} convidados`;
  return {
    header: {
      occurredOn,
      title: `Devolução pra ${receivers}`,
      merchantName: null,
      expenseType: "single_amount",
      totalCents,
      serviceFeeBasisPoints: 0,
      fixedFeeCents: 0,
      discountCents: 0,
    },
    payload: {
      items: [],
      participants: [
        { kind: "user", userId: giverId },
        ...handedBack.map(({ guestId, displayName }) => ({ kind: "guest" as const, guestId, displayName })),
      ],
      shares: [0, ...handedBack.map(({ cents }) => cents)],
      payers: [{ participantIndex: 0, amountCents: totalCents }],
      itemAssignments: null,
      splitMethod: "fixed",
    },
  };
}
