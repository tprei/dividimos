type BillGroupDecision =
  | { kind: "existing"; groupId: string }
  | { kind: "dm"; otherUserId: string }
  | { kind: "create"; name: string; memberIds: string[] }
  | { kind: "none" }
  | { kind: "invalid"; message: string };

interface BillGroupDecisionInput {
  selection: string | null;
  otherUserIds: string[];
  hasGuests: boolean;
  createGroupEnabled: boolean;
  createGroupName: string;
  defaultGroupName: string;
}

const DM_NEEDS_ONE_PERSON = "Conversa direta exige uma pessoa registrada.";
const NO_GROUP_CHOSEN = "Sem grupo escolhido e sem grupo novo marcado.";

export function decideBillGroup(input: BillGroupDecisionInput): BillGroupDecision {
  const { selection, otherUserIds, hasGuests } = input;
  if (selection && selection !== "create" && selection !== "dm") {
    return { kind: "existing", groupId: selection };
  }
  const isDirectPair = otherUserIds.length === 1 && !hasGuests;
  if (selection === "dm" || (selection === null && isDirectPair)) {
    if (!isDirectPair) return { kind: "invalid", message: DM_NEEDS_ONE_PERSON };
    return { kind: "dm", otherUserId: otherUserIds[0] };
  }
  const needsGroup = otherUserIds.length > 0 || hasGuests;
  if (selection === "create" || (selection === null && needsGroup)) {
    if (!input.createGroupEnabled) return { kind: "invalid", message: NO_GROUP_CHOSEN };
    return {
      kind: "create",
      name: input.createGroupName.trim() || input.defaultGroupName || "Novo grupo",
      memberIds: otherUserIds,
    };
  }
  return { kind: "none" };
}
