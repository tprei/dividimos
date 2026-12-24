import { describe, expect, it } from "vitest";
import { decodeLedgerEvents } from "@/conversations/infrastructure/event-wire";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { decodeLedgerRoomKey } from "@/rooms/infrastructure/room-key-wire";
import {
  decodeInviteLink,
  decodeInvitePreview,
  decodeIssuedLedgerClaim,
  decodeLedgerClaimCapability,
} from "@/groups/infrastructure/invite-wire";
import { decodeMe } from "@/people/infrastructure/profile-wire";
import { decodeExpensePayload } from "@/ledger/infrastructure/expense-wire";
import { decodeActiveAccountKey, decodeUserProfileWithKey } from "@/people/infrastructure/account-key-wire";
import { decodeUserProfile } from "@/people/infrastructure/profile-wire";
import { decodeChangeSummary } from "@/ledger/infrastructure/expense-wire";

describe("decodeMutationAck", () => {
  it("accepts {groupId, ledgerVersion, eventId: null}", () => {
    const raw = {
      groupId: "group-1",
      ledgerVersion: 4,
      eventId: null,
    };
    const result = decodeMutationAck(raw);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({
        groupId: "group-1",
        ledgerVersion: 4,
        eventId: null,
      });
    }
  });

  it("accepts with expenseId and versionNo", () => {
    const raw = {
      groupId: "group-1",
      ledgerVersion: 5,
      eventId: 99,
      expenseId: "exp-123",
      versionNo: 2,
    };
    const result = decodeMutationAck(raw);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({
        groupId: "group-1",
        ledgerVersion: 5,
        eventId: 99,
        expenseId: "exp-123",
        versionNo: 2,
      });
    }
  });

  it("rejects an unknown key", () => {
    const raw = {
      groupId: "group-1",
      ledgerVersion: 1,
      eventId: null,
      unknownKey: "bad",
    };
    const result = decodeMutationAck(raw);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issue.code).toBe("invalid_wire");
      expect(result.issue.path).toEqual(["unknownKey"]);
    }
  });
});

