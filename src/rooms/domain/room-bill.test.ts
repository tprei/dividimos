import { describe, expect, it } from "vitest";
import { planRoomFinalize, previewRoomDivision, type HostRoomView, withErasedParticipants } from "@/rooms/domain/room-bill";
import type { RoomFinalizationParticipant } from "@/rooms/infrastructure/room-wire";
import { DELETED_TOMBSTONE_NAME } from "@/people/domain/display-name";
import { LedgerError } from "@/shared/kernel/request-error";
import type { AssignmentBillBreakdown, AssignmentRoomParticipant, AssignmentRoomSnapshot } from "@/rooms/domain/room";
import type { ExpensePayerPayload } from "@/ledger/domain/expense-record";

const ROOM_ID = "9f1c3a2e-0000-4000-8000-000000000001";
const HOST_ID = "9f1c3a2e-0000-4000-8000-000000000002";
const BRUNO_ID = "9f1c3a2e-0000-4000-8000-000000000003";
const GUEST_ID = "9f1c3a2e-0000-4000-8000-000000000004";
const ITEM_ID = "9f1c3a2e-0000-4000-8000-0000000000aa";
const USER_ANA = "7e100000-0000-4000-8000-000000000001";
const USER_BRUNO = "7e100000-0000-4000-8000-000000000002";

const ROUTES: RoomFinalizationParticipant[] = [
  { roomParticipantId: HOST_ID, userId: USER_ANA },
  { roomParticipantId: BRUNO_ID, userId: USER_BRUNO },
];
const PAYERS: ExpensePayerPayload[] = [{ participantIndex: 0, amountCents: 111 }];

const GUEST_ROUTES: RoomFinalizationParticipant[] = [
  { roomParticipantId: GUEST_ID, userId: null },
  { roomParticipantId: HOST_ID, userId: USER_ANA },
];

/** One 100-cent line split in halves, 10% service and 1 fixed cent: shares 56 and 55. */
function usersRoom(overrides: Partial<AssignmentRoomSnapshot> = {}): AssignmentRoomSnapshot {
  return {
    id: ROOM_ID,
    revision: 7,
    status: "closed",
    title: "Bar do Zé",
    occurredOn: "2026-09-19",
    serviceFeeBasisPoints: 1000,
    fixedFeeCents: 1,
    totalCents: 111,
    selfParticipantId: HOST_ID,
    items: [{
      id: ITEM_ID,
      ordinal: 0,
      revision: 3,
      description: "Porção",
      quantityMilliunits: 1000,
      unitPriceCents: 100,
      totalPriceCents: 100,
      splitMode: "per_unit",
    }],
    participants: [
      { id: HOST_ID, ordinal: 0, displayName: "Ana", avatarUrl: null, isGuest: false, removed: false, erased: false, done: false },
      { id: BRUNO_ID, ordinal: 1, displayName: "Bruno", avatarUrl: null, isGuest: false, removed: false, erased: false, done: false },
    ],
    claims: [
      { itemId: ITEM_ID, participantId: HOST_ID, ticks: 60_000 },
      { itemId: ITEM_ID, participantId: BRUNO_ID, ticks: 60_000 },
    ],
    topic: `assignment:${ROOM_ID}:${"A".repeat(43)}`,
    ...overrides,
  };
}

/** Carla, a guest, precedes Ana in room order: payloads sort users first, but payer indexes stay in room order. */
function guestAheadRoom(overrides: Partial<AssignmentRoomSnapshot> = {}): AssignmentRoomSnapshot {
  return usersRoom({
    participants: [
      { id: GUEST_ID, ordinal: 0, displayName: "Carla", avatarUrl: null, isGuest: true, removed: false, erased: false, done: false },
      { id: HOST_ID, ordinal: 1, displayName: "Ana", avatarUrl: null, isGuest: false, removed: false, erased: false, done: false },
    ],
    claims: [
      { itemId: ITEM_ID, participantId: GUEST_ID, ticks: 60_000 },
      { itemId: ITEM_ID, participantId: HOST_ID, ticks: 60_000 },
    ],
    ...overrides,
  });
}

function hostView(room: AssignmentRoomSnapshot): HostRoomView {
  return { role: "host", room, groupTarget: { kind: "new", name: "Role de sexta" }, participantRefs: [] };
}

function thrownBy(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error("expected a throw");
}

