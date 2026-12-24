import { describe, expect, it } from "vitest";
import {
  decodeFinalizeSealedRoomResult,
  decodeSealedRoomSummary,
  decodeSealedRoomView,
} from "@/rooms/infrastructure/sealed-room-wire";
import { wireMutations } from "@/test/wire-mutations";

const ROOM_ID = "00000000-0000-4000-8000-0000000000a1";
const GROUP_ID = "00000000-0000-4000-8000-0000000000a2";
const ITEM_ID = "00000000-0000-4000-8000-0000000000c1";
const HOST_SLOT = "00000000-0000-4000-8000-0000000000b1";
const GUEST_SLOT = "00000000-0000-4000-8000-0000000000b2";
const HOST_USER = "00000000-0000-4000-8000-0000000000d1";
const LIVE_PARTICIPANT = {
  id: HOST_SLOT,
  ordinal: 0,
  isGuest: false,
  removed: false,
  erased: false,
  done: false,
  personCt: "\\x1011",
};

function snapshot(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: ROOM_ID,
    revision: 3,
    status: "open",
    headerCt: "\\x0a0b",
    summaryCt: "\\x0c0d",
    selfParticipantId: HOST_SLOT,
    items: [{ id: ITEM_ID, ordinal: 0, revision: 1, quantityMilliunits: 1000, ct: "\\x0e0f", splitMode: "per_unit" }],
    participants: [
      { id: HOST_SLOT, ordinal: 0, isGuest: false, removed: false, erased: false, done: false, personCt: "\\x1011" },
      { id: GUEST_SLOT, ordinal: 1, isGuest: true, removed: false, erased: true, done: false, personCt: null },
    ],
    claims: [{ itemId: ITEM_ID, participantId: HOST_SLOT, ticks: 120000 }],
    topic: null,
    ...overrides,
  };
}

function hostView(room: Record<string, unknown> = snapshot()): Record<string, unknown> {
  return {
    role: "host",
    room,
    groupTarget: { kind: "new" },
    participantRefs: [
      { participantId: HOST_SLOT, kind: "user", id: HOST_USER },
      { participantId: GUEST_SLOT, kind: "guest", id: null },
    ],
  };
}

function participantView(participant: Record<string, unknown>): Record<string, unknown> {
  return { role: "participant", room: snapshot({ participants: [participant] }) };
}

function summary(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: ROOM_ID,
    groupId: null,
    status: "open",
    revision: 1,
    headerCt: "\\x0a0b",
    summaryCt: "\\x0c0d",
    itemCount: 1,
    ownedItemCount: 0,
    claimers: [],
    host: { id: HOST_USER, handle: "ana", name: "Ana", avatarUrl: null, isBot: false },
    createdAt: "2026-12-02T12:00:00.000000+00:00",
    expenseId: null,
    ...overrides,
  };
}

