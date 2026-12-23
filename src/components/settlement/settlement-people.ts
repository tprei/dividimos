import type { GroupSnapshot } from "@/types/ledger";

export interface SettlementPerson {
  id: string;
  name: string;
  handle: string | null;
  avatarUrl: string | null;
  isGuest: boolean;
  /** Invited but has not accepted: `append_settlement` rejects them either way. */
  isPending: boolean;
  isDeparted: boolean;
}

/** Everyone a group's balances can name, those who left included. */
export function settlementPeople(
  snapshot: Pick<GroupSnapshot, "members" | "formerMembers" | "guests" | "formerGuests">,
): SettlementPerson[] {
  const guest = (id: string, name: string, isDeparted: boolean): SettlementPerson => ({
    id, name, handle: null, avatarUrl: null, isGuest: true, isPending: false, isDeparted,
  });
  return [
    ...snapshot.members.map(({ user, status }) => ({
      id: user.id, name: user.name, handle: user.handle, avatarUrl: user.avatarUrl,
      isGuest: false, isPending: status === "invited", isDeparted: false,
    })),
    ...snapshot.formerMembers.map((user) => ({
      id: user.id, name: user.name, handle: user.handle, avatarUrl: user.avatarUrl,
      isGuest: false, isPending: false, isDeparted: true,
    })),
    ...snapshot.guests.map(({ id, displayName }) => guest(id, displayName, false)),
    ...snapshot.formerGuests.map(({ id, displayName }) => guest(id, displayName, true)),
  ];
}

/** Why someone who left still has a balance here. */
export function departedStatus(person: SettlementPerson): string | undefined {
  if (!person.isDeparted) return undefined;
  return person.isGuest ? "Saldo congelado" : "saiu do grupo";
}
