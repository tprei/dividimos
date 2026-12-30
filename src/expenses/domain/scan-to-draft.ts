import type { DraftHeader, DraftItem } from "@/expenses/domain/expense-draft";
import type { Person } from "@/people/domain/person";
import type { ScannedReceipt } from "./receipt";
import { receiptCharges } from "./receipt-charges";

export interface ScanDraftCandidate {
  expense: DraftHeader;
  items: DraftItem[];
  participants: Person[];
  occurredOn: string;
}

export function buildScanDraftCandidate(input: {
  result: ScannedReceipt;
  occurredOn: string;
  groupId: string | null;
  participants: Person[];
  creatorId: string;
  nowIso: string;
}): ScanDraftCandidate {
  const expenseId = crypto.randomUUID();
  const { serviceFeeBasisPoints, fixedFeesCents, discountCents } = receiptCharges(input.result.adjustments);
  const expense: DraftHeader = {
    id: expenseId,
    groupId: input.groupId ?? "",
    creatorId: input.creatorId,
    title: input.result.merchant || "Nota escaneada",
    merchantName: input.result.merchant || null,
    expenseType: "itemized",
    serviceFeeBasisPoints,
    fixedFees: fixedFeesCents,
    discountCents,
    createdAt: input.nowIso,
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
    occurredOn: input.occurredOn,
  };
}
