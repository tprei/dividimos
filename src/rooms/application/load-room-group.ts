import { loadGroup } from "@/groups/application/load-group";
import { selectMoneyRead } from "@/groups/application/money-read";
import { loadGroupKeys } from "@/keys/application/load-group-keys";
import { ensureSessionAccountKeys } from "@/keys/application/unlock-account";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";

/**
 * Reads the group a room's bill goes to, with its bills and guests. A room has a page of its own, which starts without
 * the keys that opening the app loads, so they are read first. Without them a group shows no guests, and somebody the
 * group already has would be recorded as a new person.
 */
export async function loadRoomGroup(groupId: string): Promise<void> {
  await ensureSessionAccountKeys();
  await loadGroupKeys();
  await loadGroup(groupId);
  if (selectMoneyRead(useAppStore.getState(), groupId) !== "ready") throw new RequestError("group_locked");
}
