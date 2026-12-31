import type { Guest } from "@/expenses/domain/expense-draft";
import { newGuestName } from "@/ledger/domain/guest-name";
import type { GroupGuest } from "@/ledger/domain/spending";

/** A guest the group already has, on a new bill as the same person. */
export function fromGroup({ id, displayName }: GroupGuest): Guest {
  return { id, name: displayName, remoteId: id };
}

/** Typed for this bill, so no group knows them yet. */
export function isNewGuest({ remoteId }: Guest): boolean {
  return remoteId === null;
}

/** Whoever was typed with the name of another guest gets a number, and loses it when the bill leaves that group. */
export function tellGuestsApart(guests: Guest[], groupGuests: readonly GroupGuest[]): Guest[] {
  const onBill = new Set(guests.flatMap(({ id, mintedId }) => [id, mintedId]));
  const taken = [
    ...groupGuests.filter(({ id }) => !onBill.has(id)).map(({ displayName }) => displayName),
    ...guests.filter((guest) => !isNewGuest(guest)).map(({ name }) => name),
  ];
  const apart = guests.map((guest) => {
    if (!isNewGuest(guest)) return guest;
    const { typedName = guest.name, ...typed } = guest;
    const name = newGuestName(typedName, taken);
    taken.push(name);
    if (name === guest.name) return guest;
    return name === typedName ? { ...typed, name } : { ...typed, name, typedName };
  });
  return apart.some((guest, index) => guest !== guests[index]) ? apart : guests;
}