describe("previewRoomDivision", () => {
  it("divides a users-only room the way the finalize plan does", () => {
    const view = hostView(usersRoom());
    const { payload } = previewRoomDivision(view, ROUTES);
    expect(payload.shares).toEqual(planRoomFinalize(view, ROUTES, PAYERS).money.shares);
    expect([...payload.shares].sort((a, b) => a - b)).toEqual([55, 56]);
  });

  it("names the room participant behind each payload participant", () => {
    const { payload, roomParticipantIds } = previewRoomDivision(hostView(usersRoom()), ROUTES);
    const userIds = roomParticipantIds.map((id) => ROUTES.find((route) => route.roomParticipantId === id)?.userId);
    expect(userIds).toEqual(payload.participants.map((entry) => (entry.kind === "user" ? entry.userId : null)));
  });

  it("refuses a room that is not closed", () => {
    const error = thrownBy(() => previewRoomDivision(hostView(usersRoom({ status: "open" })), ROUTES));
    expect(error).toBeInstanceOf(LedgerError);
    expect(error).toMatchObject({ code: "invalid_payload" });
  });

  it("divides a fixed-fee remainder with a guest ahead of the host the way the finalize plan does", () => {
    const view = hostView(guestAheadRoom());
    const payers: ExpensePayerPayload[] = [{ participantIndex: 1, amountCents: 111 }];
    const { payload } = previewRoomDivision(view, GUEST_ROUTES);
    expect(payload.participants.map(({ kind }) => kind)).toEqual(["user", "guest"]);
    expect(payload.shares).toEqual(planRoomFinalize(view, GUEST_ROUTES, payers).money.shares);
  });

  it("divides a service-fee remainder with a guest ahead of the host the way the finalize plan does", () => {
    const view = hostView(guestAheadRoom({ fixedFeeCents: 0, serviceFeeBasisPoints: 1500, totalCents: 115 }));
    const payers: ExpensePayerPayload[] = [{ participantIndex: 1, amountCents: 115 }];
    const { payload } = previewRoomDivision(view, GUEST_ROUTES);
    expect(payload.participants.map(({ kind }) => kind)).toEqual(["user", "guest"]);
    expect(payload.shares).toEqual(planRoomFinalize(view, GUEST_ROUTES, payers).money.shares);
  });
});

function billWithParticipants(): AssignmentBillBreakdown {
  return {
    status: "active",
    versionNo: 1,
    title: "Bar do Zé",
    occurredOn: "2026-09-19",
    items: [],
    itemAssignments: null,
    participants: [
      { participantIndex: 0, displayName: "Ana", avatarUrl: null, isGuest: false, erased: false },
      { participantIndex: 1, displayName: "Bruno", avatarUrl: "https://example.test/bruno.png", isGuest: false, erased: false },
    ],
    shares: [56, 55],
    payers: [{ participantIndex: 0, amountCents: 111 }],
    totalCents: 111,
    serviceFeeBasisPoints: 1000,
    fixedFeeCents: 1,
  };
}

describe("withErasedParticipants", () => {
  const indexes = [
    { roomParticipantId: HOST_ID, index: 0 },
    { roomParticipantId: BRUNO_ID, index: 1 },
  ];

  it("replaces an erased participant with the tombstone and keeps every amount", () => {
    const bill = billWithParticipants();
    const roomParticipants: AssignmentRoomParticipant[] = [
      { id: HOST_ID, ordinal: 0, displayName: "Ana", avatarUrl: null, isGuest: false, removed: false, erased: false, done: false },
      { id: BRUNO_ID, ordinal: 1, displayName: "Bruno", avatarUrl: null, isGuest: false, removed: true, erased: true, done: false },
    ];

    const overlaid = withErasedParticipants({ bill, participantIndexes: indexes, roomParticipants });

    expect(overlaid.participants).toEqual([
      { participantIndex: 0, displayName: "Ana", avatarUrl: null, isGuest: false, erased: false },
      { participantIndex: 1, displayName: DELETED_TOMBSTONE_NAME, avatarUrl: null, isGuest: false, erased: true },
    ]);
    expect(overlaid.shares).toEqual(bill.shares);
    expect(overlaid.payers).toEqual(bill.payers);
    expect(overlaid.totalCents).toBe(bill.totalCents);
  });

  it("leaves the bill unchanged when no participant is erased", () => {
    const bill = billWithParticipants();
    const roomParticipants: AssignmentRoomParticipant[] = [
      { id: HOST_ID, ordinal: 0, displayName: "Ana", avatarUrl: null, isGuest: false, removed: false, erased: false, done: false },
      { id: BRUNO_ID, ordinal: 1, displayName: "Bruno", avatarUrl: "https://example.test/bruno.png", isGuest: false, removed: false, erased: false, done: false },
    ];

    expect(withErasedParticipants({ bill, participantIndexes: indexes, roomParticipants })).toEqual(bill);
  });
});
