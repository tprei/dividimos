import { validateExpenseMoney, type ExpenseMoneyInput } from "@/expenses/domain/expense-money";
import {
  summarizeExpenseAllocations,
  type ExpenseAllocationIssue,
  type ExpenseItemAssignmentInput,
  type CanonicalGuestShareRow,
  type CanonicalPayerRow,
  type CanonicalShareRow,
  type ParticipantOrderEntry,
} from "@/expenses/domain/allocation-summary";
import type { ValidationResult } from "@/shared/kernel/result";
import { brandExpenseCents } from "@/shared/kernel/cents";
import type {
  ExpenseHeader,
  ExpenseItemAssignmentPayload,
  ExpenseItemPayload,
  ExpensePayerPayload,
  ExpensePayload,
  DivisionMethod,
  ParticipantRef,
} from "@/ledger/domain/expense-record";
import type { WireIssue } from "@/shared/kernel/wire";
import { peopleWithItems, sharesByPerson } from "@/expenses/domain/division";
import { personIdsOf, type ExpenseDraft } from "@/expenses/domain/expense-draft";
import { draftTotalCents } from "@/expenses/domain/expense-total";
import { formatExpenseQuantity, type ExpenseQuantity } from "@/shared/kernel/quantity";

export type DraftExpenseState = Pick<
  ExpenseDraft,
  | "expense"
  | "items"
  | "participants"
  | "guests"
  | "splits"
  | "billSplits"
  | "payers"
  | "totalAmountInput"
  | "receiptAccessKey"
>;

/** Leaves out whoever neither consumed nor paid, except who created the bill, which the ledger requires. */
export function withoutBystanders<Draft extends DraftExpenseState>(draft: Draft): Draft {
  const { expense, participants, guests, items, splits, billSplits, payers } = draft;
  if (!expense) return draft;
  const shares = sharesByPerson(expense, personIdsOf(draft), items, splits, billSplits);
  const paying = new Set(payers.filter((payer) => payer.amountCents > 0).map((payer) => payer.userId));
  const eating = peopleWithItems(splits);
  const takesPart = ({ id }: { id: string }) =>
    id === expense.creatorId || paying.has(id) || eating.has(id) || (shares.get(id) ?? 0) > 0;
  return { ...draft, participants: participants.filter(takesPart), guests: guests.filter(takesPart) };
}

function personIdsInRecordedOrder(draft: DraftExpenseState): string[] {
  const personIds = personIdsOf(draft);
  if (draft.expense?.expenseType !== "itemized") return personIds;
  const inBill = new Set(personIds);
  const recorded = draft.billSplits.map(({ userId }) => userId).filter((id) => inBill.has(id));
  const hasPart = new Set(recorded);
  let next = 0;
  return personIds.map((id) => (hasPart.has(id) ? recorded[next++] : id));
}

