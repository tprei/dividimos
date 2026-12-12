import { describe, expect, it } from "vitest";
import {
  decodeFinalizeSealedRoomResult,
  decodeSealedRoomSummary,
  decodeSealedRoomView,
} from "@/lib/ledger/decode-sealed-room";

const ROOM_ID = "00000000-0000-4000-8000-0000000000a1";
const GROUP_ID = "00000000-0000-4000-8000-0000000000a2";
const ITEM_ID = "00000000-0000-4000-8000-0000000000c1";
const HOST_SLOT = "00000000-0000-4000-8000-0000000000b1";
const GUEST_SLOT = "00000000-0000-4000-8000-0000000000b2";
const HOST_USER = "00000000-0000-4000-8000-0000000000d1";

function snapshot(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: ROOM_ID,
    revision: 3,
    status: "open",
    headerCt: "\\x0a0b",
    summaryCt: "\\x0c0d",
    selfParticipantId: HOST_SLOT,
    items: [{ id: ITEM_ID, ordinal: 0, revision: 1, quantityMilliunits: 1000, ct: "\\x0e0f" }],
    participants: [
      { id: HOST_SLOT, ordinal: 0, isGuest: false, removed: false, erased: false, personCt: "\\x1011" },
      { id: GUEST_SLOT, ordinal: 1, isGuest: true, removed: false, erased: true, personCt: null },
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
        { id: HOST_SLOT, ordinal: 0, isGuest: false, removed: false, erased: true, personCt: "\\x10" },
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
