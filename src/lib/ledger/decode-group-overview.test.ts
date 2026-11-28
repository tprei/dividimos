import { describe, expect, it } from "vitest";
import type { Me, WireGroupSnapshot } from "@/types/ledger";
import { decodeGroupLedgerMetadata, decodeLedgerBootstrap } from "./decode-group-overview";

const me: Me = {
  id: "user-1",
  handle: "alice",
  name: "Alice",
  avatarUrl: null,
  isBot: false,
  email: "alice@example.com",
  pixKeyType: null,
  pixKeyHint: null,
  onboarded: true,
  notificationPreferences: { expenses: true },
};

function wireSnapshot(groupId: string): WireGroupSnapshot {
  return {
    group: {
      id: groupId,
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
        groupId,
        userId: "user-1",
        status: "accepted",
        invitedBy: null,
        acceptedAt: "2026-09-01T12:00:00.000Z",
        user: { id: "user-1", handle: "alice", name: "Alice", avatarUrl: null, isBot: false },
      },
    ],
    balances: [{ kind: "user", participantId: "user-1", netCents: 1500 }],
    guests: [],
    settlements: [],
    recentExpenses: [],
    expenseCount: 0,
    lastEventId: 42,
    unreadCount: 2,
    lastMessage: null,
    lastActivityAt: "2026-09-02T11:00:00.000Z",
    pairwiseEdges: [],
  };
}

describe("decodeLedgerBootstrap", () => {
  const { group, dmCounterparty, dmState, members, lastEventId, unreadCount, lastMessage, lastActivityAt } =
    wireSnapshot("group-1");
  const metadata = {
    group, dmCounterparty, dmState, members, lastEventId, unreadCount, lastMessage, lastActivityAt,
    archivedAt: null, financialHistorySharedAt: null, formerMembers: [], avatar: { kind: "emoji", emoji: "🍕" },
  };
  const decode = (overrides: Record<string, unknown>) =>
    decodeLedgerBootstrap({ me, groups: [{ ...metadata, ...overrides }], serverTime: "2026-09-05T00:00:00.000Z" });

  it("decodes membership metadata exactly", () => {
    expect(decode({})).toEqual({
      ok: true, value: { me, groups: [metadata], serverTime: "2026-09-05T00:00:00.000Z" },
    });
  });

  it("carries the lifecycle fields through the bootstrap", () => {
    const lifecycle = {
      archivedAt: "2026-09-10T08:00:00.000Z",
      financialHistorySharedAt: "2026-09-09T08:00:00.000Z",
      formerMembers: [{ id: "user-9", handle: "jennie", name: "Jennie", avatarUrl: null, isBot: false }],
    };
    expect(decode(lifecycle)).toEqual({
      ok: true, value: { me, groups: [{ ...metadata, ...lifecycle }], serverTime: "2026-09-05T00:00:00.000Z" },
    });
  });

  it("rejects a group entry that misses the lifecycle keys", () => {
    const entry = Object.fromEntries(Object.entries(metadata).filter(([key]) => key !== "formerMembers"));
    expect(decodeLedgerBootstrap({ me, groups: [entry], serverTime: "2026-09-05T00:00:00.000Z" })).toEqual({
      ok: false, issue: { code: "invalid_wire", path: ["groups", 0, "formerMembers"] },
    });
  });

  it.each([
    [{ balances: [] }, ["groups", 0, "balances"]],
    [{ dmCounterparty: members[0].user }, ["groups", 0, "dmCounterparty"]],
    [{ dmState: "closed" }, ["groups", 0, "dmState"]],
    [{ unreadCount: -1 }, ["groups", 0, "unreadCount"]],
    [{ avatar: { kind: "photo", photoId: "photo-1", emoji: "🍕" } }, ["groups", 0, "avatar", "emoji"]],
  ])("rejects %j", (overrides, path) => {
    expect(decode(overrides)).toEqual({ ok: false, issue: { code: "invalid_wire", path } });
  });
});

describe("decodeGroupLedgerMetadata lifecycle fields", () => {
  const { group, dmCounterparty, dmState, members, lastEventId, unreadCount, lastMessage, lastActivityAt } =
    wireSnapshot("group-1");
  const metadata = {
    group, dmCounterparty, dmState, members, lastEventId, unreadCount, lastMessage, lastActivityAt,
    archivedAt: "2026-09-10T08:00:00.000Z",
    financialHistorySharedAt: "2026-09-09T08:00:00.000Z",
    formerMembers: [{ id: "user-9", handle: "jennie", name: "Jennie", avatarUrl: null, isBot: false }],
    avatar: { kind: "emoji", emoji: "🍕" },
  };

  it("decodes archivedAt, financialHistorySharedAt and former members", () => {
    expect(decodeGroupLedgerMetadata(metadata)).toEqual({ ok: true, value: metadata });
  });

  it("accepts null lifecycle fields and no former members", () => {
    const cleared = { ...metadata, archivedAt: null, financialHistorySharedAt: null, formerMembers: [] };
    expect(decodeGroupLedgerMetadata(cleared)).toEqual({ ok: true, value: cleared });
  });

  it("rejects a missing lifecycle key", () => {
    const withoutArchivedAt = Object.fromEntries(Object.entries(metadata).filter(([key]) => key !== "archivedAt"));
    expect(decodeGroupLedgerMetadata(withoutArchivedAt)).toEqual({
      ok: false, issue: { code: "invalid_wire", path: ["archivedAt"] },
    });
  });

  it("rejects an unknown key", () => {
    expect(decodeGroupLedgerMetadata({ ...metadata, extra: true })).toEqual({
      ok: false, issue: { code: "invalid_wire", path: ["extra"] },
    });
  });

  it("rejects a former member without a handle", () => {
    expect(decodeGroupLedgerMetadata({ ...metadata, formerMembers: [{ id: "user-9" }] })).toEqual({
      ok: false, issue: { code: "invalid_wire", path: ["formerMembers", 0, "handle"] },
    });
  });
});
