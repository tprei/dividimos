import { expect, it } from "vitest";
import {
  EMPTY_GROUP_MONEY,
  groupSnapshotOf,
  metadataOfSnapshot,
  type OpenedGroupMetadata,
} from "@/groups/domain/group-snapshot";

it("round-trips snapshot metadata, including the avatar", () => {
  const at = "2026-11-02T10:00:00.000Z";
  const viewer = { id: "alice", handle: "alice", name: "Alice", avatarUrl: null, isBot: false };
  const former = { id: "bob", handle: "bob", name: "Bob", avatarUrl: null, isBot: false };
  const meta: OpenedGroupMetadata = {
    group: {
      id: "trip",
      name: "Viagem",
      kind: "group",
      creatorId: viewer.id,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 3,
      createdAt: at,
    },
    dmCounterparty: null,
    dmState: "normal",
    members: [
      { groupId: "trip", userId: viewer.id, status: "accepted", invitedBy: null, acceptedAt: at, user: viewer },
    ],
    lastEventId: 16,
    unreadCount: 1,
    lastMessage: { senderId: viewer.id, sender: viewer, createdAt: at, erased: false, content: "Oi" },
    lastActivityAt: at,
    archivedAt: at,
    financialHistorySharedAt: at,
    formerMembers: [former],
    overview: { avatar: { kind: "photo", photoId: "pic-1" } },
  };
  const money = {
    ...EMPTY_GROUP_MONEY,
    balances: [{ kind: "user" as const, participantId: former.id, netCents: -500 }],
    spending: { totalCents: 500, expenseCount: 1, participants: [] },
  };
  const snapshot = groupSnapshotOf({ meta, money, viewerId: viewer.id, moneyConfirmed: true });

  expect(metadataOfSnapshot(snapshot)).toEqual(meta);
  expect(metadataOfSnapshot({ ...snapshot, overview: undefined })).toEqual({
    ...meta,
    overview: { avatar: { kind: "initials" } },
  });
});

const bob = { id: "bob", handle: "bob", name: "Bob", avatarUrl: null, isBot: false };

function metaWith(formerMembers: OpenedGroupMetadata["formerMembers"]): OpenedGroupMetadata {
  const at = "2026-11-02T10:00:00.000Z";
  const viewer = { id: "alice", handle: "alice", name: "Alice", avatarUrl: null, isBot: false };
  return {
    group: {
      id: "trip",
      name: "Viagem",
      kind: "group",
      creatorId: viewer.id,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 3,
      createdAt: at,
    },
    dmCounterparty: null,
    dmState: "normal",
    members: [
      { groupId: "trip", userId: viewer.id, status: "accepted", invitedBy: null, acceptedAt: at, user: viewer },
    ],
    lastEventId: 16,
    unreadCount: 1,
    lastMessage: null,
    lastActivityAt: at,
    archivedAt: null,
    financialHistorySharedAt: null,
    formerMembers,
    overview: { avatar: { kind: "initials" } },
  };
}

it("lists every former member until a confirmed fold decides them", () => {
  const snapshot = groupSnapshotOf({
    meta: metaWith([bob]),
    money: EMPTY_GROUP_MONEY,
    viewerId: "alice",
    moneyConfirmed: false,
  });

  expect(snapshot.formerMembers).toEqual([bob]);
});

it("drops a former member with no net once a confirmed fold decides them", () => {
  const snapshot = groupSnapshotOf({
    meta: metaWith([bob]),
    money: EMPTY_GROUP_MONEY,
    viewerId: "alice",
    moneyConfirmed: true,
  });

  expect(snapshot.formerMembers).toEqual([]);
});

it("hands a former member with no net back to the next paint", () => {
  const snapshot = groupSnapshotOf({
    meta: metaWith([bob]),
    money: EMPTY_GROUP_MONEY,
    viewerId: "alice",
    moneyConfirmed: true,
  });

  expect(metadataOfSnapshot(snapshot).formerMembers).toEqual([bob]);
});

it("keeps a former member who still carries a net once the money is confirmed", () => {
  const money = {
    ...EMPTY_GROUP_MONEY,
    balances: [{ kind: "user" as const, participantId: bob.id, netCents: -500 }],
  };
  const snapshot = groupSnapshotOf({ meta: metaWith([bob]), money, viewerId: "alice", moneyConfirmed: true });

  expect(snapshot.formerMembers).toEqual([bob]);
});
