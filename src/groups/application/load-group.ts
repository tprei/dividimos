import { readGroup } from "@/groups/application/read-group";
import { groupRefreshStarted } from "@/groups/application/group-read-connections";

export function loadGroup(groupId: string): Promise<void> {
  groupRefreshStarted.call(groupId);
  return readGroup(groupId);
}
