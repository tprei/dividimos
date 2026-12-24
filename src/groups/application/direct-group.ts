import type { GroupSnapshot } from "@/groups/domain/group";
import type { AppState } from "@/store/app-store";
import { isAcceptedMember, memberOf } from "@/groups/domain/membership";
import type { Person } from "@/people/domain/person";

function isPair({ kind, dmUserA, dmUserB }: GroupSnapshot["group"], userId: string, otherId: string): boolean {
  return (
    kind === "dm" &&
    ((dmUserA === userId && dmUserB === otherId) || (dmUserA === otherId && dmUserB === userId))
  );
}

export function findDmGroup(
  state: AppState,
  meId: string,
  counterpartyId: string,
): GroupSnapshot | null {
  // An active pair outranks the declined copy; the closed one is reached
  // through its ?groupId link.
  let declined: GroupSnapshot | null = null;
  for (const groupId of state.groupOrder) {
    const snapshot = state.groups[groupId];
    if (!snapshot || !isPair(snapshot.group, meId, counterpartyId)) continue;
    if (snapshot.dmState !== "declined") return snapshot;
    declined ??= snapshot;
  }
  return declined;
}

/**
 * The group behind a conversation. The list links a declined copy by its group
 * id, which only counts when it names this pair with the viewer accepted.
 */
export function selectDirectGroup(
  state: AppState,
  counterpartyId: string,
  linkedGroupId: string | null,
): GroupSnapshot | null {
  const meId = state.me?.id;
  if (meId === undefined) return null;
  const linked = linkedGroupId === null ? undefined : state.groups[linkedGroupId];
  if (linked && isPair(linked.group, meId, counterpartyId) && isAcceptedMember(linked.members, meId)) return linked;
  return findDmGroup(state, meId, counterpartyId);
}

export type DirectCounterparty = { person: Person; status: "accepted" | "invited" | "departed" };

/** The other person of a conversation, kept after they leave so the history has a name. */
export function directCounterparty(dm: GroupSnapshot, counterpartyId: string): DirectCounterparty | null {
  const member = memberOf(dm.members, counterpartyId);
  if (member) return { person: member.user, status: member.status === "invited" ? "invited" : "accepted" };
  const person = dm.dmCounterparty ?? dm.formerMembers.find(({ id }) => id === counterpartyId);
  return person ? { person, status: "departed" } : null;
}
