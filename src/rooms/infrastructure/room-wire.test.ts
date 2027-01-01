import { describe, expect, it } from "vitest";
import {
  decodeAnnounceRoomResult,
  decodeRoomLedgerCompletion,
  decodeRoomLedgerGuestRedeem,
  decodeHostedRooms,
  decodeOpenRooms,
  decodeRoomFinalizationParticipants,
} from "./room-wire";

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

function rejectedAt(...path: (string | number)[]) {
  return { ok: false, issue: { code: "invalid_wire", path } };
}

describe("decodeOpenRooms", () => {
  it("decodes each row as a sealed summary plus joined", () => {
    const decoded = decodeOpenRooms({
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
    expect(decodeOpenRooms({ rooms: [openRoom({ joined: "yes" })] })).toMatchObject(rejectedAt("rooms", 0, "joined"));
    expect(decodeOpenRooms({ rooms: [roomSummary()] })).toMatchObject(rejectedAt("rooms", 0, "joined"));
  });

  it("rejects clear fields on a sealed row", () => {
    expect(decodeOpenRooms({ rooms: [openRoom({ title: "Viagem" })] })).toMatchObject(rejectedAt("rooms", 0, "title"));
    expect(
      decodeOpenRooms({
        rooms: [
          openRoom({
            claimers: [{ participantId: PARTICIPANT_ID, userId: null, personCt: null, name: "Bia" }],
          }),
        ],
      }),
    ).toMatchObject(rejectedAt("rooms", 0, "claimers", 0, "name"));
  });

  it("rejects a root key other than rooms", () => {
    expect(decodeOpenRooms({ rooms: [], nextCursor: null })).toMatchObject(rejectedAt("nextCursor"));
  });
});

describe("decodeHostedRooms", () => {
  it("decodes grouped and standalone rooms without joined", () => {
    const decoded = decodeHostedRooms({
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
    expect(decodeHostedRooms({ rooms: [roomSummary({ joined: false })] })).toMatchObject(
      rejectedAt("rooms", 0, "joined"),
    );
  });

  it("rejects a clear title on a hosted row", () => {
    expect(decodeHostedRooms({ rooms: [roomSummary({ title: "Viagem" })] })).toMatchObject(
      rejectedAt("rooms", 0, "title"),
    );
  });
});

describe("decodeAnnounceRoomResult", () => {
  it("decodes the event id", () => {
    const decoded = decodeAnnounceRoomResult({ eventId: 9 });
    expect(decoded).toMatchObject({ ok: true, value: { eventId: 9 } });
  });

  it("rejects unknown or missing keys", () => {
    expect(decodeAnnounceRoomResult({ eventId: 9, extra: 1 })).toMatchObject(rejectedAt("extra"));
    expect(decodeAnnounceRoomResult({})).toMatchObject(rejectedAt("eventId"));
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
    guestBills: null,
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

describe("decodeRoomLedgerCompletion", () => {
  it("decodes every completion action", () => {
    for (const action of COMPLETION_ACTIONS) {
      expect(decodeRoomLedgerCompletion(ledgerCompletion({ action }))).toMatchObject({
        ok: true,
        value: { roomId: ID, versionNo: 2, lifecycle: "active", billCt: "\\x0a0b", action },
      });
    }
  });

  it("decodes the bills a claim would take, and nothing else about them", () => {
    const guestBills = { count: 2, changedAtSeq: 57 };

    expect(decodeRoomLedgerCompletion(ledgerCompletion({ guestBills }))).toMatchObject({
      ok: true,
      value: { guestBills: { count: 2, changedAtSeq: 57 } },
    });
    expect(
      decodeRoomLedgerCompletion(ledgerCompletion({ guestBills: { ...guestBills, amountCents: 100 } })),
    ).toMatchObject(rejectedAt("guestBills", "amountCents"));
  });

  it("rejects a field that the action kind does not carry", () => {
    expect(
      decodeRoomLedgerCompletion(ledgerCompletion({ action: { kind: "view_expense", expenseId: ID } })),
    ).toMatchObject(rejectedAt("action", "groupId"));
    expect(
      decodeRoomLedgerCompletion(ledgerCompletion({ action: { kind: "claim_guest", expenseId: ID } })),
    ).toMatchObject(rejectedAt("action", "expenseId"));
  });

  it("rejects an unknown action kind", () => {
    expect(decodeRoomLedgerCompletion(ledgerCompletion({ action: { kind: "delete_room" } }))).toMatchObject(
      rejectedAt("action", "kind"),
    );
  });

  it("rejects an action whose kind is not a string", () => {
    expect(decodeRoomLedgerCompletion(ledgerCompletion({ action: { kind: 7 } }))).toMatchObject({
      ok: false,
    });
  });

  it("rejects an unknown lifecycle, a fractional version, and a clear root field", () => {
    expect(decodeRoomLedgerCompletion(ledgerCompletion({ lifecycle: "archived" }))).toMatchObject(
      rejectedAt("lifecycle"),
    );
    expect(decodeRoomLedgerCompletion(ledgerCompletion({ versionNo: 1.5 }))).toMatchObject(rejectedAt("versionNo"));
    expect(decodeRoomLedgerCompletion(ledgerCompletion({ title: "Viagem" }))).toMatchObject(rejectedAt("title"));
  });
});

describe("decodeRoomLedgerGuestRedeem", () => {
  it("decodes the redeem ack with the keyring sealed at the current epoch", () => {
    expect(decodeRoomLedgerGuestRedeem(guestRedeem())).toMatchObject({
      ok: true,
      value: {
        ack: { groupId: ID, ledgerVersion: 7, eventId: null },
        keyring: { groupId: ID, currentEpoch: 3, sealedKeyring: "\\x0a0b" },
      },
    });
  });

  it("decodes a redeem without a keyring", () => {
    expect(decodeRoomLedgerGuestRedeem(guestRedeem({ keyring: null }))).toMatchObject({
      ok: true,
      value: { keyring: null },
    });
  });

  it("rejects an extra key on the keyring", () => {
    expect(
      decodeRoomLedgerGuestRedeem(
        guestRedeem({ keyring: { groupId: ID, currentEpoch: 3, sealedKeyring: "\\x0a0b", extra: 1 } }),
      ),
    ).toMatchObject(rejectedAt("keyring", "extra"));
  });

  it("rejects a sealed keyring that is not bytea hex", () => {
    expect(
      decodeRoomLedgerGuestRedeem(guestRedeem({ keyring: { groupId: ID, currentEpoch: 3, sealedKeyring: "0a0b" } })),
    ).toMatchObject(rejectedAt("keyring", "sealedKeyring"));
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
    expect(decodeRoomFinalizationParticipants([{ roomParticipantId: PARTICIPANT_ID }])).toMatchObject(
      rejectedAt(0, "userId"),
    );
  });

  it("rejects a route with an extra key", () => {
    expect(
      decodeRoomFinalizationParticipants([{ roomParticipantId: PARTICIPANT_ID, userId: null, name: "Bia" }]),
    ).toMatchObject(rejectedAt(0, "name"));
  });

  it("rejects an empty user id", () => {
    expect(decodeRoomFinalizationParticipants([{ roomParticipantId: PARTICIPANT_ID, userId: "" }])).toMatchObject(
      rejectedAt(0, "userId"),
    );
  });

  it("rejects a root that is not an array", () => {
    expect(decodeRoomFinalizationParticipants({})).toMatchObject(rejectedAt());
  });
});
