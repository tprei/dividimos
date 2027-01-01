import { useDraftStore } from "@/expenses/application/draft-store";
import { isSavedEdit, personIdsOf } from "@/expenses/domain/expense-draft";
import { peopleOfGroup } from "@/expenses/domain/group-people";
import type { WizardModes } from "@/expenses/domain/wizard-modes";
import { loadGroup } from "@/groups/application/load-group";
import { selectMoneyRead } from "@/groups/application/money-read";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { ExpenseType } from "@/ledger/domain/expense-record";
import type { Person } from "@/people/domain/person";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";

function isInConversation(): boolean {
  const groupId = useDraftStore.getState().expense?.groupId;
  return groupId !== undefined && useAppStore.getState().groups[groupId]?.group.kind === "dm";
}

function isRead(groupId: string): boolean {
  return selectMoneyRead(useAppStore.getState(), groupId) === "ready";
}

/**
 * Takes the bill to a group with everyone in it, divided among the people of its last bill. Members are known as soon
 * as the app opens, and guests and the last bill only once the group's bills are read, so until then the bill waits
 * for them. Tells whether it moved.
 */
export function takeBillToGroup(groupId: string, me: Person): boolean {
  const snapshot = useAppStore.getState().groups[groupId];
  if (!snapshot) return false;
  const awaitsGroupGuests = !isRead(groupId);
  const group = awaitsGroupGuests ? { ...snapshot, guests: [], lastBillPeople: [] } : snapshot;
  useDraftStore.getState().replacePeople(groupId, { ...peopleOfGroup(group, me), awaitsGroupGuests });
  return true;
}

/** Reads the group of a bill that waits for its guests. Fails when they are still not known after it. */
export async function readAwaitedGuests(groupId: string): Promise<void> {
  await loadGroup(groupId);
  // It joins a read already on its way, and the app can throw that one away for a newer answer about the group.
  if (!isRead(groupId)) await loadGroup(groupId);
  if (!isRead(groupId)) throw new RequestError("group_locked");
}

/** Divided equally among every member and nobody else, as a bill comes to a group whose bills were not read. */
function isAsItCame({ members }: GroupSnapshot, me: Person): boolean {
  const { participants, guests, splits, billSplits } = useDraftStore.getState();
  const everyMember = new Set([me.id, ...members.map(({ userId }) => userId)]);
  const isWithEveryone =
    guests.length === 0 &&
    participants.length === everyMember.size &&
    participants.every(({ id }) => everyMember.has(id));
  return (
    isWithEveryone &&
    splits.length === 0 &&
    billSplits.every(({ splitType }) => splitType === "equal") &&
    (billSplits.length === 0 || billSplits.length === participants.length)
  );
}

/**
 * Brings in who the bill waited for, once its group's bills are read. After a choice was made nobody comes in alone:
 * the guests show as out of the bill, one tap away. Tells whether the division started over.
 */
export function bringAwaitedGuests(me: Person): boolean {
  const { expense, awaitsGroupGuests, stopAwaitingGuests } = useDraftStore.getState();
  const snapshot = useAppStore.getState().groups[expense?.groupId ?? ""];
  if (!awaitsGroupGuests || !snapshot || !isRead(snapshot.group.id)) return false;
  if (isAsItCame(snapshot, me)) return takeBillToGroup(snapshot.group.id, me);
  stopAwaitingGuests();
  return false;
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
  draft.replacePeople(null, { participants: [me] });
}

/** Swaps one total for a list of items, or back, with the same people in the division. */
export function switchBillType(expenseType: ExpenseType, me: Person): void {
  const draft = useDraftStore.getState();
  const { expense, billSplits, participants, guests, awaitsGroupGuests } = draft;
  const group = useAppStore.getState().groups[expense?.groupId ?? ""];
  const includedIds = billSplits.length > 0 ? billSplits.map(({ userId }) => userId) : personIdsOf(draft);
  draft.setExpenseType(expenseType);
  if (!group || isSavedEdit(expense)) return;
  const everyone = peopleOfGroup(awaitsGroupGuests ? { ...group, guests: [], lastBillPeople: [] } : group, me);
  const held = new Set(personIdsOf(everyone));
  draft.replacePeople(group.group.id, {
    participants: [...everyone.participants, ...participants.filter(({ id }) => !held.has(id))],
    guests: [...everyone.guests, ...guests.filter(({ id }) => !held.has(id))],
    includedIds,
    awaitsGroupGuests,
  });
}

export function addPersonToBill(person: Person): void {
  leaveConversation();
  useDraftStore.getState().addParticipant(person);
}

/** Adds somebody new with no account, even when the group has a guest with that name. */
export function addGuestToBill(name: string, phone?: string): void {
  leaveConversation();
  useDraftStore.getState().addGuest(name, phone);
}
