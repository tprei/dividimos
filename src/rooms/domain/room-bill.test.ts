import { describe, expect, it } from "vitest";
import {
  planRoomFinalize,
  previewRoomDivision,
  projectRoomBill,
  type HostRoomView,
  withErasedParticipants,
} from "@/rooms/domain/room-bill";
import type {
  RoomFinalizationParticipant,
  AssignmentBillBreakdown,
  RoomParticipant,
  RoomSnapshot,
} from "@/rooms/domain/room";
import { DELETED_TOMBSTONE_NAME } from "@/people/domain/display-name";
import { guestLook } from "@/people/domain/guest-look";
import { RequestError } from "@/shared/kernel/request-error";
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
function usersRoom(overrides: Partial<RoomSnapshot> = {}): RoomSnapshot {
  return {
    id: ROOM_ID,
    revision: 7,
    status: "closed",
    title: "Bar do Zé",
    occurredOn: "2026-09-19",
    serviceFeeBasisPoints: 1000,
    fixedFeeCents: 1,
    discountCents: 0,
    totalCents: 111,
    selfParticipantId: HOST_ID,
    items: [
      {
        id: ITEM_ID,
        ordinal: 0,
        revision: 3,
        description: "Porção",
        quantityMilliunits: 1000,
        unitPriceCents: 100,
        totalPriceCents: 100,
        splitMode: "per_unit",
      },
    ],
    participants: [
      {
        id: HOST_ID,
        ordinal: 0,
        displayName: "Ana",
        avatarUrl: null,
        isGuest: false,
        removed: false,
        erased: false,
        done: false,
      },
      {
        id: BRUNO_ID,
        ordinal: 1,
        displayName: "Bruno",
        avatarUrl: null,
        isGuest: false,
        removed: false,
        erased: false,
        done: false,
      },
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
function guestAheadRoom(overrides: Partial<RoomSnapshot> = {}): RoomSnapshot {
  return usersRoom({
    participants: [
      {
        id: GUEST_ID,
        ordinal: 0,
        displayName: "Carla",
        avatarUrl: null,
        isGuest: true,
        removed: false,
        erased: false,
        done: false,
      },
      {
        id: HOST_ID,
        ordinal: 1,
        displayName: "Ana",
        avatarUrl: null,
        isGuest: false,
        removed: false,
        erased: false,
        done: false,
      },
    ],
    claims: [
      { itemId: ITEM_ID, participantId: GUEST_ID, ticks: 60_000 },
      { itemId: ITEM_ID, participantId: HOST_ID, ticks: 60_000 },
    ],
    ...overrides,
  });
}

function hostView(room: RoomSnapshot): HostRoomView {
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

describe("the guests of a room in its bill", () => {
  it("keep the animal and the color they had in the room, under a new id", () => {
    const plan = planRoomFinalize(hostView(guestAheadRoom()), GUEST_ROUTES, [
      { participantIndex: 1, amountCents: 111 },
    ]);
    const guestIds = plan.money.participants.flatMap((person) => (person.kind === "guest" ? [person.guestId] : []));
    expect(guestIds).toHaveLength(1);
    expect(guestIds[0]).not.toBe(GUEST_ID);
    expect(guestLook(guestIds[0])).toEqual(guestLook(GUEST_ID));
  });

  it("get another animal when a guest of the group already has theirs", () => {
    const { animal } = guestLook(GUEST_ID);
    const plan = planRoomFinalize(
      hostView(guestAheadRoom()),
      GUEST_ROUTES,
      [{ participantIndex: 1, amountCents: 111 }],
      {
        groupGuests: [
          { id: GUEST_ID, displayName: "Bia" },
          { id: HOST_ID, displayName: "Zeca" },
        ],
      },
    );
    const guestIds = plan.money.participants.flatMap((person) => (person.kind === "guest" ? [person.guestId] : []));
    expect(guestIds).toHaveLength(1);
    expect([animal, guestLook(HOST_ID).animal]).not.toContain(guestLook(guestIds[0]).animal);
  });
});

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
    expect(error).toBeInstanceOf(RequestError);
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

describe("planRoomFinalize", () => {
  it("records a guest of the group as themselves, by the name they have there, also in the finished room", () => {
    const joao = { id: "7e100000-0000-4000-8000-0000000000aa", displayName: "João Pedro" };
    const plan = planRoomFinalize(
      hostView(guestAheadRoom()),
      GUEST_ROUTES,
      [{ participantIndex: 1, amountCents: 111 }],
      {
        known: new Map([[GUEST_ID, joao]]),
        groupGuests: [joao],
      },
    );

    expect(plan.money.participants[1]).toEqual({ kind: "guest", guestId: joao.id, displayName: "João Pedro" });
    expect(plan.bindings).toContainEqual({ roomParticipantId: GUEST_ID, kind: "guest", participantId: joao.id });
    expect(plan.bill.participants[1].displayName).toBe("João Pedro");
  });
});

describe("somebody new whose name the group already has", () => {
  it("is recorded with a number, under an id of their own", () => {
    const { displayName } = guestAheadRoom().participants.find(({ id }) => id === GUEST_ID) ?? { displayName: "" };
    const first = { id: "7e100000-0000-4000-8000-0000000000aa", displayName };
    const plan = planRoomFinalize(
      hostView(guestAheadRoom()),
      GUEST_ROUTES,
      [{ participantIndex: 1, amountCents: 111 }],
      { groupGuests: [first] },
    );
    expect(plan.money.participants[1]).toMatchObject({ kind: "guest", displayName: `${displayName} 2` });
    expect(plan.bill.participants[1].displayName).toBe(`${displayName} 2`);
    expect(plan.money.participants[1]).not.toMatchObject({ guestId: first.id });
  });
});

describe("projectRoomBill", () => {
  const profiles = [
    { id: USER_ANA, handle: "ana", name: "Ana Lima", avatarUrl: null, isBot: false },
    { id: USER_BRUNO, handle: "bruno", name: "Bruno Reis", avatarUrl: null, isBot: false },
  ];

  /** Ana's room with two people without an account, both claimed by Bruno after it was recorded. */
  function twoGuestsClaimedByBruno() {
    const [ana, bruno] = usersRoom().participants;
    const plan = planRoomFinalize(
      hostView(
        usersRoom({
          participants: [
            ana,
            { ...bruno, id: GUEST_ID, ordinal: 1, displayName: "Bru", isGuest: true },
            { ...bruno, ordinal: 2, displayName: "Filho do Bru", isGuest: true },
          ],
          claims: [HOST_ID, GUEST_ID, BRUNO_ID].map((participantId) => ({
            itemId: ITEM_ID,
            participantId,
            ticks: 40_000,
          })),
        }),
      ),
      [HOST_ID, GUEST_ID, BRUNO_ID].map((roomParticipantId) => ({
        roomParticipantId,
        userId: roomParticipantId === HOST_ID ? USER_ANA : null,
      })),
      PAYERS,
    );
    const guestIds = plan.money.participants.flatMap((entry) => (entry.kind === "guest" ? [entry.guestId] : []));
    return {
      plan,
      guestIds,
      original: { money: plan.money, projection: plan, guestClaims: new Map(guestIds.map((id) => [id, USER_BRUNO])) },
    };
  }

  it("gives the claimer's account the place of the guest it replaced, not of the one still on the bill", () => {
    const { plan, guestIds, original } = twoGuestsClaimedByBruno();
    const money = {
      ...plan.money,
      participants: plan.money.participants.map((entry) =>
        entry.kind === "guest" && entry.guestId === guestIds[1] ? { kind: "user" as const, userId: USER_BRUNO } : entry,
      ),
    };

    const { participantIndexes } = projectRoomBill({
      money,
      content: plan.content,
      versionNo: 2,
      lifecycle: "active",
      profiles,
      original,
    });

    expect(participantIndexes).toEqual([
      { roomParticipantId: HOST_ID, index: 0 },
      { roomParticipantId: GUEST_ID, index: 1 },
      { roomParticipantId: BRUNO_ID, index: 2 },
    ]);
  });

  it("gives one place to an account that replaced two guests", () => {
    const { original } = twoGuestsClaimedByBruno();
    const { money, content } = planRoomFinalize(hostView(usersRoom()), ROUTES, PAYERS);

    const { participantIndexes } = projectRoomBill({
      money,
      content,
      versionNo: 2,
      lifecycle: "active",
      profiles,
      original,
    });

    expect(participantIndexes).toEqual([
      { roomParticipantId: HOST_ID, index: 0 },
      { roomParticipantId: GUEST_ID, index: 1 },
    ]);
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
      {
        participantIndex: 1,
        displayName: "Bruno",
        avatarUrl: "https://example.test/bruno.png",
        isGuest: false,
        erased: false,
      },
    ],
    shares: [56, 55],
    payers: [{ participantIndex: 0, amountCents: 111 }],
    totalCents: 111,
    serviceFeeBasisPoints: 1000,
    fixedFeeCents: 1,
    discountCents: 0,
  };
}

describe("withErasedParticipants", () => {
  const indexes = [
    { roomParticipantId: HOST_ID, index: 0 },
    { roomParticipantId: BRUNO_ID, index: 1 },
  ];

  it("replaces an erased participant with the tombstone and keeps every amount", () => {
    const bill = billWithParticipants();
    const roomParticipants: RoomParticipant[] = [
      {
        id: HOST_ID,
        ordinal: 0,
        displayName: "Ana",
        avatarUrl: null,
        isGuest: false,
        removed: false,
        erased: false,
        done: false,
      },
      {
        id: BRUNO_ID,
        ordinal: 1,
        displayName: "Bruno",
        avatarUrl: null,
        isGuest: false,
        removed: true,
        erased: true,
        done: false,
      },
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
    const roomParticipants: RoomParticipant[] = [
      {
        id: HOST_ID,
        ordinal: 0,
        displayName: "Ana",
        avatarUrl: null,
        isGuest: false,
        removed: false,
        erased: false,
        done: false,
      },
      {
        id: BRUNO_ID,
        ordinal: 1,
        displayName: "Bruno",
        avatarUrl: "https://example.test/bruno.png",
        isGuest: false,
        removed: false,
        erased: false,
        done: false,
      },
    ];

    expect(withErasedParticipants({ bill, participantIndexes: indexes, roomParticipants })).toEqual(bill);
  });
});
