import type { Guest } from "@/expenses/domain/expense-draft";
import type { GroupGuest } from "@/ledger/domain/spending";

/** A guest the group already has, on a new bill as the same person. */
export function fromGroup({ id, displayName }: GroupGuest): Guest {
  return { id, name: displayName, remoteId: id };
}

/** Typed for this bill, so no group knows them yet. */
export function isNewGuest({ remoteId }: Guest): boolean {
  return remoteId === null;
}
