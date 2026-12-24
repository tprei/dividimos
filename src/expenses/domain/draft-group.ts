type ExpenseGroupDecision =
  | { kind: "existing"; groupId: string }
  | { kind: "dm"; otherUserId: string }
  | { kind: "create"; name: string; memberIds: string[] }
  | { kind: "none" }
  | { kind: "invalid"; message: string };

interface GroupChoiceInput {
  selection: string | null;
  dmForced: boolean;
  otherUserIds: string[];
  hasGuests: boolean;
}

interface ExpenseGroupDecisionInput extends GroupChoiceInput {
  createGroupEnabled: boolean;
  createGroupName: string;
  defaultGroupName: string;
}

const DM_NEEDS_ONE_PERSON = "Conversa direta exige uma pessoa registrada.";
const NO_GROUP_CHOSEN = "Sem grupo escolhido e sem grupo novo marcado.";

export function isDirectPair(people: Pick<GroupChoiceInput, "otherUserIds" | "hasGuests">): boolean {
  return people.otherUserIds.length === 1 && !people.hasGuests;
}

export function effectiveGroupSelection(input: GroupChoiceInput): string | null {
  if (input.selection !== "dm" || input.dmForced) return input.selection;
  return isDirectPair(input) ? "dm" : null;
}

export function decideExpenseGroup(input: ExpenseGroupDecisionInput): ExpenseGroupDecision {
  const selection = effectiveGroupSelection(input);
  const { otherUserIds, hasGuests } = input;
  if (selection && selection !== "create" && selection !== "dm") {
    return { kind: "existing", groupId: selection };
  }
  const directPair = isDirectPair(input);
  if (selection === "dm" || (selection === null && directPair)) {
    if (!directPair) return { kind: "invalid", message: DM_NEEDS_ONE_PERSON };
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
