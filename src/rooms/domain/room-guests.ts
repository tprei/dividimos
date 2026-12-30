import type { GroupGuest } from "@/ledger/domain/spending";
import { foldForSearch } from "@/people/domain/person-search";
import type { RoomFinalizationParticipant, RoomParticipant } from "@/rooms/domain/room";

/** Somebody who came into the room without an account, with the guest of the group they are. Null for somebody new. */
export interface RoomGuest {
  participantId: string;
  displayName: string;
  groupGuest: GroupGuest | null;
}

/** What the host said about people of the room: the id of a guest of the group, or null for somebody new. */
export type RoomGuestPicks = ReadonlyMap<string, string | null>;

/** A guest of the group is one person, so picking them for somebody takes them from anybody else. */
export function withRoomGuestPick(picks: RoomGuestPicks, participantId: string, guestId: string | null): RoomGuestPicks {
  const others = [...picks].filter(([, picked]) => picked === null || picked !== guestId);
  return new Map([...others, [participantId, guestId]]);
}

/**
 * Who in the room is already a guest of the group. The host's word comes first. Without it, a name that only
 * one person has on each side is taken for the same person, and the review shows it before anything is recorded.
 */
export function roomGuestsOf(
  { participants, routes, groupGuests }: {
    participants: readonly RoomParticipant[];
    routes: readonly RoomFinalizationParticipant[];
    groupGuests: readonly GroupGuest[];
  },
  picks: RoomGuestPicks,
): RoomGuest[] {
  const withoutAccount = new Set(routes.flatMap(({ roomParticipantId, userId }) => (userId === null ? [roomParticipantId] : [])));
  const inRoom = participants.filter(({ id, isGuest }) => isGuest && withoutAccount.has(id));
  const picked = new Set(inRoom.flatMap(({ id }) => picks.get(id) ?? []));
  const only = <Someone extends { displayName: string }>(people: readonly Someone[], displayName: string): Someone | null => {
    const named = people.filter((person) => foldForSearch(person.displayName) === foldForSearch(displayName));
    return named.length === 1 ? named[0] : null;
  };
  return inRoom.map(({ id: participantId, displayName }) => {
    const pick = picks.get(participantId);
    if (pick !== undefined) {
      return { participantId, displayName, groupGuest: groupGuests.find(({ id }) => id === pick) ?? null };
    }
    const sameName = only(inRoom, displayName) && only(groupGuests, displayName);
    return { participantId, displayName, groupGuest: sameName && !picked.has(sameName.id) ? sameName : null };
  });
}
