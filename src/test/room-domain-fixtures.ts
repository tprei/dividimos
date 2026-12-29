import type { RoomClaim, RoomItem, RoomParticipant, RoomSnapshot, RoomView } from "@/rooms/domain/room";

export function fixtureItem(id: string, ordinal: number, overrides: Partial<RoomItem> = {}): RoomItem {
  return {
    id,
    ordinal,
    revision: 1,
    description: id,
    quantityMilliunits: 1_000,
    unitPriceCents: 900,
    totalPriceCents: 900,
    splitMode: "shared",
    ...overrides,
  };
}

export function fixturePerson(id: string, ordinal: number, overrides: Partial<RoomParticipant> = {}): RoomParticipant {
  return {
    id,
    ordinal,
    displayName: id,
    avatarUrl: null,
    isGuest: false,
    removed: false,
    erased: false,
    done: false,
    ...overrides,
  };
}

export function fixtureClaim(itemId: string, participantId: string, ticks = 120_000): RoomClaim {
  return { itemId, participantId, ticks };
}

export function fixtureRoom(overrides: Partial<RoomSnapshot> & Pick<RoomSnapshot, "items">): RoomSnapshot {
  return {
    id: "room",
    revision: 1,
    status: "open",
    title: "Jantar",
    occurredOn: "2026-12-24",
    serviceFeeBasisPoints: 0,
    fixedFeeCents: 0,
    discountCents: 0,
    totalCents: overrides.items.reduce((sum, item) => sum + item.totalPriceCents, 0),
    selfParticipantId: "ana",
    participants: [fixturePerson("ana", 0), fixturePerson("bia", 1), fixturePerson("caio", 2)],
    claims: [],
    topic: null,
    ...overrides,
  };
}

export function hostRoomView(room: RoomSnapshot): RoomView {
  return { role: "host", room, groupTarget: { kind: "new", name: "Jantar" }, participantRefs: [] };
}

export function guestRoomView(room: RoomSnapshot, selfParticipantId = "bia"): RoomView {
  return { role: "participant", room: { ...room, selfParticipantId } };
}
