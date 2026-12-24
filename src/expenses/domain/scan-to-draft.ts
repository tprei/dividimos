import type { DraftHeader, DraftItem } from "@/expenses/domain/expense-draft";
import type { Person } from "@/people/domain/person";
import type { Guest } from "./expense-draft";
import type { ScannedReceipt } from "./receipt";

export interface ScanDraftCandidate {
  expense: DraftHeader;
  items: DraftItem[];
  participants: Person[];
  guests: Guest[];
  occurredOn: string;
}

export function buildScanDraftCandidate(input: {
  result: ScannedReceipt;
  occurredOn: string;
  groupId: string | null;
  participants: Person[];
  guests: Guest[];
  creatorId: string;
  nowIso: string;
}): ScanDraftCandidate {
  const expenseId = crypto.randomUUID();
  const expense: DraftHeader = {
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
