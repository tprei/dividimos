import { describe, expect, it } from "vitest";
import type { WireBootstrap } from "@/types/ledger";
import {
  decodeBootstrap,
  decodeChatMessage,
  decodeConversation,
  decodeExpenseDetail,
  decodeExpensePayload,
  decodeGroupEvent,
  decodeGuestClaimResolution,
  decodeGuestParticipant,
  decodeInviteLink,
  decodeInvitePreview,
  decodeLedgerEvent,
  decodeMe,
  decodeMutationAck,
  decodeActiveAccountKey,
  decodeUserProfile,
  decodeUserProfileWithKey,
  decodeVendorCharge,
  decodeVendorCharges,
} from "./decode";
import { decodeSettlementDetail } from "./decode-settlement-detail";

describe("decodeBootstrap", () => {
  const fixture: WireBootstrap = {
    me: {
      id: "user-1",
      handle: "alice",
      name: "Alice",
      avatarUrl: null,
      isBot: false,
      email: "alice@example.com",
      pixKeyType: "email",
      pixKeyHint: "al***@example.com",
      onboarded: true,
      notificationPreferences: {
        expenses: true,
        settlements: false,
      },
    },
    groups: [
      {
        group: {
          id: "group-1",
          kind: "group",
          name: "Trip",
          creatorId: "user-1",
          dmUserA: null,
          dmUserB: null,
          ledgerVersion: 3,
          createdAt: "2026-09-01T12:00:00.000Z",
        },
        dmCounterparty: null,
        dmState: "normal",
        members: [
          {
            groupId: "group-1",
            userId: "user-1",
            status: "accepted",
            invitedBy: null,
            acceptedAt: "2026-09-01T12:00:00.000Z",
            user: {
              id: "user-1",
              handle: "alice",
              name: "Alice",
              avatarUrl: null,
              isBot: false,
            },
          },
        ],
        balances: [
          {
            kind: "user",
            participantId: "user-1",
            netCents: 1500,
          },
        ],
        guests: [{ id: "guest-1", displayName: "Zé", expenseId: "exp-1" }],
        settlements: [
          {
            id: "settle-1",
            operationId: "op-1",
            groupId: "group-1",
            fromUserId: "user-2",
            toUserId: "user-1",
            amountCents: 1500,
            status: "confirmed",
            createdBy: "user-2",
            createdAt: "2026-09-02T10:00:00.000Z",
            confirmedAt: null,
            voidedAt: null,
            voidedBy: null,
          },
        ],
        recentExpenses: [
          {
            id: "exp-1",
            groupId: "group-1",
            creatorId: "user-1",
            status: "active",
            occurredOn: "2026-09-01",
            createdAt: "2026-09-01T13:00:00.000Z",
            versionNo: 1,
            title: "Lunch",
            merchantName: "Cafe",
            expenseType: "single_amount",
            totalCents: 3000,
            myShareCents: 1500,
            myPaidCents: 3000,
            participantCount: 2,
          },
        ],
        expenseCount: 0,
        lastEventId: 42,
        unreadCount: 0,
        lastMessage: {
          content: "See you there!",
          erased: false,
          senderId: "user-1",
          createdAt: "2026-09-02T11:00:00.000Z",
          sender: {
            id: "user-1",
            handle: "alice",
            name: "Alice",
            avatarUrl: null,
            isBot: false,
          },
        },
        lastActivityAt: "2026-09-02T11:00:00.000Z",
        pairwiseEdges: [
          {
            fromKind: "user",
            fromId: "user-2",
            toId: "user-1",
            amountCents: 1500,
          },
        ],
      },
    ],
    serverTime: "2026-09-05T00:00:00.000Z",
  };

  it("returns ok: true with value deep-equal to the fixture", () => {
    const result = decodeBootstrap(fixture);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual(fixture);
    }
  });

  it("rejects extra key at root", () => {
    const invalid = { ...fixture, extraKey: "unexpected" };
    const result = decodeBootstrap(invalid);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issue.code).toBe("invalid_wire");
      expect(result.issue.path).toEqual(["extraKey"]);
    }
  });

  it("rejects missing serverTime", () => {
    const invalid: Record<string, unknown> = { ...fixture };
    delete invalid.serverTime;
    const result = decodeBootstrap(invalid);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issue.code).toBe("invalid_wire");
      expect(result.issue.path).toEqual(["serverTime"]);
    }
  });

  it("rejects missing expenseCount", () => {
    const invalid = JSON.parse(JSON.stringify(fixture));
    delete invalid.groups[0].expenseCount;
    const result = decodeBootstrap(invalid);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issue.code).toBe("invalid_wire");
      expect(result.issue.path).toEqual(["groups", 0, "expenseCount"]);
    }
  });

  it("rejects netCents as a string", () => {
    const invalid = JSON.parse(JSON.stringify(fixture));
    invalid.groups[0].balances[0].netCents = "1500";
    const result = decodeBootstrap(invalid);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issue.code).toBe("invalid_wire");
      expect(result.issue.path).toEqual(["groups", 0, "balances", 0, "netCents"]);
    }
  });

  it("rejects kind outside the enum", () => {
    const invalid = JSON.parse(JSON.stringify(fixture));
    invalid.groups[0].group.kind = "nonexistent_kind";
    const result = decodeBootstrap(invalid);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issue.code).toBe("invalid_wire");
      expect(result.issue.path).toEqual(["groups", 0, "group", "kind"]);
    }
  });

  it("rejects lastMessage missing a key", () => {
    const invalid = JSON.parse(JSON.stringify(fixture));
    delete invalid.groups[0].lastMessage.createdAt;
    const result = decodeBootstrap(invalid);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issue.code).toBe("invalid_wire");
      expect(result.issue.path).toEqual(["groups", 0, "lastMessage", "createdAt"]);
    }
  });

  it("rejects a pairwiseEdges entry with an unknown key", () => {
    const invalid = JSON.parse(JSON.stringify(fixture));
    invalid.groups[0].pairwiseEdges[0].toKind = "user";
    const result = decodeBootstrap(invalid);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issue.code).toBe("invalid_wire");
      expect(result.issue.path).toEqual(["groups", 0, "pairwiseEdges", 0, "toKind"]);
    }
  });

  it("accepts a pending group snapshot with lastActivityAt: null", () => {
    const pendingSnapshot = {
      ...fixture.groups[0],
      balances: [],
      guests: [],
      settlements: [],
      pairwiseEdges: [],
      recentExpenses: [],
      expenseCount: 0,
      unreadCount: 0,
      lastMessage: null,
      lastEventId: 0,
      lastActivityAt: null,
    };
    const pendingBootstrap = { ...fixture, groups: [pendingSnapshot] };
    const result = decodeBootstrap(pendingBootstrap);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.groups[0].lastActivityAt).toBeNull();
    }
  });

  it("rejects a pairwiseEdges entry with a non-integer amount", () => {
    const invalid = JSON.parse(JSON.stringify(fixture));
    invalid.groups[0].pairwiseEdges[0].amountCents = 15.5;
    const result = decodeBootstrap(invalid);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issue.code).toBe("invalid_wire");
      expect(result.issue.path).toEqual(["groups", 0, "pairwiseEdges", 0, "amountCents"]);
    }
  });

  it("rejects a v1 snapshot that grew lifecycle keys", () => {
    const invalid = JSON.parse(JSON.stringify(fixture));
    invalid.groups[0].archivedAt = null;
    const result = decodeBootstrap(invalid);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issue.code).toBe("invalid_wire");
      expect(result.issue.path).toEqual(["groups", 0, "archivedAt"]);
    }

    const withGroupLatch = JSON.parse(JSON.stringify(fixture));
    withGroupLatch.groups[0].group.financialHistorySharedAt = null;
    const groupResult = decodeBootstrap(withGroupLatch);
    expect(groupResult.ok).toBe(false);
    if (!groupResult.ok) {
      expect(groupResult.issue.path).toEqual(["groups", 0, "group", "financialHistorySharedAt"]);
    }
  });

  it("tolerates a snapshot without dmCounterparty as null", () => {
    const invalid = JSON.parse(JSON.stringify(fixture));
    delete invalid.groups[0].dmCounterparty;
    const result = decodeBootstrap(invalid);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.groups[0].dmCounterparty).toBeNull();
    }
  });

  it("rejects a snapshot without dmState", () => {
    const invalid = JSON.parse(JSON.stringify(fixture));
    delete invalid.groups[0].dmState;
    const result = decodeBootstrap(invalid);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issue.code).toBe("invalid_wire");
      expect(result.issue.path).toEqual(["groups", 0, "dmState"]);
    }
  });

  it("rejects a snapshot whose dmState is unknown", () => {
    const invalid = JSON.parse(JSON.stringify(fixture));
    invalid.groups[0].dmState = "closed";
    const result = decodeBootstrap(invalid);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issue.code).toBe("invalid_wire");
      expect(result.issue.path).toEqual(["groups", 0, "dmState"]);
    }
  });

  it("rejects a non-DM snapshot that carries a dmCounterparty", () => {
    const invalid = JSON.parse(JSON.stringify(fixture));
    invalid.groups[0].dmCounterparty = {
      id: "user-2",
      handle: "bob",
      name: "Bob",
      avatarUrl: null,
      isBot: false,
    };
    const result = decodeBootstrap(invalid);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issue.path).toEqual(["groups", 0, "dmCounterparty"]);
    }
  });
});

