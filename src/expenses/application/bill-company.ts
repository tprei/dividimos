import { useDraftStore } from "@/expenses/application/draft-store";
import type { WizardModes } from "@/expenses/domain/wizard-modes";
import { otherAcceptedMembers } from "@/groups/domain/membership";
import type { Person } from "@/people/domain/person";
import { useAppStore } from "@/store/app-store";

function isInConversation(): boolean {
  const groupId = useDraftStore.getState().expense?.groupId;
  return groupId !== undefined && useAppStore.getState().groups[groupId]?.group.kind === "dm";
}

/** Takes the bill to a group with everyone who already accepted it. */
export function takeBillToGroup(groupId: string, me: Person): void {
  const snapshot = useAppStore.getState().groups[groupId];
  if (!snapshot) return;
  const members = otherAcceptedMembers(snapshot.members, me.id).map((member) => member.user);
  useDraftStore.getState().replacePeople(groupId, [me, ...members]);
}

/** The group the bill was opened from answers "com quem", unless somebody was already chosen. */
export function joinEntryGroup({ dm, entryGroupId }: Pick<WizardModes, "dm" | "entryGroupId">, me: Person): void {
  if (!entryGroupId || dm) return;
  const { expense, groupPick, participants, guests } = useDraftStore.getState();
  const hasOthers = guests.length > 0 || participants.some((person) => person.id !== me.id);
  if (expense?.groupId || groupPick !== null || hasOthers) return;
  takeBillToGroup(entryGroupId, me);
}

/** A conversation is only for the two in it, so the bill leaves it as soon as somebody else comes in. */
function leaveConversation(): void {
  if (!isInConversation()) return;
  const draft = useDraftStore.getState();
  draft.setGroupSelection(null);
  draft.setCreateGroupEnabled(true);
}

/** Leaves the chosen group to pick people one by one. The other person of a conversation stays. */
export function leaveGroup(me: Person): void {
  const draft = useDraftStore.getState();
  if (!draft.expense?.groupId) return;
  if (isInConversation()) {
    leaveConversation();
    return;
  }
  draft.replacePeople(null, [me]);
  draft.setCreateGroupEnabled(true);
}

export function addPersonToBill(person: Person): void {
  leaveConversation();
  useDraftStore.getState().addParticipant(person);
}

export function addGuestToBill(name: string, phone?: string): void {
  leaveConversation();
  useDraftStore.getState().addGuest(name, phone);
}
