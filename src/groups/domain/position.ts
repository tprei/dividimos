import type { GroupSnapshot } from "@/groups/domain/group";
import { userNetCents } from "@/ledger/domain/fold";

/** What someone has to receive in the group. Negative when they owe. */
export function groupNetCents(snapshot: Pick<GroupSnapshot, "balances">, userId: string): number {
  return userNetCents(snapshot.balances, userId);
}
