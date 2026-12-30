import { equalBillSplits } from "@/expenses/domain/edit-bill-split";
import { centsAbove, equalItemSplits } from "@/expenses/domain/edit-items";
import type { DraftChange, DraftSplit, ExpenseDraft } from "@/expenses/domain/expense-draft";
import type { Person } from "@/people/domain/person";

export interface BillPeopleIds {
  userIds: readonly string[];
  guestIds: readonly string[];
}

export function guestCountedTwice(
  { userIds, guestIds }: BillPeopleIds,
  recordedUserIds: readonly string[],
  claims: ReadonlyMap<string, string>,
): string | undefined {
  const tookAnotherPlace = new Set(
    [...claims].flatMap(([guestId, claimerId]) => (guestIds.includes(guestId) ? [] : [claimerId])),
  );
  return guestIds.find((guestId) => {
    const claimerId = claims.get(guestId);
    return (
      claimerId !== undefined &&
      userIds.includes(claimerId) &&
      !recordedUserIds.includes(claimerId) &&
      !tookAnotherPlace.has(claimerId)
    );
  });
}

export function handOverGuestPlace(draft: ExpenseDraft, guestId: string, person: Person): DraftChange {
  const { participants, guests, items, splits, billSplits, totalAmountInput } = draft;
  return {
    participants: participants.some(({ id }) => id === person.id) ? participants : [...participants, person],
    guests: guests.filter((guest) => guest.id !== guestId),
    splits: items.flatMap((item) =>
      joinParts(
        splits.filter(({ itemId }) => itemId === item.id),
        guestId,
        person.id,
        (personIds) => equalItemSplits(item, personIds, centsAbove(items, item.id)),
      ),
    ),
    billSplits: joinParts(billSplits, guestId, person.id, (personIds) => equalBillSplits(totalAmountInput, personIds)),
  };
}

function areWithinOne(parts: readonly number[]): boolean {
  return Math.max(...parts) - Math.min(...parts) <= 1;
}

function isEvenlyDivided(splits: readonly DraftSplit[]): boolean {
  const cents = splits.map(({ computedAmountCents }) => computedAmountCents);
  const hasTotal = cents.some((amount) => amount > 0);
  return areWithinOne(splits.map(({ value }) => Math.round(value * 100))) || (hasTotal && areWithinOne(cents));
}

function joinParts<Split extends DraftSplit>(
  splits: readonly Split[],
  guestId: string,
  personId: string,
  divideEvenly: (personIds: string[]) => Split[],
): Split[] {
  const guestPart = splits.find(({ userId }) => userId === guestId);
  const ownPart = splits.find(({ userId }) => userId === personId);
  if (guestPart === undefined || ownPart === undefined) {
    return splits.map((split) => (split === guestPart ? { ...split, userId: personId } : split));
  }
  const kept = splits.filter((split) => split !== guestPart);
  if (isEvenlyDivided(splits)) return divideEvenly(kept.map(({ userId }) => userId));
  return kept.map((split) =>
    split === ownPart
      ? {
          ...split,
          value: split.value + guestPart.value,
          computedAmountCents: split.computedAmountCents + guestPart.computedAmountCents,
        }
      : split,
  );
}