export function buildExpensePayload(
  state: DraftExpenseState,
  occurredOn: string,
): ValidationResult<{ header: ExpenseHeader; payload: ExpensePayload }, ExpenseAllocationIssue | WireIssue> {
  if (!state.expense) {
    return { ok: false, issue: { code: "incomplete_expense" } };
  }
  const { expense, items, participants, guests, billSplits, payers } = state;
  const splits = state.splits.filter((split) => split.computedAmountCents !== 0);

  const moneyInput: ExpenseMoneyInput = {
    expenseType: expense.expenseType,
    totalAmountCents: draftTotalCents(state),
    serviceFeeBasisPoints: expense.serviceFeeBasisPoints,
    fixedFeesCents: expense.fixedFees,
    discountCents: expense.discountCents,
    items: items.map((item) => ({
      description: item.description,
      quantity: formatExpenseQuantity(item.quantity as ExpenseQuantity),
      unitPriceCents: item.unitPriceCents,
      totalPriceCents: item.totalPriceCents,
    })),
  };

  const moneyResult = validateExpenseMoney(moneyInput, "draft");
  if (!moneyResult.ok) {
    return { ok: false, issue: moneyResult.issue };
  }

  const money = moneyResult.value;
  if (money.outcome !== "complete") {
    return { ok: false, issue: { code: "incomplete_expense" } };
  }

  const allPersonIds = personIdsInRecordedOrder(state);
  const consumption = sharesByPerson(expense, allPersonIds, items, splits, billSplits);
  const guestsById = new Map(guests.map((guest) => [guest.id, guest]));

  const participantOrder = allPersonIds.map((id): ParticipantOrderEntry =>
    guestsById.has(id) ? { kind: "guest", guestLocalId: id } : { kind: "user", userId: id },
  );

  const shares: CanonicalShareRow[] = participants.map((p) => ({
    userId: p.id,
    shareAmountCents: brandExpenseCents(consumption.get(p.id) ?? 0),
  }));

  const guestShares: CanonicalGuestShareRow[] = guests.map((g) => ({
    guestLocalId: g.id,
    shareAmountCents: brandExpenseCents(consumption.get(g.id) ?? 0),
  }));

  const activePayers: CanonicalPayerRow[] = payers
    .filter((payer) => payer.amountCents > 0)
    .map((payer) => ({
      userId: payer.userId,
      amountCents: brandExpenseCents(payer.amountCents),
    }));

  const participantUserIdSet = new Set(participants.map((p) => p.id));
  const itemAssignments: ExpenseItemAssignmentInput =
    expense.expenseType === "itemized"
      ? {
          kind: "detailed",
          itemIds: items.map((item) => item.id),
          rows: splits.map((split) => ({
            itemId: split.itemId,
            participant: participantUserIdSet.has(split.userId)
              ? { kind: "user" as const, userId: split.userId }
              : { kind: "guest" as const, guestLocalId: split.userId },
            amountCents: brandExpenseCents(split.computedAmountCents),
          })),
        }
      : { kind: "aggregate_only" };

  const summaryResult = summarizeExpenseAllocations({
    money,
    participantOrder,
    shares,
    guestShares,
    payers: activePayers,
    itemAssignments,
  });

  if (!summaryResult.ok) {
    return { ok: false, issue: summaryResult.issue };
  }

  const summary = summaryResult.value;

  if (summary.shareState !== "exact") {
    return { ok: false, issue: { code: "share_total_mismatch" } };
  }

  if (summary.payerState !== "exact") {
    return { ok: false, issue: { code: "payer_total_mismatch" } };
  }

  const header: ExpenseHeader = {
    occurredOn,
    title: expense.title.trim(),
    merchantName: expense.merchantName?.trim() || null,
    expenseType: expense.expenseType,
    totalCents: money.summary.totalAmountCents,
    serviceFeeBasisPoints: money.serviceFeeBasisPoints,
    fixedFeeCents: money.fixedFeesCents,
    discountCents: money.discountCents,
    receiptAccessKey: state.receiptAccessKey,
  };

  const payloadItems: ExpenseItemPayload[] = money.items.map((item, index) => ({
    description: item.description,
    quantityMilliunits: item.quantity,
    unitPriceCents: item.unitPriceCents,
    totalPriceCents: item.totalPriceCents,
    icon: items[index].icon,
  }));

  const payloadParticipants = allPersonIds.map((id): ParticipantRef => {
    const guest = guestsById.get(id);
    return guest === undefined
      ? { kind: "user", userId: id }
      : { kind: "guest", guestId: guest.remoteId ?? guest.mintedId ?? null, displayName: guest.name };
  });

  const payloadShares = allPersonIds.map((id) => consumption.get(id) ?? 0);

  const payloadPayers: ExpensePayerPayload[] = summary.payerRows.map((row) => ({
    participantIndex: allPersonIds.indexOf(row.userId),
    amountCents: row.amountCents as number,
  }));

  const payloadItemAssignments: ExpenseItemAssignmentPayload[] | null =
    expense.expenseType === "itemized"
      ? splits.map((split) => ({
          itemIndex: items.findIndex((item) => item.id === split.itemId),
          participantIndex: allPersonIds.indexOf(split.userId),
          amountCents: split.computedAmountCents,
        }))
      : null;

  // Recorded so an edit reopens the control the author used. Shares alone
  // cannot distinguish "split equally" from a custom split that happens to
  // come out even.
  const splitMethod: DivisionMethod | null =
    expense.expenseType === "single_amount"
      ? (state.billSplits[0]?.splitType ?? null)
      : null;

  return {
    ok: true,
    value: {
      header,
      payload: {
        items: payloadItems,
        participants: payloadParticipants,
        shares: payloadShares,
        payers: payloadPayers,
        itemAssignments: payloadItemAssignments,
        splitMethod,
      },
    },
  };
}
