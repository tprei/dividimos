import { allocateByWeights, allocateEvenly } from "@/shared/kernel/allocation";
import { parseAllocationPercentText } from "@/shared/kernel/decimal-text";
import { FULL_PERCENT_BASIS_POINTS } from "@/expenses/domain/item-division";
import { displayNames } from "@/people/domain/display-name";
import type { DivisionMethod } from "@/ledger/domain/expense-record";
import type { Person } from "@/people/domain/person";

export interface QuickSplitParticipant {
  id: string;
  name: string;
}

export function quickSplitParticipants(
  currentUserId: string,
  currentUserHandle: string | undefined,
  counterparty: Person,
): QuickSplitParticipant[] {
  const people = [{ id: currentUserId, name: "Você", handle: currentUserHandle }, counterparty];
  const labels = displayNames(people, { style: "short", viewerId: currentUserId });
  return people.map((person) => ({ id: person.id, name: labels.get(person.id) ?? person.name }));
}

export type QuickSplitShareAmounts = Array<{ userId: string; shareAmountCents: number }>;

export function percentageBasisPoints(
  splitMethod: DivisionMethod,
  myPercentage: string,
): number | null {
  if (splitMethod !== "percentage") return null;
  if (myPercentage === "") return 0;
  const parsed = parseAllocationPercentText(myPercentage);
  return parsed.ok ? parsed.value : null;
}

interface ComputeSharesArgs {
  totalCents: number;
  splitMethod: DivisionMethod;
  participants: QuickSplitParticipant[];
  percentageBasisPoints: number | null;
  myFixedCents: number;
  currentUserId: string;
  counterpartyId: string;
}

export function computeShares({
  totalCents,
  splitMethod,
  participants,
  percentageBasisPoints: myBasisPoints,
  myFixedCents,
  currentUserId,
  counterpartyId,
}: ComputeSharesArgs): QuickSplitShareAmounts | null {
  if (totalCents <= 0) return null;

  if (splitMethod === "equal") {
    const amountsRes = allocateEvenly(totalCents, participants.length);
    if (!amountsRes.ok) return null;
    const amounts = amountsRes.value;
    return participants.map((p, i) => ({
      userId: p.id,
      shareAmountCents: amounts[i],
    }));
  }

  if (splitMethod === "percentage") {
    if (myBasisPoints === null) return null;
    const amountsRes = allocateByWeights(totalCents, [
      myBasisPoints,
      FULL_PERCENT_BASIS_POINTS - myBasisPoints,
    ]);
    if (!amountsRes.ok) return null;
    const amounts = amountsRes.value;
    return [
      { userId: currentUserId, shareAmountCents: amounts[0] },
      { userId: counterpartyId, shareAmountCents: amounts[1] },
    ];
  }

  if (splitMethod === "fixed") {
    const otherAmount = totalCents - myFixedCents;
    if (otherAmount < 0) return null;
    return [
      { userId: currentUserId, shareAmountCents: myFixedCents },
      { userId: counterpartyId, shareAmountCents: otherAmount },
    ];
  }

  return null;
}

export function percentageWarning(
  splitMethod: DivisionMethod,
  basisPoints: number | null,
  myPercentage: string,
): string | null {
  if (splitMethod !== "percentage" || basisPoints !== null) return null;
  const parsed = parseAllocationPercentText(myPercentage);
  return parsed.ok === false && parsed.issue.code === "out_of_range"
    ? "Use de 0% a 100%"
    : "Use de 0% a 100%, com até duas casas";
}

export function fixedWarning(
  splitMethod: DivisionMethod,
  totalCents: number,
  myFixedCents: number,
): string | null {
  if (splitMethod !== "fixed" || totalCents <= 0) return null;
  if (myFixedCents > totalCents) return "Valor excede o total";
  return null;
}

interface IsValidSplitArgs {
  title: string;
  totalCents: number;
  shares: QuickSplitShareAmounts | null;
  isAmountValid: boolean;
}

export function isValidSplit({
  title,
  totalCents,
  shares,
  isAmountValid,
}: IsValidSplitArgs): boolean {
  if (!title.trim() || totalCents <= 0 || !shares || !isAmountValid) return false;
  const sum = shares.reduce((s, sh) => s + sh.shareAmountCents, 0);
  return Math.abs(sum - totalCents) <= 1;
}
