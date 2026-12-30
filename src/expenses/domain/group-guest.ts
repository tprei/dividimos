import type { Guest } from "@/expenses/domain/expense-draft";
import type { GroupGuest } from "@/ledger/domain/spending";
import { foldForSearch } from "@/people/domain/person-search";

/** A guest the group already has, on a new bill as the same person. */
export function fromGroup({ id, displayName }: GroupGuest): Guest {
  return { id, name: displayName, remoteId: id };
}

/** Typed for this bill, so no group knows them yet. */
export function isNewGuest({ remoteId }: Guest): boolean {
  return remoteId === null;
}

/** Two bills that say "João" in one group mean the same João, however it was typed. */
export function guestNamed(guests: readonly GroupGuest[], name: string): GroupGuest | undefined {
  const wanted = foldForSearch(name);
  return guests.find(({ displayName }) => foldForSearch(displayName) === wanted);
}

/** Who was on the group's last bill comes along, and a typed name the group knows is that guest. */
export function guestsForNextBill(groupGuests: readonly GroupGuest[], guests: readonly Guest[]): Guest[] {
  const typed = guests.filter(isNewGuest).map((guest) => ({ guest, known: guestNamed(groupGuests, guest.name) }));
  const named = new Set(typed.map(({ known }) => known?.id));
  return [
    ...groupGuests.filter(({ id, onLastBill }) => onLastBill || named.has(id)).map(fromGroup),
    ...typed.filter(({ known }) => known === undefined).map(({ guest }) => guest),
  ];
}

/** The group's guests who are not on the bill, each one tap away from it. */
export function guestsLeftOut(groupGuests: readonly GroupGuest[], guests: readonly Guest[]): Guest[] {
  const onBill = new Set(guests.map(({ id }) => id));
  return groupGuests.filter(({ id }) => !onBill.has(id)).map(fromGroup);
}
