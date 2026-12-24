import type { GroupSnapshot } from "@/groups/domain/group";
import type { Transfer } from "@/ledger/domain/balances";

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
export function settlementPeople(
  { members, formerMembers, guests, formerGuests }: Pick<
    GroupSnapshot,
    "members" | "formerMembers" | "guests" | "formerGuests"
  >,
): SettlementPerson[] {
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

export function counterpartyIdOf(transfer: Transfer, meId: string): string {
  return transfer.fromId === meId ? transfer.toId : transfer.fromId;
}

/** The transfers the viewer can pay or collect here: with someone who accepted the group and is still in it. */
export function myOpenTransfers(transfers: readonly Transfer[], people: PeopleById, meId: string): Transfer[] {
  return transfers.filter((transfer) => {
    if (transfer.fromKind !== "user") return false;
    if (transfer.fromId !== meId && transfer.toId !== meId) return false;
    const other = people.get(counterpartyIdOf(transfer, meId));
    return other !== undefined && !other.isGuest && !other.isPending && !other.isDeparted;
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