describe("chat erasure wire contract", () => {
  const message = {
    id: "11111111-1111-1111-1111-111111111111",
    clientId: "22222222-2222-2222-2222-222222222222",
    groupId: "group-1",
    senderId: "user-1",
    content: "See you there!",
    erased: false,
    createdAt: "2026-09-02T11:00:00.000Z",
    sender: {
      id: "user-1",
      handle: "alice",
      name: "Alice",
      avatarUrl: null,
      isBot: false,
    },
  };

  it("accepts an erased message with null content", () => {
    const result = decodeChatMessage({ ...message, content: null, erased: true });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.erased).toBe(true);
      expect(result.value.content).toBeNull();
    }
  });

  it("rejects an erased message that still carries text", () => {
    const result = decodeChatMessage({ ...message, erased: true });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issue.path).toEqual(["content"]);
    }
  });

  it("rejects a non-erased message with null content", () => {
    const result = decodeChatMessage({ ...message, content: null });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issue.path).toEqual(["content"]);
    }
  });

  it("tolerates a message without the erased key when the content is intact", () => {
    const invalid: Record<string, unknown> = { ...message };
    delete invalid.erased;
    const result = decodeChatMessage(invalid);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.erased).toBe(false);
      expect(result.value.content).toBe("See you there!");
    }
  });

  it("rejects a message without the erased key when the content is null", () => {
    const invalid: Record<string, unknown> = { ...message, content: null };
    delete invalid.erased;
    const result = decodeChatMessage(invalid);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issue.path).toEqual(["content"]);
    }
  });

  it("rejects a malformed erased value", () => {
    const result = decodeChatMessage({ ...message, erased: "yes" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issue.path).toEqual(["erased"]);
    }
  });

  it("tolerates a missing sender as null", () => {
    const invalid: Record<string, unknown> = { ...message };
    delete invalid.sender;
    const result = decodeChatMessage(invalid);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.sender).toBeNull();
    }
  });

  it("rejects a malformed sender", () => {
    const result = decodeChatMessage({ ...message, sender: "alice" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issue.path).toEqual(["sender"]);
    }
  });
});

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
    pixKeyType: "email",
    pixKeyHint: "al***@example.com",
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

  it("decodes group event with arbitrary json payload", () => {
    const event = {
      id: 1,
      groupId: "g-1",
      actorId: "u-1",
      kind: "expense_created",
      expenseId: "e-1",
      settlementId: null,
      subjectUserId: null,
      payload: { title: "Dinner", totalCents: 5000, customData: [1, 2, 3] },
      createdAt: "2026-09-01T00:00:00.000Z",
      actor: { id: "u-1", handle: "u1", name: "User 1", avatarUrl: null, isBot: false },
      expenseTitle: "Dinner",
    };
    const result = decodeGroupEvent(event);
    expect(result.ok).toBe(true);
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
      payload: { roomId: "00000000-0000-4000-8000-000000000011", title: "Bar", totalCents: 100 },
      createdAt: "2026-09-01T00:00:00.000Z",
      actor: { id: "u-1", handle: "u1", name: "User 1", avatarUrl: null, isBot: false },
      expenseTitle: null,
    };
    const summary = {
      id: "00000000-0000-4000-8000-000000000011",
      groupId: "00000000-0000-4000-8000-000000000010",
      status: "open",
      revision: 3,
      title: "Bar",
      occurredOn: "2026-09-01",
      totalCents: 100,
      host: { id: "00000000-0000-4000-8000-000000000012", handle: "u1", name: "User 1", avatarUrl: null, isBot: false },
      createdAt: "2026-09-01T00:00:00.000Z",
      itemCount: 1,
      ownedItemCount: 0,
      claimers: [],
      expenseId: null,
    };

    const absent = decodeGroupEvent(roomEvent);
    expect(absent.ok && "assignmentRoom" in absent.value).toBe(false);
    expect(decodeGroupEvent({ ...roomEvent, assignmentRoom: null })).toMatchObject({
      ok: true,
      value: { assignmentRoom: null },
    });
    expect(decodeGroupEvent({ ...roomEvent, assignmentRoom: summary })).toMatchObject({
      ok: true,
      value: { assignmentRoom: summary },
    });
    expect(
      decodeGroupEvent({ ...roomEvent, assignmentRoom: { ...summary, status: "draft" } }),
    ).toMatchObject({ ok: false, issue: { path: ["assignmentRoom", "status"] } });
    expect(
      decodeGroupEvent({ ...roomEvent, assignmentRoom: summary, assignmentRoomAccess: "removed" }),
    ).toMatchObject({ ok: true, value: { assignmentRoomAccess: "removed" } });
    expect(
      decodeGroupEvent({ ...roomEvent, assignmentRoom: summary, assignmentRoomAccess: "host" }),
    ).toMatchObject({ ok: false, issue: { path: ["assignmentRoomAccess"] } });
  });

  it("decodes encrypted ledger events by fact ids and position, never by title", () => {
    const event = {
      id: 3, groupId: "g-1", actorId: "u-1", kind: "expense_edited", expenseId: "e-1", settlementId: null,
      subjectUserId: null, payload: {}, createdAt: "2026-09-01T00:00:00.000Z", actor: null,
      ledgerPosition: { seq: 7, versionNo: 2 },
    };
    expect(decodeLedgerEvent(event)).toEqual({ ok: true, value: event });
    expect(decodeLedgerEvent({ ...event, ledgerPosition: null }).ok).toBe(true);
    expect(decodeLedgerEvent({ ...event, expenseTitle: "Dinner" })).toMatchObject({ ok: false, issue: { path: ["expenseTitle"] } });
    expect(decodeLedgerEvent({ ...event, ledgerPosition: { seq: 7 } }))
      .toMatchObject({ ok: false, issue: { path: ["ledgerPosition", "versionNo"] } });
  });

  it("decodes chat message and conversation", () => {
    const msg = {
      id: "m-1",
      clientId: "c-1",
      groupId: "g-1",
      senderId: "u-1",
      content: "Hello",
      erased: false,
      createdAt: "2026-09-01T00:00:00.000Z",
      sender: { id: "u-1", handle: "u1", name: "User 1", avatarUrl: null, isBot: false },
    };
    expect(decodeChatMessage(msg).ok).toBe(true);

    const conv = {
      messages: [msg],
      messageCursor: { createdAt: "2026-09-01T00:00:00.123456+00:00", id: "m-1" },
      messagesComplete: false,
      events: [],
      eventCursor: { createdAt: "2026-09-01T00:00:00+00", id: 42 },
      eventsComplete: true,
      readWatermark: { lastReadAt: "2026-09-01T00:00:00.500000Z", lastReadMessageId: "m-1" },
    };
    const decoded = decodeConversation(conv);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;

    // Cursor timestamps keep microsecond precision, and event ids become
    // strings because a PostgreSQL bigint cannot round-trip as a JS number.
    expect(decoded.value.messageCursor?.createdAt).toBe("2026-09-01T00:00:00.123456Z");
    expect(decoded.value.eventCursor?.createdAt).toBe("2026-09-01T00:00:00.000000Z");
    expect(decoded.value.eventCursor?.id).toBe("42");
    expect(decoded.value.readWatermark?.lastReadMessageId).toBe("m-1");

    // The old two-key envelope and an unsafe event id must be rejected.
    expect(decodeConversation({ messages: [msg], events: [] }).ok).toBe(false);
    expect(
      decodeConversation({
        ...conv,
        eventCursor: { createdAt: "2026-09-01T00:00:00Z", id: 2 ** 53 },
      }).ok,
    ).toBe(false);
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
      groupName: "Test Group",
      memberCount: 5,
      creatorName: "Alice",
      valid: true,
      groupId: "11111111-1111-4111-8111-111111111111",
      currentEpoch: 2,
      sealedKeyring: "\\x0a0b",
    };
    expect(decodeInvitePreview(preview).ok).toBe(true);
    expect(decodeInvitePreview({ ...preview, currentEpoch: 0 }).ok).toBe(false);
    expect(decodeInvitePreview({ ...preview, sealedKeyring: "0a0b" }).ok).toBe(false);
  });

  it("decodes guest claim resolution", () => {
    const claim = {
      guestId: "g-1",
      displayName: "Guest 1",
      expenseTitle: "Dinner",
      groupName: "Trip",
      shareCents: 2000,
      status: "ready",
      groupId: "11111111-1111-4111-8111-111111111111",
      currentEpoch: 1,
      sealedKeyring: "\\x0a",
    };
    expect(decodeGuestClaimResolution(claim).ok).toBe(true);
    expect(decodeGuestClaimResolution({ ...claim, groupId: null, currentEpoch: null, sealedKeyring: null }).ok).toBe(
      true,
    );
    expect(decodeGuestClaimResolution({ ...claim, currentEpoch: 0 }).ok).toBe(false);
  });

  it("decodes vendor charges", () => {
    const charge = {
      id: "vc-1",
      userId: "u-1",
      amountCents: 500,
      description: "Coffee",
      status: "received",
      createdAt: "2026-09-01T00:00:00.000Z",
      confirmedAt: "2026-09-01T00:01:00.000Z",
    };
    expect(decodeVendorCharge(charge).ok).toBe(true);
    expect(decodeVendorCharges([charge]).ok).toBe(true);
  });

  it("decodes expense detail", () => {
    const detail = {
      expense: {
        id: "e-1",
        groupId: "g-1",
        creatorId: "u-1",
        status: "active",
        currentVersionNo: 1,
        occurredOn: "2026-09-01",
        createdAt: "2026-09-01T00:00:00.000Z",
        deletedAt: null,
        deletedBy: null,
      },
      current: {
        expenseId: "e-1",
        versionNo: 1,
        authorId: "u-1",
        createdAt: "2026-09-01T00:00:00.000Z",
        occurredOn: "2026-09-01",
        title: "Coffee",
        merchantName: null,
        expenseType: "single_amount",
        totalCents: 1000,
        serviceFeeBasisPoints: 0,
        fixedFeeCents: 0,
        payload: {
          items: [],
          participants: [{ kind: "user", userId: "u-1" }],
          shares: [1000],
          payers: [{ participantIndex: 0, amountCents: 1000 }],
          itemAssignments: null,
        },
        changeSummary: null,
      },
      versions: [],
      participants: [
        {
          participantIndex: 0,
          kind: "user",
          shareCents: 1000,
          paidCents: 1000,
          user: { id: "u-1", handle: "u1", name: "User 1", avatarUrl: null, isBot: false },
          guest: null,
        },
      ],
      group: {
        id: "g-1",
        name: "Trip",
        kind: "group",
      },
    };
    expect(decodeExpenseDetail(detail).ok).toBe(true);
  });
  it("decodes guest participants with the claim link generation and exact keys", () => {
    const guest = {
      id: "guest-1",
      displayName: "Zé",
      claimedBy: null,
      claimLinkGeneration: 2,
    };
    const result = decodeGuestParticipant(guest);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual(guest);
    }

    expect(
      decodeGuestParticipant({ ...guest, unexpected: true }).ok,
    ).toBe(false);
    expect(
      decodeGuestParticipant({
        id: "guest-1",
        displayName: "Zé",
        claimedBy: null,
      }).ok,
    ).toBe(false);
    expect(
      decodeGuestParticipant({
        id: "guest-1",
        displayName: "Zé",
        claimedBy: null,
        claimLinkGeneration: 1.5,
      }).ok,
    ).toBe(false);
  });
});

