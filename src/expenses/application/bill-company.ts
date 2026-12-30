import { useDraftStore } from "@/expenses/application/draft-store";
import { fromGroup, guestNamed, guestsForNextBill, isNewGuest } from "@/expenses/domain/group-guest";
import type { WizardModes } from "@/expenses/domain/wizard-modes";
import { loadGroup } from "@/groups/application/load-group";
import { selectMoneyRead } from "@/groups/application/money-read";
import { otherAcceptedMembers } from "@/groups/domain/membership";
import type { Person } from "@/people/domain/person";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";

function isInConversation(): boolean {
  const groupId = useDraftStore.getState().expense?.groupId;
  return groupId !== undefined && useAppStore.getState().groups[groupId]?.group.kind === "dm";
}

/**
 * Takes the bill to a group with everyone who accepted it and its last guests. Members are known as soon as the app
 * opens, and guests only once the group's bills are read, so until then the bill waits for them. Tells whether it moved.
 */
export function takeBillToGroup(groupId: string, me: Person): boolean {
  const state = useAppStore.getState();
  const snapshot = state.groups[groupId];
  if (!snapshot) return false;
  const members = otherAcceptedMembers(snapshot.members, me.id).map((member) => member.user);
  const { guests, replacePeople } = useDraftStore.getState();
  const unread = selectMoneyRead(state, groupId) !== "ready";
  replacePeople(groupId, [me, ...members], guestsForNextBill(unread ? [] : snapshot.guests, guests), unread);
  return true;
}

/** Reads the group of a bill that waits for its guests. Fails when they are still not known after it. */
export async function readAwaitedGuests(groupId: string): Promise<void> {
  const known = () => selectMoneyRead(useAppStore.getState(), groupId) === "ready";
  await loadGroup(groupId);
  // It joins a read already on its way, and the app can throw that one away for a newer answer about the group.
  if (!known()) await loadGroup(groupId);
  if (!known()) throw new RequestError("group_locked");
}

/** Brings in the guests a bill waited for, once its group's bills are read. */
export function bringAwaitedGuests(): void {
  const { expense, awaitsGroupGuests, welcomeGroupGuests } = useDraftStore.getState();
  const state = useAppStore.getState();
  const snapshot = state.groups[expense?.groupId ?? ""];
  if (!awaitsGroupGuests || !snapshot || selectMoneyRead(state, snapshot.group.id) !== "ready") return;
  welcomeGroupGuests(snapshot.guests);
}

/** The group the bill was opened from answers "com quem", unless somebody was already chosen. Tells whether it did. */
export function joinEntryGroup({ dm, entryGroupId }: Pick<WizardModes, "dm" | "entryGroupId">, me: Person): boolean {
  if (!entryGroupId || dm) return false;
  const { expense, groupPick, participants, guests } = useDraftStore.getState();
  const hasOthers = guests.length > 0 || participants.some((person) => person.id !== me.id);
  if (expense?.groupId || groupPick !== null || hasOthers) return false;
  return takeBillToGroup(entryGroupId, me);
}

/** A conversation is only for the two in it, so the bill leaves it as soon as somebody else comes in. */
function leaveConversation(): void {
  if (!isInConversation()) return;
  useDraftStore.getState().setGroupSelection(null);
}

/** Leaves the chosen group, and its guests, to pick people one by one. The other person of a conversation stays. */
export function leaveGroup(me: Person): void {
  const draft = useDraftStore.getState();
  if (!draft.expense?.groupId) return;
  if (isInConversation()) {
    leaveConversation();
    return;
  }
  draft.replacePeople(null, [me], draft.guests.filter(isNewGuest));
}

export function addPersonToBill(person: Person): void {
  leaveConversation();
  useDraftStore.getState().addParticipant(person);
}

/** Adds somebody with no account by name. A name the bill's group already has is that same guest. */
export function addGuestToBill(name: string, phone?: string): void {
  leaveConversation();
  const { expense, addGuest, addGroupGuest } = useDraftStore.getState();
  const known = guestNamed(useAppStore.getState().groups[expense?.groupId ?? ""]?.guests ?? [], name);
  if (known) addGroupGuest(fromGroup(known));
  else addGuest(name, phone);
}
