import { paymentOf, subjectIdsOf } from "@/conversations/domain/event-payload";
import type { EventRow } from "@/conversations/domain/timeline";
import type { GroupPerson } from "@/groups/domain/event-names";

const CAME_OR_WENT = ["member_joined", "member_left", "guest_claimed"];

/** Whose faces stand beside a row: whoever paid, whoever came or left, or who did it. */
export function facesOf(events: EventRow, personOf: (id: string) => GroupPerson | null): GroupPerson[] {
  const [event] = events;
  let ids: readonly (string | null)[] = [event.actorId];
  if (event.kind === "settlement_recorded") ids = [paymentOf(event)?.payer.id ?? event.actorId];
  if (CAME_OR_WENT.includes(event.kind)) ids = [...new Set(events.flatMap(subjectIdsOf))];
  return ids.flatMap((id) => {
    if (id === null) return [];
    const person = personOf(id);
    if (person) return [person];
    const actor = events.find(({ actorId }) => actorId === id)?.actor;
    return actor ? [{ ...actor, isGuest: false }] : [];
  });
}