describe("decodeSettlementDetail", () => {
  const base = {
    id: "set-1",
    operationId: "op-1",
    groupId: "group-1",
    fromUserId: "user-1",
    toUserId: "user-2",
    amountCents: 3000,
    status: "confirmed",
    createdBy: "user-1",
    createdAt: "2026-09-06T12:00:00.000Z",
    confirmedAt: "2026-09-06T12:00:00.000Z",
    voidedAt: null,
    voidedBy: null,
  };

  it("unwraps the settlement key and decodes the payload", () => {
    const result = decodeSettlementDetail({ settlement: base });
    expect(result).toEqual({ ok: true, value: base });
  });

  it("rejects anything but the exact wrapper key", () => {
    expect(decodeSettlementDetail({ settlement: base, extra: 1 }).ok).toBe(false);
    expect(decodeSettlementDetail({}).ok).toBe(false);
    expect(decodeSettlementDetail(null).ok).toBe(false);
    expect(decodeSettlementDetail("settlement").ok).toBe(false);
  });

  it("rejects a malformed settlement payload", () => {
    expect(decodeSettlementDetail({ settlement: { ...base, amountCents: "30" } }).ok).toBe(false);
    expect(decodeSettlementDetail({ settlement: { ...base, status: "pending" } }).ok).toBe(false);
  });
});
