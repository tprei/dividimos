import {
  emptyDraft,
  newDraftId,
  type DraftChange,
  type DraftHeader,
  type ExpenseDraft,
} from "@/expenses/domain/expense-draft";
import { draftTotalCents } from "@/expenses/domain/expense-total";
import type { SpokenExpense } from "@/expenses/domain/parsed-expense";
import type { ExpenseType } from "@/ledger/domain/expense-record";
import type { Person } from "@/people/domain/person";

const MANUAL_ITEMIZED_FEE_BASIS_POINTS = 1000;

function newHeader(
  input: Pick<DraftHeader, "groupId" | "creatorId" | "title" | "expenseType"> & Partial<DraftHeader>,
): DraftHeader {
  const now = new Date().toISOString();
  return {
    id: newDraftId(),
    totalAmount: 0,
    serviceFeePercent: 0,
    serviceFeeBasisPoints: 0,
    fixedFees: 0,
    createdAt: now,
    updatedAt: now,
    ...input,
  };
}

export function startDraft(
  me: Person | null,
  input: { title: string; expenseType: ExpenseType; merchantName?: string; groupId?: string },
): ExpenseDraft {
  const feeBasisPoints = input.expenseType === "itemized" ? MANUAL_ITEMIZED_FEE_BASIS_POINTS : 0;
  return {
    ...emptyDraft(),
    expense: newHeader({
      groupId: input.groupId || "",
      creatorId: me?.id || "",
      expenseType: input.expenseType,
      title: input.title,
      merchantName: input.merchantName,
      serviceFeePercent: feeBasisPoints / 100,
      serviceFeeBasisPoints: feeBasisPoints,
    }),
    participants: me ? [me] : [],
  };
}

export function startDirectDraft(me: Person, groupId: string, counterparty: Person): ExpenseDraft {
  return {
    ...emptyDraft(),
    expense: newHeader({ groupId, creatorId: me.id, expenseType: "single_amount", title: "" }),
    participants: [me, counterparty],
  };
}

/** A recording never says a fee, so none is assumed. The 10% default belongs to the form that shows it. */
export function startSpokenDraft(me: Person, spoken: SpokenExpense, groupId: string | undefined): ExpenseDraft {
  const expense = newHeader({
    groupId: groupId || "",
    creatorId: me.id,
    expenseType: spoken.expenseType,
    title: spoken.title || "Despesa por voz",
    merchantName: spoken.merchantName ?? undefined,
    totalAmount: spoken.amountCents,
  });
  return {
    ...emptyDraft(),
    expense,
    totalAmountInput: spoken.expenseType === "single_amount" ? spoken.amountCents : 0,
    participants: [me],
    items: spoken.items.map((item) => ({
      id: newDraftId(),
      expenseId: expense.id,
      description: item.description,
      quantity: item.quantity,
      unitPriceCents: item.unitPriceCents,
      totalPriceCents: item.totalCents,
      createdAt: expense.createdAt,
    })),
  };
}

export function updateHeader(
  draft: ExpenseDraft,
  updates: Partial<DraftHeader> & { totalAmountInput?: number },
): DraftChange {
  if (!draft.expense) return {};
  const { totalAmountInput = draft.totalAmountInput, ...header } = updates;
  // Every fee amount reads the basis points, so a percent on its own must carry them along.
  const basisPoints =
    header.serviceFeePercent !== undefined && header.serviceFeeBasisPoints === undefined
      ? { serviceFeeBasisPoints: Math.round(header.serviceFeePercent * 100) }
      : {};
  const expense: DraftHeader = { ...draft.expense, ...header, ...basisPoints, updatedAt: new Date().toISOString() };
  const totalMoved =
    expense.expenseType !== draft.expense.expenseType ||
    draftTotalCents(draft) !== draftTotalCents({ ...draft, expense, totalAmountInput });
  return { expense, totalAmountInput, ...(totalMoved ? { payers: [] } : {}) };
}
