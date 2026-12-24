import type { GroupSnapshot } from "@/groups/domain/group";
import type { RequestErrorCode } from "@/shared/kernel/request-error";
import type { AppState } from "@/store/app-store";
import type { ResourceReadState } from "@/shared/kernel/read-state";
import { memberOf } from "@/groups/domain/membership";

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
    if (!snapshot || snapshot.group.kind !== "dm") continue;
    const { dmUserA, dmUserB } = snapshot.group;
    if (
      (dmUserA === meId && dmUserB === counterpartyId) ||
      (dmUserA === counterpartyId && dmUserB === meId)
    ) {
      if (snapshot.dmState !== "declined") return snapshot;
      if (declined === null) declined = snapshot;
    }
  }
  return declined;
}

/**
 * What the caller's own membership in a DM is, as far as authoritative data
 * shows. Missing or malformed membership is never "accepted": the compose and
 * payment actions depend on this, so an unreadable group must fail closed.
 */
export type DmMembershipView =
  | { status: "loading" }
  | { status: "error"; code: RequestErrorCode }
  | { status: "absent" }
  | { status: "invited"; invitedBy: string | null }
  | { status: "accepted" };

export function selectDmMembership(
  snapshot: GroupSnapshot | undefined,
  meId: string,
  read: ResourceReadState,
): DmMembershipView {
  if (snapshot === undefined) {
    if (read.status === "error") return { status: "error", code: read.code };
    // Only a completed read can prove the group is genuinely gone.
    return read.status === "ready" ? { status: "absent" } : { status: "loading" };
  }

  const mine = memberOf(snapshot.members, meId);
  if (mine === undefined) return { status: "absent" };
  if (mine.status === "accepted") return { status: "accepted" };
  if (mine.status === "invited") {
    return { status: "invited", invitedBy: mine.invitedBy };
  }
  // An unrecognised status is malformed data, not consent.
  return { status: "absent" };
}
