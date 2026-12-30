import { loadGroup } from "@/groups/application/load-group";
import { selectMoneyRead } from "@/groups/application/money-read";
import { loadGroupKeys } from "@/keys/application/load-group-keys";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";

/**
 * Reads the group a room's bill goes to, with its bills and guests. A room has a page of its own, and whoever gets
 * there from the app left the keys of the groups behind, so they are read first. Without them a group shows no guests,
 * and somebody the group already has would be recorded as a new person.
 */
export async function loadRoomGroup(groupId: string): Promise<void> {
  await loadGroupKeys();
  await loadGroup(groupId);
  if (selectMoneyRead(useAppStore.getState(), groupId) !== "ready") throw new RequestError("group_locked");
}