describe("decodeSealedRoomView", () => {
  it("decodes a host view with sealed bytes, target and refs", () => {
    const result = decodeSealedRoomView(hostView());
    if (!result.ok) throw new Error("host view rejected");
    expect(result.value).toMatchObject({
      role: "host",
      groupTarget: { kind: "new" },
      participantRefs: [
        { participantId: HOST_SLOT, kind: "user", id: HOST_USER },
        { participantId: GUEST_SLOT, kind: "guest", id: null },
      ],
    });
    expect(result.value.room.headerCt).toEqual(new Uint8Array([0x0a, 0x0b]));
  });

  it("decodes a participant view", () => {
    expect(decodeSealedRoomView({ role: "participant", room: snapshot() })).toMatchObject({
      ok: true,
      value: { role: "participant", room: { id: ROOM_ID, status: "open" } },
    });
  });

  it("rejects host-only keys on a participant view", () => {
    expect(
      decodeSealedRoomView({ role: "participant", room: snapshot(), groupTarget: { kind: "new" } }),
    ).toMatchObject({ ok: false, issue: { path: ["groupTarget"] } });
  });

  it("rejects an erased flag that disagrees with the sealed person", () => {
    const room = snapshot({
      participants: [
        { id: HOST_SLOT, ordinal: 0, isGuest: false, removed: false, erased: true, done: false, personCt: "\\x10" },
      ],
    });
    expect(decodeSealedRoomView({ role: "participant", room })).toMatchObject({
      ok: false,
      issue: { path: ["room", "participants", 0, "erased"] },
    });
  });

  it("rejects keys outside the sealed contract", () => {
    expect(
      decodeSealedRoomView({ role: "participant", room: snapshot({ title: "Jantar" }) }),
    ).toMatchObject({ ok: false, issue: { path: ["room", "title"] } });
  });

  it("rejects a new-group target that names a group", () => {
    expect(
      decodeSealedRoomView({ ...hostView(), groupTarget: { kind: "new", groupId: GROUP_ID } }),
    ).toMatchObject({ ok: false, issue: { path: ["groupTarget", "groupId"] } });
  });

  it("rejects a role outside host and participant", () => {
    expect(decodeSealedRoomView({ ...hostView(), role: "guest" })).toMatchObject({
      ok: false,
      issue: { path: ["role"] },
    });
  });

  it("rejects a user participant ref without a user id", () => {
    expect(
      decodeSealedRoomView({
        ...hostView(),
        participantRefs: [{ participantId: HOST_SLOT, kind: "user", id: null }],
      }),
    ).toMatchObject({ ok: false, issue: { path: ["participantRefs", 0, "id"] } });
  });

  it("returns the sealed bytes of a live participant", () => {
    expect(
      decodeSealedRoomView(participantView({ ...LIVE_PARTICIPANT, personCt: "\\x00" })),
    ).toMatchObject({
      ok: true,
      value: { room: { participants: [{ erased: false, personCt: new Uint8Array([0x00]) }] } },
    });
  });

  it("returns null sealed bytes for an erased participant", () => {
    expect(
      decodeSealedRoomView(participantView({ ...LIVE_PARTICIPANT, erased: true, personCt: null })),
    ).toMatchObject({
      ok: true,
      value: { room: { participants: [{ erased: true, personCt: null }] } },
    });
  });

  it.each([
    { erased: false, personCt: "\\x00", accepted: true },
    { erased: false, personCt: null, accepted: false },
    { erased: true, personCt: "\\x00", accepted: false },
    { erased: true, personCt: null, accepted: true },
  ])(
    "erased=$erased with personCt=$personCt is accepted=$accepted",
    ({ erased, personCt, accepted }) => {
      expect(
        decodeSealedRoomView(participantView({ ...LIVE_PARTICIPANT, erased, personCt })).ok,
      ).toBe(accepted);
    },
  );

  it("keeps the split mode of an item that carries one", () => {
    const room = snapshot({
      items: [
        { id: ITEM_ID, ordinal: 0, revision: 1, quantityMilliunits: 1000, ct: "\\x0e0f", splitMode: "shared" },
      ],
    });
    expect(decodeSealedRoomView({ role: "participant", room })).toMatchObject({
      ok: true,
      value: { room: { items: [{ id: ITEM_ID, splitMode: "shared" }] } },
    });
  });

  it("rejects an item split mode outside per_unit and shared", () => {
    const room = snapshot({
      items: [
        { id: ITEM_ID, ordinal: 0, revision: 1, quantityMilliunits: 1000, ct: "\\x0e0f", splitMode: "custom" },
      ],
    });
    expect(decodeSealedRoomView({ role: "participant", room })).toMatchObject({
      ok: false,
      issue: { path: ["room", "items", 0, "splitMode"] },
    });
  });

  it("keeps the done flag of a participant that carries one", () => {
    expect(decodeSealedRoomView(participantView({ ...LIVE_PARTICIPANT, done: true }))).toMatchObject({
      ok: true,
      value: { room: { participants: [{ id: HOST_SLOT, done: true }] } },
    });
  });

  it("rejects a done flag that is not a boolean", () => {
    expect(decodeSealedRoomView(participantView({ ...LIVE_PARTICIPANT, done: "yes" }))).toMatchObject({
      ok: false,
      issue: { path: ["room", "participants", 0, "done"] },
    });
  });
});

describe("decodeSealedRoomSummary", () => {
  it("accepts a new-group summary with no group or expense yet", () => {
    expect(decodeSealedRoomSummary(summary())).toMatchObject({
      ok: true,
      value: { groupId: null, expenseId: null, claimers: [] },
    });
  });

  it("keeps a claimer whose person is erased as null sealed bytes", () => {
    expect(
      decodeSealedRoomSummary(
        summary({ claimers: [{ participantId: GUEST_SLOT, userId: null, personCt: null }] }),
      ),
    ).toMatchObject({
      ok: true,
      value: { claimers: [{ participantId: GUEST_SLOT, personCt: null }] },
    });
  });
});

describe("decodeFinalizeSealedRoomResult", () => {
  it("decodes the sealed host view with its mutation ack", () => {
    expect(
      decodeFinalizeSealedRoomResult({
        room: hostView(),
        ack: { groupId: GROUP_ID, ledgerVersion: 7, eventId: 41, expenseId: ROOM_ID, versionNo: 1 },
      }),
    ).toMatchObject({
      ok: true,
      value: {
        room: { role: "host" },
        ack: { groupId: GROUP_ID, ledgerVersion: 7, expenseId: ROOM_ID, versionNo: 1 },
      },
    });
  });

  it("rejects a finalize result that carries a plaintext room", () => {
    expect(
      decodeFinalizeSealedRoomResult({
        room: hostView(snapshot({ title: "Jantar" })),
        ack: { groupId: GROUP_ID, ledgerVersion: 7, eventId: 41 },
      }),
    ).toMatchObject({ ok: false, issue: { path: ["room", "room", "title"] } });
  });
});

describe("sealed participant mutations", () => {
  it("accepts only the field mutations that keep a live participant valid", () => {
    const accepted = wireMutations(LIVE_PARTICIPANT)
      .filter(({ value }) => decodeSealedRoomView(participantView(value)).ok)
      .map(({ label }) => label);
    expect(accepted).toEqual([
      "id=x",
      "id=bytea",
      "id=badBytea",
      "ordinal=0",
      "ordinal=-1",
      "ordinal=1",
      "ordinal=2^31",
      "ordinal=2^53",
      "isGuest=true",
      "removed=true",
      "done=true",
      "personCt=bytea",
    ]);
  });
});
