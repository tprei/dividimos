import { expect, it } from "vitest";
import type { GroupLedgerMetadata } from "@/types/ledger";
import { EMPTY_GROUP_MONEY, groupSnapshotOf, metadataOfSnapshot } from "./app-store-merge";

it("round-trips snapshot metadata, including the avatar", () => {
  const at = "2026-11-02T10:00:00.000Z";
  const viewer = { id: "alice", handle: "alice", name: "Alice", avatarUrl: null, isBot: false };
  const former = { id: "bob", handle: "bob", name: "Bob", avatarUrl: null, isBot: false };
  const meta: GroupLedgerMetadata = {
    group: { id: "trip", name: "Viagem", kind: "group", creatorId: viewer.id, dmUserA: null, dmUserB: null, ledgerVersion: 3, createdAt: at },
    dmCounterparty: null,
    dmState: "normal",
    members: [{ groupId: "trip", userId: viewer.id, status: "accepted", invitedBy: null, acceptedAt: at, user: viewer }],
    lastEventId: 16,
    unreadCount: 1,
    lastMessage: { senderId: viewer.id, sender: viewer, createdAt: at, erased: false, content: "Oi" },
    lastActivityAt: at,
    archivedAt: at,
    financialHistorySharedAt: at,
    formerMembers: [former],
    avatar: { kind: "photo", photoId: "pic-1" },
  };
  const money = {
    ...EMPTY_GROUP_MONEY,
    balances: [{ kind: "user" as const, participantId: former.id, netCents: -500 }],
    spending: { totalCents: 500, participants: [] },
  };
  const snapshot = groupSnapshotOf({ meta, money, viewerId: viewer.id });

  expect(metadataOfSnapshot(snapshot)).toEqual(meta);
  expect(metadataOfSnapshot({ ...snapshot, overview: undefined })).toEqual({ ...meta, avatar: { kind: "initials" } });
});