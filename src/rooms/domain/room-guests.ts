import type { GroupSnapshot } from "@/groups/domain/group";
import { claimerOf, isAcceptedMember } from "@/groups/domain/membership";
import { newGuestName } from "@/ledger/domain/guest-name";
import type { GroupGuest } from "@/ledger/domain/spending";
import type { Person } from "@/people/domain/person";
import type { RoomFinalizationParticipant, RoomParticipant } from "@/rooms/domain/room";

export interface KnownRoomGuest {
  guest: Pick<GroupGuest, "id" | "displayName">;
  /** Their account, once they claimed the guest. */
  claimer: Person | null;
}

export type RoomGuestPlace =
  | { kind: "new" }
  | ({ kind: "known" } & KnownRoomGuest)
  /** The guest the host picked is no longer who they were, so only the host can say. */
  | { kind: "asked" };

/** Somebody who came into the room without an account, and who they are in the group. */
export interface RoomGuest {
  participantId: string;
  /** What they typed to come into the room. */
  displayName: string;
  /** What the bill calls them as somebody new: "Ana 2" when the group already has an Ana. */
  newName: string;
  place: RoomGuestPlace;
  /** Everybody the host can say they are, besides somebody new. Nobody of the room who is already somebody else. */
  choices: readonly KnownRoomGuest[];
}

/** The guest the host tapped, and whether they already had an account then. Null for somebody new. */
export type RoomGuestPick = { guestId: string; claimed: boolean } | null;
export type RoomGuestPicks = ReadonlyMap<string, RoomGuestPick>;

export type RoomGroup = Pick<
  GroupSnapshot,
  "guests" | "members" | "formerMembers" | "departedMembers" | "formerGuests"
>;

/** Every guest of the group, and whoever was one until they claimed their place and is still a member. */
function knownGuestsOf(group: RoomGroup): KnownRoomGuest[] {
  return [
    ...group.guests.map((guest) => ({ guest, claimer: null })),
    ...group.formerGuests.flatMap((guest) => {
      const claimer = claimerOf(group, guest.id);
      return claimer && isAcceptedMember(group.members, claimer.id) ? [{ guest, claimer }] : [];
    }),
  ];
}

const personIdOf = ({ guest, claimer }: KnownRoomGuest) => claimer?.id ?? guest.id;

/**
 * Who the people of the room are in the group. Everybody is somebody new, whatever their name, until the host picks one
 * of the group's guests. When that guest makes an account before the bill is recorded, the host has to say it again.
 */
export function roomGuestsOf(
  {
    participants,
    routes,
    group,
  }: {
    participants: readonly RoomParticipant[];
    routes: readonly RoomFinalizationParticipant[];
    group: RoomGroup | null;
  },
  picks: RoomGuestPicks,
): RoomGuest[] {
  const withoutAccount = new Set(
    routes.flatMap(({ roomParticipantId, userId }) => (userId === null ? [roomParticipantId] : [])),
  );
  const inRoom = participants.filter(({ id, isGuest }) => isGuest && withoutAccount.has(id));
  const onBill = new Set(routes.flatMap(({ userId }) => userId ?? []));
  const candidates =
    group === null ? [] : knownGuestsOf(group).filter((candidate) => !onBill.has(personIdOf(candidate)));

  const seatOf = new Map<string, string>();
  const placeOf = ({ id }: RoomParticipant): RoomGuestPlace => {
    const pick = picks.get(id) ?? null;
    if (pick === null) return { kind: "new" };
    const known = candidates.find(
      ({ guest, claimer }) => guest.id === pick.guestId && (claimer !== null) === pick.claimed,
    );
    if (known === undefined || seatOf.has(personIdOf(known))) return { kind: "asked" };
    seatOf.set(personIdOf(known), id);
    return { kind: "known", ...known };
  };
  const placed = inRoom.map((person) => ({ person, place: placeOf(person) }));
  const groupGuests = group?.guests ?? [];
  const newcomers = placed.flatMap(({ person, place }) => (place.kind === "new" ? [person] : []));
  const newNames = newGuestNames(newcomers, groupGuests);
  const taken = [...groupGuests.map(({ displayName }) => displayName), ...newNames.values()];
  return placed.map(({ person, place }) => ({
    participantId: person.id,
    displayName: person.displayName,
    newName: newNames.get(person.id) ?? newGuestName(person.displayName, taken),
    place,
    choices: candidates.filter((candidate) => {
      const isFree = (seatOf.get(personIdOf(candidate)) ?? person.id) === person.id;
      return isFree && (candidate.claimer === null || candidate.guest.id === picks.get(person.id)?.guestId);
    }),
  }));
}

/** What the bill calls them. A guest of the group keeps the name they have there, whatever they typed in the room. */
export function recordedNameOf({ displayName, newName, place }: RoomGuest): string {
  if (place.kind === "asked") return displayName;
  return place.kind === "known" ? place.guest.displayName : newName;
}

/** Different names for the people of a room who are new in the group. */
export function newGuestNames(
  people: readonly Pick<RoomParticipant, "id" | "displayName">[],
  groupGuests: readonly Pick<GroupGuest, "displayName">[],
): ReadonlyMap<string, string> {
  const taken = groupGuests.map(({ displayName }) => displayName);
  return new Map(
    people.map(({ id, displayName }) => {
      const name = newGuestName(displayName, taken);
      taken.push(name);
      return [id, name];
    }),
  );
}
