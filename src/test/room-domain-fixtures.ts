import type {
  AssignmentBillBreakdown,
  CreateRoomInput,
  OpenedRoomSummary,
  RoomClaim,
  RoomItem,
  RoomParticipant,
  RoomSnapshot,
  RoomView,
} from "@/rooms/domain/room";
import type { HostRoomView } from "@/rooms/domain/room-bill";
import { person } from "@/test/store-fixtures";

type RoomLine = CreateRoomInput["items"][number];
type RoomHeader = CreateRoomInput["header"];

export function roomLine(description: string, priceCents: number, fields: Partial<RoomLine> = {}): RoomLine {
  return {
    description,
    quantityMilliunits: 1_000,
    unitPriceCents: priceCents,
    totalPriceCents: priceCents,
    splitMode: "per_unit",
    ...fields,
  };
}

export function roomHeader(title: string, fields: Partial<RoomHeader> = {}): RoomHeader {
  return {
    title,
    occurredOn: "2026-09-19",
    serviceFeeBasisPoints: 0,
    fixedFeeCents: 0,
    discountCents: 0,
    ...fields,
  };
}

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

export function hostRoomView(
  room: RoomSnapshot,
  fields: Partial<Pick<HostRoomView, "groupTarget" | "participantRefs">> = {},
): HostRoomView {
  return { role: "host", room, groupTarget: { kind: "new", name: "Jantar" }, participantRefs: [], ...fields };
}

export function guestRoomView(room: RoomSnapshot, selfParticipantId = "bia"): RoomView {
  return { role: "participant", room: { ...room, selfParticipantId } };
}

export function roomSummary(fields: Partial<OpenedRoomSummary> = {}): OpenedRoomSummary {
  return {
    id: "room-1",
    groupId: "g1",
    status: "open",
    revision: 1,
    locked: false,
    title: "Almoço",
    occurredOn: "2026-09-19",
    totalCents: 100,
    host: person(),
    createdAt: "2026-09-19T12:00:00.000Z",
    itemCount: 2,
    ownedItemCount: 0,
    claimers: [],
    expenseId: null,
    ...fields,
  };
}

type OpenedRoom = OpenedRoomSummary & { joined: boolean };

export function openRoom(fields: Partial<OpenedRoom> = {}): OpenedRoom {
  return { ...roomSummary(fields), joined: fields.joined ?? false };
}

export function roomBill(
  fields: Pick<AssignmentBillBreakdown, "participants" | "shares" | "payers" | "totalCents"> &
    Partial<AssignmentBillBreakdown>,
): AssignmentBillBreakdown {
  return {
    status: "active",
    versionNo: 1,
    title: "Almoço",
    occurredOn: "2026-09-19",
    items: [],
    itemAssignments: null,
    serviceFeeBasisPoints: 0,
    fixedFeeCents: 0,
    discountCents: 0,
    ...fields,
  };
}
