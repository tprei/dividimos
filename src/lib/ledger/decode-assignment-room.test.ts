import { describe, expect, it } from "vitest";
import {
  decodeAnnounceAssignmentRoomResult,
  decodeAssignmentRoomLedgerCompletion,
  decodeAssignmentRoomLedgerGuestRedeem,
  decodeHostedAssignmentRooms,
  decodeOpenAssignmentRooms,
  decodeRoomFinalizationParticipants,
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

const COMPLETION_ACTIONS = [
  { kind: "view_expense", expenseId: ID, groupId: OTHER_ID },
  { kind: "accept_invitation", expenseId: ID, groupId: OTHER_ID },
  { kind: "claim_guest" },
  { kind: "sign_in" },
  { kind: "unavailable" },
];

function ledgerCompletion(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    roomId: ID,
    versionNo: 2,
    lifecycle: "active",
    billCt: "\\x0a0b",
    action: { kind: "view_expense", expenseId: ID, groupId: OTHER_ID },
    ...overrides,
  };
}

function guestRedeem(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ack: { groupId: ID, ledgerVersion: 7, eventId: null },
    keyring: { groupId: ID, currentEpoch: 3, sealedKeyring: "\\x0a0b" },
    ...overrides,
  };
}

describe("decodeAssignmentRoomLedgerCompletion", () => {
  it("decodes every completion action", () => {
    for (const action of COMPLETION_ACTIONS) {
      expect(decodeAssignmentRoomLedgerCompletion(ledgerCompletion({ action }))).toMatchObject({
        ok: true,
        value: { roomId: ID, versionNo: 2, lifecycle: "active", billCt: "\\x0a0b", action },
      });
    }
  });

  it("rejects a field that the action kind does not carry", () => {
    expect(
      decodeAssignmentRoomLedgerCompletion(ledgerCompletion({ action: { kind: "view_expense", expenseId: ID } })),
    ).toMatchObject({
      ok: false,
      issue: { code: "invalid_wire", path: ["action", "groupId"] },
    });
    expect(
      decodeAssignmentRoomLedgerCompletion(ledgerCompletion({ action: { kind: "claim_guest", expenseId: ID } })),
    ).toMatchObject({
      ok: false,
      issue: { code: "invalid_wire", path: ["action", "expenseId"] },
    });
  });

  it("rejects an unknown action kind", () => {
    expect(
      decodeAssignmentRoomLedgerCompletion(ledgerCompletion({ action: { kind: "delete_room" } })),
    ).toMatchObject({
      ok: false,
      issue: { code: "invalid_wire", path: ["action", "kind"] },
    });
  });

  it("rejects an action whose kind is not a string", () => {
    expect(decodeAssignmentRoomLedgerCompletion(ledgerCompletion({ action: { kind: 7 } }))).toMatchObject({
      ok: false,
    });
  });

  it("rejects an unknown lifecycle, a fractional version, and a clear root field", () => {
    expect(decodeAssignmentRoomLedgerCompletion(ledgerCompletion({ lifecycle: "archived" }))).toMatchObject({
      ok: false,
      issue: { code: "invalid_wire", path: ["lifecycle"] },
    });
    expect(decodeAssignmentRoomLedgerCompletion(ledgerCompletion({ versionNo: 1.5 }))).toMatchObject({
      ok: false,
      issue: { code: "invalid_wire", path: ["versionNo"] },
    });
    expect(decodeAssignmentRoomLedgerCompletion(ledgerCompletion({ title: "Viagem" }))).toMatchObject({
      ok: false,
      issue: { code: "invalid_wire", path: ["title"] },
    });
  });
});

describe("decodeAssignmentRoomLedgerGuestRedeem", () => {
  it("decodes the redeem ack with the keyring sealed at the current epoch", () => {
    expect(decodeAssignmentRoomLedgerGuestRedeem(guestRedeem())).toMatchObject({
      ok: true,
      value: {
        ack: { groupId: ID, ledgerVersion: 7, eventId: null },
        keyring: { groupId: ID, currentEpoch: 3, sealedKeyring: "\\x0a0b" },
      },
    });
  });

  it("decodes a redeem without a keyring", () => {
    expect(decodeAssignmentRoomLedgerGuestRedeem(guestRedeem({ keyring: null }))).toMatchObject({
      ok: true,
      value: { keyring: null },
    });
  });

  it("rejects an extra key on the keyring", () => {
    expect(
      decodeAssignmentRoomLedgerGuestRedeem(
        guestRedeem({ keyring: { groupId: ID, currentEpoch: 3, sealedKeyring: "\\x0a0b", extra: 1 } }),
      ),
    ).toMatchObject({
      ok: false,
      issue: { code: "invalid_wire", path: ["keyring", "extra"] },
    });
  });

  it("rejects a sealed keyring that is not bytea hex", () => {
    expect(
      decodeAssignmentRoomLedgerGuestRedeem(
        guestRedeem({ keyring: { groupId: ID, currentEpoch: 3, sealedKeyring: "0a0b" } }),
      ),
    ).toMatchObject({
      ok: false,
      issue: { code: "invalid_wire", path: ["keyring", "sealedKeyring"] },
    });
  });
});

describe("decodeRoomFinalizationParticipants", () => {
  it("decodes member and guest routes", () => {
    expect(
      decodeRoomFinalizationParticipants([
        { roomParticipantId: PARTICIPANT_ID, userId: ID },
        { roomParticipantId: OTHER_ID, userId: null },
      ]),
    ).toMatchObject({
      ok: true,
      value: [
        { roomParticipantId: PARTICIPANT_ID, userId: ID },
        { roomParticipantId: OTHER_ID, userId: null },
      ],
    });
  });

  it("rejects a route without a userId key", () => {
    expect(decodeRoomFinalizationParticipants([{ roomParticipantId: PARTICIPANT_ID }])).toMatchObject({
      ok: false,
      issue: { code: "invalid_wire", path: [0, "userId"] },
    });
  });

  it("rejects a route with an extra key", () => {
    expect(
      decodeRoomFinalizationParticipants([{ roomParticipantId: PARTICIPANT_ID, userId: null, name: "Bia" }]),
    ).toMatchObject({
      ok: false,
      issue: { code: "invalid_wire", path: [0, "name"] },
    });
  });

  it("rejects an empty user id", () => {
    expect(decodeRoomFinalizationParticipants([{ roomParticipantId: PARTICIPANT_ID, userId: "" }])).toMatchObject({
      ok: false,
      issue: { code: "invalid_wire", path: [0, "userId"] },
    });
  });

  it("rejects a root that is not an array", () => {
    expect(decodeRoomFinalizationParticipants({})).toMatchObject({
      ok: false,
      issue: { code: "invalid_wire", path: [] },
    });
  });
});
