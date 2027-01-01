import { addGuestToBill, takeBillToGroup } from "@/expenses/application/bill-company";
import { useDraftStore } from "@/expenses/application/draft-store";
import type { SpokenExpense } from "@/expenses/domain/parsed-expense";
import type { ResolvedParticipant } from "@/expenses/ui/voice/voice-review";
import type { Person } from "@/people/domain/person";

/** Replaces the draft with the bill that was spoken and the people it names. */
export function startBillFromVoice(
  result: SpokenExpense,
  people: ResolvedParticipant[],
  { me, groupId }: { me: Person; groupId: string | undefined },
): void {
  const draft = useDraftStore.getState();
  draft.setCurrentUser(me);
  draft.hydrateFromVoice(result, groupId);

  for (const person of people) {
    if (person.type === "member") {
      draft.addParticipant({
        id: person.userId,
        handle: person.handle,
        name: person.name,
        avatarUrl: person.avatarUrl ?? null,
        isBot: false,
      });
    } else if (person.guestId !== undefined) {
      draft.addGroupGuest({ id: person.guestId, name: person.name, remoteId: person.guestId });
    } else {
      addGuestToBill(person.name);
    }
  }

  // A recording that names nobody is for everyone in the group it started from.
  if (groupId && people.length === 0) takeBillToGroup(groupId, me);
}