describe("decodeExpensePayload", () => {
  it("accepts a guest with guestId: null", () => {
    const raw = {
      items: [],
      participants: [
        {
          kind: "guest",
          guestId: null,
          displayName: "Guest Bob",
        },
      ],
      shares: [1000],
      payers: [{ participantIndex: 0, amountCents: 1000 }],
      itemAssignments: null,
    };
    const result = decodeExpensePayload(raw);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.participants[0]).toEqual({
        kind: "guest",
        guestId: null,
        displayName: "Guest Bob",
      });
    }
  });

  it("accepts the authored split method the server now sends", () => {
    const raw = {
      items: [],
      participants: [{ kind: "user", userId: "user-1" }],
      shares: [1000],
      payers: [{ participantIndex: 0, amountCents: 1000 }],
      itemAssignments: null,
      splitMethod: "percentage",
    };
    const result = decodeExpensePayload(raw);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.splitMethod).toBe("percentage");
  });

  it("accepts a version written before the method was recorded", () => {
    const raw = {
      items: [],
      participants: [{ kind: "user", userId: "user-1" }],
      shares: [1000],
      payers: [{ participantIndex: 0, amountCents: 1000 }],
      itemAssignments: null,
    };
    const result = decodeExpensePayload(raw);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.splitMethod).toBeNull();
  });

  it("treats a null method as not stated", () => {
    const raw = {
      items: [],
      participants: [{ kind: "user", userId: "user-1" }],
      shares: [1000],
      payers: [{ participantIndex: 0, amountCents: 1000 }],
      itemAssignments: null,
      splitMethod: null,
    };
    const result = decodeExpensePayload(raw);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.splitMethod).toBeNull();
  });

  it("rejects a method the division controls cannot produce", () => {
    const raw = {
      items: [],
      participants: [{ kind: "user", userId: "user-1" }],
      shares: [1000],
      payers: [{ participantIndex: 0, amountCents: 1000 }],
      itemAssignments: null,
      splitMethod: "weighted",
    };
    const result = decodeExpensePayload(raw);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issue.path).toEqual(["splitMethod"]);
  });

  it("keeps an icon key this build does not know", () => {
    const raw = {
      items: [
        {
          description: "Chopp",
          quantityMilliunits: 1000,
          unitPriceCents: 1200,
          totalPriceCents: 1200,
          icon: "caviar",
        },
      ],
      participants: [{ kind: "user", userId: "user-1" }],
      shares: [1200],
      payers: [{ participantIndex: 0, amountCents: 1200 }],
      itemAssignments: null,
    };
    const result = decodeExpensePayload(raw);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.items[0]?.icon).toBe("caviar");
  });

  it("rejects a malformed icon key", () => {
    const raw = {
      items: [
        {
          description: "Chopp",
          quantityMilliunits: 1000,
          unitPriceCents: 1200,
          totalPriceCents: 1200,
          icon: "Pizza",
        },
      ],
      participants: [{ kind: "user", userId: "user-1" }],
      shares: [1200],
      payers: [{ participantIndex: 0, amountCents: 1200 }],
      itemAssignments: null,
    };
    const result = decodeExpensePayload(raw);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issue.path).toEqual(["items", 0, "icon"]);
  });

  it("rejects a payer with a non-integer amount", () => {
    const raw = {
      items: [],
      participants: [{ kind: "user", userId: "user-1" }],
      shares: [1000],
      payers: [{ participantIndex: 0, amountCents: 12.5 }],
      itemAssignments: null,
    };
    const result = decodeExpensePayload(raw);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issue.code).toBe("invalid_wire");
      expect(result.issue.path).toEqual(["payers", 0, "amountCents"]);
    }
  });

  it("drops an explicit undefined icon instead of keeping the key", () => {
    const raw = {
      items: [
        {
          description: "Chopp",
          quantityMilliunits: 1000,
          unitPriceCents: 1200,
          totalPriceCents: 1200,
          icon: undefined,
        },
      ],
      participants: [{ kind: "user", userId: "user-1" }],
      shares: [1200],
      payers: [{ participantIndex: 0, amountCents: 1200 }],
      itemAssignments: null,
    };
    const result = decodeExpensePayload(raw);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.items).toStrictEqual([
        {
          description: "Chopp",
          quantityMilliunits: 1000,
          unitPriceCents: 1200,
          totalPriceCents: 1200,
        },
      ]);
    }
  });

  it("rejects a participant with an unknown kind at its kind", () => {
    const raw = {
      items: [],
      participants: [{ kind: "bot", userId: "user-1" }],
      shares: [1000],
      payers: [{ participantIndex: 0, amountCents: 1000 }],
      itemAssignments: null,
    };
    const result = decodeExpensePayload(raw);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issue.path).toEqual(["participants", 0, "kind"]);
  });
});

describe("decodeChangeSummary", () => {
  it("rejects a title that is not a pair at title", () => {
    const raw = {
      title: ["a"],
      totalCents: null,
      participantsAdded: [],
      participantsRemoved: [],
      payersChanged: false,
    };
    const result = decodeChangeSummary(raw);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issue.path).toEqual(["title"]);
  });
});

