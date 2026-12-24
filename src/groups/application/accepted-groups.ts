import { isAcceptedMember } from "@/groups/domain/membership";
import { useAppStore } from "@/store/app-store";

export function acceptedGroupIds(viewerId: string): string[] {
  const { groups, groupOrder } = useAppStore.getState();
  return groupOrder.filter((groupId) => isAcceptedMember(groups[groupId]?.members, viewerId));
}
