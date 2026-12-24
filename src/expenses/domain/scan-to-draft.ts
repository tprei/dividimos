import type { ExpenseDraft, DraftItem } from "@/expenses/domain/draft-expense";
import type { Person } from "@/people/domain/person";
import type { Guest } from "@/expenses/application/draft-store";
import type { ReceiptOcrResult } from "@/expenses/server/read-receipt";

export interface ScanDraftCandidate {
  expense: ExpenseDraft;
  items: DraftItem[];
  participants: Person[];
  guests: Guest[];
  occurredOn: string;
}

export function buildScanDraftCandidate(input: {
  result: ReceiptOcrResult;
  occurredOn: string;
  groupId: string | null;
  participants: Person[];
  guests: Guest[];
  creatorId: string;
  nowIso: string;
}): ScanDraftCandidate {
  const expenseId = crypto.randomUUID();
  const expense: ExpenseDraft = {
    id: expenseId,
    groupId: input.groupId ?? "",
    creatorId: input.creatorId,
    title: input.result.merchant || "Nota escaneada",
    merchantName: input.result.merchant || null,
    expenseType: "itemized",
    totalAmount: 0,
    serviceFeePercent: input.result.serviceFeeBasisPoints / 100,
    serviceFeeBasisPoints: input.result.serviceFeeBasisPoints,
    fixedFees: input.result.fixedFeesCents,
    createdAt: input.nowIso,
    updatedAt: input.nowIso,
  };

  const items: DraftItem[] = input.result.items.map((item) => ({
    id: crypto.randomUUID(),
    expenseId,
    description: item.description,
    quantity: item.quantity,
    unitPriceCents: item.unitPriceCents,
    totalPriceCents: item.totalCents,
    icon: item.icon,
    createdAt: input.nowIso,
  }));

  return {
    expense,
    items,
    participants: input.participants,
    guests: input.guests,
    occurredOn: input.occurredOn,
  };
}
