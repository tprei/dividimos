import { personIn, type GroupPerson } from "@/groups/domain/event-names";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { Transfer } from "@/ledger/domain/balances";
import type { Person } from "@/people/domain/person";

export type PaymentPerson = Pick<Person, "id" | "name" | "avatarUrl">;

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

type PeopleById = ReadonlyMap<string, SettlementPerson>;
type Status = Pick<SettlementPerson, "isPending" | "isDeparted">;

const PRESENT: Status = { isPending: false, isDeparted: false };
const DEPARTED: Status = { isPending: false, isDeparted: true };

/** Everyone who can have a balance in the group, including those who left. */
export function settlementPeople({
  members,
  formerMembers,
  guests,
  formerGuests,
}: Pick<GroupSnapshot, "members" | "formerMembers" | "guests" | "formerGuests">): SettlementPerson[] {
  const user = ({ id, name, handle, avatarUrl }: (typeof formerMembers)[number], status: Status) => ({
    id,
    name,
    handle,
    avatarUrl,
    isGuest: false,
    ...status,
  });
  const guest = ({ id, displayName }: { id: string; displayName: string }, status: Status) => ({
    id,
    name: displayName,
    handle: null,
    avatarUrl: null,
    isGuest: true,
    ...status,
  });
  return [
    ...members.map((member) => user(member.user, { isPending: member.status === "invited", isDeparted: false })),
    ...formerMembers.map((person) => user(person, DEPARTED)),
    ...guests.map((person) => guest(person, PRESENT)),
    ...formerGuests.map((person) => guest(person, DEPARTED)),
  ];
}

const UNKNOWN_NAME = "Participante";

export function personOf(group: GroupSnapshot | undefined, id: string): GroupPerson {
  return personIn(group, id) ?? { id, name: UNKNOWN_NAME, avatarUrl: null, isBot: false, isGuest: false };
}

/** Why someone who left still has a balance here. */
export function departedStatus(person: SettlementPerson): string | undefined {
  if (!person.isDeparted) return undefined;
  return person.isGuest ? "Saldo congelado" : "saiu do grupo";
}

export function counterpartyIdOf(transfer: Transfer, meId: string): string {
  return transfer.fromId === meId ? transfer.toId : transfer.fromId;
}

/** Pix and "registrar" work between two accepted members, never with a guest or someone who left. */
export function canSettleInApp(transfer: Transfer, people: PeopleById): boolean {
  return [transfer.fromId, transfer.toId].every((id) => {
    const person = people.get(id);
    return person !== undefined && !person.isGuest && !person.isPending && !person.isDeparted;
  });
}

/** A guest pays in person, so the one who receives can record it. */
export function canReceiveFromGuest(transfer: Transfer, people: PeopleById, meId: string): boolean {
  const from = people.get(transfer.fromId);
  return (
    transfer.fromKind === "guest" &&
    transfer.toId === meId &&
    transfer.amountCents > 0 &&
    from !== undefined &&
    from.isGuest &&
    !from.isDeparted
  );
}