describe("additional wire decoders", () => {
  it("decodes user profile", () => {
    const user = {
      id: "u-1",
      handle: "bob",
      name: "Bob",
      avatarUrl: "https://example.com/a.png",
      isBot: false,
    };
    expect(decodeUserProfile(user)).toEqual({ ok: true, value: user });
  });

  it("decodes a user profile without isBot defaulting to false", () => {
    const user = { id: "u-1", handle: "bob", name: "Bob", avatarUrl: null };
    expect(decodeUserProfile(user)).toEqual({
      ok: true,
      value: { id: "u-1", handle: "bob", name: "Bob", avatarUrl: null, isBot: false },
    });
  });

  it("rejects a user profile with non-boolean isBot with path ending isBot", () => {
    const user = { id: "u-1", handle: "bob", name: "Bob", avatarUrl: null, isBot: "yes" };
    const result = decodeUserProfile(user);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issue.path.at(-1)).toBe("isBot");
    }
  });

  it("rejects an explicit undefined isBot at isBot", () => {
    const user = { id: "u-1", handle: "bob", name: "Bob", avatarUrl: null, isBot: undefined };
    const result = decodeUserProfile(user);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issue.path).toEqual(["isBot"]);
  });

  describe("decodeUserProfileWithKey", () => {
    const profile = { id: "u-1", handle: "bob", name: "Bob", avatarUrl: null, isBot: false };
    const key = {
      generation: 2,
      identityPublicKey: "\\xaa01",
      encryptionPublicKey: "\\xbb02",
      endorsement: "\\xcc03",
    };

    it("decodes a profile carrying an active key", () => {
      expect(decodeUserProfileWithKey({ ...profile, key })).toEqual({
        ok: true,
        value: { ...profile, key },
      });
    });

    it("decodes a profile whose key is null and defaults isBot", () => {
      expect(decodeUserProfileWithKey({ ...profile, key: null })).toEqual({
        ok: true,
        value: { ...profile, isBot: false, key: null },
      });
    });

    it("requires the key field", () => {
      expect(decodeUserProfileWithKey(profile).ok).toBe(false);
    });

    it("rejects unknown and malformed keys", () => {
      expect(decodeUserProfileWithKey({ ...profile, key, extra: 1 }).ok).toBe(false);
      const result = decodeUserProfileWithKey({ ...profile, key: { ...key, generation: 0 } });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.issue.path).toEqual(["key", "generation"]);
      }
      expect(
        decodeUserProfileWithKey({ ...profile, key: { ...key, identityPublicKey: "aa01" } }).ok,
      ).toBe(false);
      expect(
        decodeUserProfileWithKey({ ...profile, key: { ...key, endorsement: "\\zz" } }).ok,
      ).toBe(false);
    });
  });

  describe("decodeActiveAccountKey", () => {
    it("decodes a well-formed key and rejects bad shapes", () => {
      const key = {
        generation: 1,
        identityPublicKey: "\\xaa01",
        encryptionPublicKey: "\\xbb02",
        endorsement: null,
      };
      expect(decodeActiveAccountKey(key)).toEqual({ ok: true, value: key });
      expect(decodeActiveAccountKey(null).ok).toBe(false);
      expect(decodeActiveAccountKey({ ...key, extra: true }).ok).toBe(false);
      expect(decodeActiveAccountKey({ ...key, generation: 1.5 }).ok).toBe(false);
      expect(decodeActiveAccountKey({ ...key, encryptionPublicKey: "\\xa" }).ok).toBe(false);
    });
  });

  const meFixture = {
    id: "user-1",
    handle: "alice",
    name: "Alice",
    avatarUrl: null,
    isBot: false,
    email: "alice@example.com",
    onboarded: true,
    notificationPreferences: {
      expenses: true,
      settlements: false,
    },
  };

  it("decodes me without isBot defaulting to false", () => {
    const rawMe = { ...meFixture };
    delete (rawMe as Record<string, unknown>).isBot;
    const result = decodeMe(rawMe);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.isBot).toBe(false);
    }
  });

  it("rejects me with non-boolean isBot with path ending isBot", () => {
    const rawMe = { ...meFixture, isBot: "yes" };
    const result = decodeMe(rawMe);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issue.path.at(-1)).toBe("isBot");
    }
  });

  it("decodes me with every notification category update_profile accepts", () => {
    const rawMe = {
      ...meFixture,
      notificationPreferences: {
        expenses: true,
        settlements: false,
        nudges: true,
        groups: false,
        messages: true,
      },
    };
    const result = decodeMe(rawMe);
    expect(result.ok).toBe(true);
  });

  it("rejects me with an unknown notification category", () => {
    const rawMe = {
      ...meFixture,
      notificationPreferences: { ...meFixture.notificationPreferences, digest: true },
    };
    const result = decodeMe(rawMe);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issue.path.at(-1)).toBe("digest");
    }
  });

  it("rejects me with a notification category it does not define at its key", () => {
    const rawMe = { ...meFixture, notificationPreferences: { other: true } };
    expect(decodeMe(rawMe)).toMatchObject({ ok: false, issue: { path: ["notificationPreferences", "other"] } });
  });

  it("rejects me with an explicit undefined notification preference at its key", () => {
    const rawMe = { ...meFixture, notificationPreferences: { expenses: undefined } };
    expect(decodeMe(rawMe)).toMatchObject({ ok: false, issue: { path: ["notificationPreferences", "expenses"] } });
  });

  it("decodes encrypted ledger events by fact ids and position, never by title", () => {
    const event = {
      id: 3, groupId: "g-1", actorId: "u-1", kind: "expense_edited", expenseId: "e-1", settlementId: null,
      subjectUserId: null, payload: {}, createdAt: "2026-09-01T00:00:00.000Z", actor: null,
      ledgerPosition: { seq: 7, versionNo: 2 },
    };
    expect(decodeLedgerEvents([event])).toEqual({ ok: true, value: [event] });
    expect(decodeLedgerEvents([{ ...event, ledgerPosition: null }]).ok).toBe(true);
    expect(decodeLedgerEvents([{ ...event, expenseTitle: "Dinner" }])).toMatchObject({ ok: false, issue: { path: [0, "expenseTitle"] } });
    expect(decodeLedgerEvents([{ ...event, ledgerPosition: { seq: 7 } }]))
      .toMatchObject({ ok: false, issue: { path: [0, "ledgerPosition", "versionNo"] } });
  });

  it("decodes the optional assignmentRoom summary only on room events", () => {
    const roomEvent = {
      id: 2,
      groupId: "00000000-0000-4000-8000-000000000010",
      actorId: "u-1",
      kind: "assignment_room_opened",
      expenseId: null,
      settlementId: null,
      subjectUserId: null,
      payload: { roomId: "00000000-0000-4000-8000-000000000011" },
      createdAt: "2026-09-01T00:00:00.000Z",
      actor: { id: "u-1", handle: "u1", name: "User 1", avatarUrl: null, isBot: false },
      ledgerPosition: null,
    };
    const summary = {
      id: "00000000-0000-4000-8000-000000000011",
      groupId: "00000000-0000-4000-8000-000000000010",
      status: "open",
      revision: 3,
      headerCt: "\\x0a0b",
      summaryCt: "\\x0c0d",
      itemCount: 1,
      ownedItemCount: 0,
      claimers: [],
      host: { id: "00000000-0000-4000-8000-000000000012", handle: "u1", name: "User 1", avatarUrl: null, isBot: false },
      createdAt: "2026-09-01T00:00:00.000Z",
      expenseId: null,
    };

    const absent = decodeLedgerEvents([roomEvent]);
    expect(absent.ok && absent.value.some((event) => "assignmentRoom" in event)).toBe(false);
    expect(decodeLedgerEvents([{ ...roomEvent, assignmentRoom: null }])).toMatchObject({
      ok: true,
      value: [{ assignmentRoom: null }],
    });
    expect(decodeLedgerEvents([{ ...roomEvent, assignmentRoom: summary }])).toMatchObject({
      ok: true,
      value: [{ assignmentRoom: { id: summary.id, status: "open", summaryCt: new Uint8Array([0x0c, 0x0d]) } }],
    });
    expect(
      decodeLedgerEvents([{ ...roomEvent, assignmentRoom: { ...summary, status: "draft" } }]),
    ).toMatchObject({ ok: false, issue: { path: [0, "assignmentRoom", "status"] } });
    expect(
      decodeLedgerEvents([{ ...roomEvent, assignmentRoom: summary, assignmentRoomAccess: "removed" }]),
    ).toMatchObject({ ok: true, value: [{ assignmentRoomAccess: "removed" }] });
    expect(
      decodeLedgerEvents([{ ...roomEvent, assignmentRoom: summary, assignmentRoomAccess: "host" }]),
    ).toMatchObject({ ok: false, issue: { path: [0, "assignmentRoomAccess"] } });
  });

  it("decodes invite link and preview", () => {
    const link = {
      groupId: "g-1",
      token: "tok-abc",
      expiresAt: null,
      maxUses: 10,
    };
    expect(decodeInviteLink(link).ok).toBe(true);

    const preview = {
      memberCount: 5,
      creatorName: "Alice",
      valid: true,
      groupId: "11111111-1111-4111-8111-111111111111",
      currentEpoch: 2,
      sealedKeyring: "\\x0a0b",
      profilePreview: { epoch: 2, revision: 1, ct: "\\x0102" },
    };
    expect(decodeInvitePreview(preview).ok).toBe(true);
    expect(decodeInvitePreview({ ...preview, currentEpoch: 0 }).ok).toBe(false);
    expect(decodeInvitePreview({ ...preview, sealedKeyring: "0a0b" }).ok).toBe(false);
    expect(decodeInvitePreview({ ...preview, profilePreview: { epoch: 0, revision: 1, ct: "\\x0102" } }).ok).toBe(false);
    const photoSized = `\\x${"ab".repeat(16 * 1024)}`;
    expect(decodeInvitePreview({ ...preview, profilePreview: { epoch: 2, revision: 1, ct: photoSized } }).ok).toBe(true);
    const oversized = `\\x${"ab".repeat(180 * 1024 + 1)}`;
    expect(decodeInvitePreview({ ...preview, profilePreview: { epoch: 2, revision: 1, ct: oversized } }).ok).toBe(false);
  });

  it("rejects a ready claim with version 0 at versionNo", () => {
    const raw = {
      status: "ready",
      guestId: "guest-1",
      versionNo: 0,
      groupId: "group-1",
      currentEpoch: 1,
      sealedKeyring: "\\x0a0b",
      sealedPreview: "\\x0c0d",
    };
    expect(decodeLedgerClaimCapability(raw)).toMatchObject({ ok: false, issue: { path: ["versionNo"] } });
  });

  it("rejects a claim capability with an unknown status at status", () => {
    expect(decodeLedgerClaimCapability({ status: "x" })).toMatchObject({ ok: false, issue: { path: ["status"] } });
  });

  it("rejects a room key with an unknown kind at kind", () => {
    expect(decodeLedgerRoomKey({ kind: "x", ct: "\\x0a0b" })).toMatchObject({ ok: false, issue: { path: ["kind"] } });
  });

  it("rejects an invite preview with currentEpoch 0 at currentEpoch", () => {
    const preview = {
      memberCount: 5,
      creatorName: "Alice",
      valid: true,
      groupId: "11111111-1111-4111-8111-111111111111",
      currentEpoch: 0,
      sealedKeyring: "\\x0a0b",
      profilePreview: { epoch: 2, revision: 1, ct: "\\x0102" },
    };
    expect(decodeInvitePreview(preview)).toMatchObject({ ok: false, issue: { path: ["currentEpoch"] } });
  });

  it("rejects an issued claim with a malformed token at token", () => {
    const raw = { token: `gst1_${"a".repeat(42)}`, expiresAt: "2026-09-01T00:00:00.000Z" };
    expect(decodeIssuedLedgerClaim(raw)).toMatchObject({ ok: false, issue: { path: ["token"] } });
  });
});
