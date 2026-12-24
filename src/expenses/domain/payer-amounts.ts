import { allocateEvenly } from "@/shared/kernel/allocation";

export interface PayerAmount {
  userId: string;
  amountCents: number;
}

export function storedPayerAmounts(payers: readonly PayerAmount[]): Map<string, number> {
  return new Map(
    payers.filter((payer) => payer.amountCents > 0).map((payer) => [payer.userId, payer.amountCents] as const),
  );
}

export function amountLeftForPayer(payers: readonly PayerAmount[], userId: string, grandTotal: number): number {
  const othersTotal = payers
    .filter((payer) => payer.userId !== userId)
    .reduce((sum, payer) => sum + payer.amountCents, 0);
  return grandTotal - othersTotal;
}

export function evenPayerAmounts(grandTotal: number, participantIds: readonly string[]): Map<string, number> | null {
  const even = allocateEvenly(grandTotal, participantIds.length);
  if (!even.ok) return null;
  const amounts = new Map<string, number>();
  participantIds.forEach((id, index) => amounts.set(id, even.value[index]));
  return amounts;
}

export function hasPayerAmount(userCents: number, storeAmount: number): boolean {
  return userCents > 0 || storeAmount > 0;
}

export function offersAmountFill(hasValue: boolean, othersFilled: boolean, remainingCents: number): boolean {
  return !hasValue && othersFilled && remainingCents > 0;
}
