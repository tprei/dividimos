import { acceptedIn } from "@/groups/domain/membership";
import { useAppStore } from "@/stores/app-store";

export function acceptedGroupIds(viewerId: string): string[] {
  const { groups, groupOrder } = useAppStore.getState();
  return groupOrder.filter((groupId) => acceptedIn(groups[groupId]?.members, viewerId));
}
