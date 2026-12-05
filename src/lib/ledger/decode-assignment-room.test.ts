import { describe, expect, it } from "vitest";
import {
  decodeAnnounceAssignmentRoomResult,
  decodeHostedAssignmentRooms,
  decodeOpenAssignmentRooms,
} from "./decode-assignment-room";

const ID = "00000000-0000-4000-8000-000000000001";
const OTHER_ID = "00000000-0000-4000-8000-000000000002";
const PARTICIPANT_ID = "00000000-0000-4000-8000-000000000003";

function roomSummary(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: ID,
    groupId: ID,
    status: "open",
    revision: 4,
    headerCt: "\\x0a0b",
    summaryCt: "\\x0c0d",
    itemCount: 3,
    ownedItemCount: 1,
    claimers: [
      { participantId: PARTICIPANT_ID, userId: ID, personCt: "\\x1011" },
      { participantId: OTHER_ID, userId: null, personCt: null },
    ],
    host: { id: ID, handle: "ana", name: "Ana", avatarUrl: null, isBot: false },
    createdAt: "2026-12-02T12:00:00.000000+00:00",
    expenseId: null,
    ...overrides,
  };
}

function openRoom(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...roomSummary(), joined: false, ...overrides };
}

describe("decodeOpenAssignmentRooms", () => {
  it("decodes each row as a sealed summary plus joined", () => {
    const decoded = decodeOpenAssignmentRooms({
      rooms: [openRoom({ joined: true }), openRoom({ id: OTHER_ID, groupId: null })],
    });
    expect(decoded).toMatchObject({
      ok: true,
      value: [
        { id: ID, groupId: ID, status: "open", joined: true },
        { id: OTHER_ID, groupId: null, joined: false },
      ],
    });
  });

  it("requires a boolean joined on every row", () => {
    expect(decodeOpenAssignmentRooms({ rooms: [openRoom({ joined: "yes" })] })).toMatchObject({
      ok: false,
      issue: { code: "invalid_wire", path: ["rooms", 0, "joined"] },
    });
    expect(decodeOpenAssignmentRooms({ rooms: [roomSummary()] })).toMatchObject({
      ok: false,
      issue: { code: "invalid_wire", path: ["rooms", 0, "joined"] },
    });
  });

  it("rejects clear fields on a sealed row", () => {
    expect(decodeOpenAssignmentRooms({ rooms: [openRoom({ title: "Viagem" })] })).toMatchObject({
      ok: false,
      issue: { code: "invalid_wire", path: ["rooms", 0, "title"] },
    });
    expect(
      decodeOpenAssignmentRooms({
        rooms: [
          openRoom({
            claimers: [{ participantId: PARTICIPANT_ID, userId: null, personCt: null, name: "Bia" }],
          }),
        ],
      }),
    ).toMatchObject({
      ok: false,
      issue: { code: "invalid_wire", path: ["rooms", 0, "claimers", 0, "name"] },
    });
  });

  it("rejects a root key other than rooms", () => {
    expect(decodeOpenAssignmentRooms({ rooms: [], nextCursor: null })).toMatchObject({
      ok: false,
      issue: { code: "invalid_wire", path: ["nextCursor"] },
    });
  });
});

describe("decodeHostedAssignmentRooms", () => {
  it("decodes grouped and standalone rooms without joined", () => {
    const decoded = decodeHostedAssignmentRooms({
      rooms: [roomSummary(), roomSummary({ id: OTHER_ID, groupId: null })],
    });
    expect(decoded).toMatchObject({
      ok: true,
      value: [
        { id: ID, groupId: ID, status: "open" },
        { id: OTHER_ID, groupId: null },
      ],
    });
  });

  it("rejects joined on a hosted row", () => {
    expect(decodeHostedAssignmentRooms({ rooms: [roomSummary({ joined: false })] })).toMatchObject({
      ok: false,
      issue: { code: "invalid_wire", path: ["rooms", 0, "joined"] },
    });
  });

  it("rejects a clear title on a hosted row", () => {
    expect(decodeHostedAssignmentRooms({ rooms: [roomSummary({ title: "Viagem" })] })).toMatchObject({
      ok: false,
      issue: { code: "invalid_wire", path: ["rooms", 0, "title"] },
    });
  });
});

describe("decodeAnnounceAssignmentRoomResult", () => {
  it("decodes the event id", () => {
    const decoded = decodeAnnounceAssignmentRoomResult({ eventId: 9 });
    expect(decoded).toMatchObject({ ok: true, value: { eventId: 9 } });
  });

  it("rejects unknown or missing keys", () => {
    expect(decodeAnnounceAssignmentRoomResult({ eventId: 9, extra: 1 })).toMatchObject({
      ok: false,
      issue: { code: "invalid_wire", path: ["extra"] },
    });
    expect(decodeAnnounceAssignmentRoomResult({})).toMatchObject({
      ok: false,
      issue: { code: "invalid_wire", path: ["eventId"] },
    });
  });
});
