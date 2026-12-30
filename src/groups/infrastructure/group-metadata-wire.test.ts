import { describe, expect, it } from "vitest";
import type { WireGroupSnapshot } from "@/groups/domain/group";
import type { Me } from "@/people/domain/person";
import {
  decodeSealedGroupLedgerMetadata,
  decodeSealedLedgerBootstrap,
  type SealedGroupLedgerMetadata,
} from "./group-metadata-wire";

const me: Me = {
  id: "user-1",
  handle: "alice",
  name: "Alice",
  avatarUrl: null,
  isBot: false,
  email: "alice@example.com",
  onboarded: true,
  notificationPreferences: { expenses: true },
};

function wireSnapshot(groupId: string): WireGroupSnapshot {
  return {
    group: {
      id: groupId,
      kind: "group",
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
    formerGuests: [],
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

describe("decodeSealedLedgerBootstrap", () => {
  const { group, dmCounterparty, dmState, members, lastEventId, unreadCount, lastMessage, lastActivityAt } =
    wireSnapshot("group-1");
  const metadata = {
    group,
    dmCounterparty,
    dmState,
    members,
    lastEventId,
    unreadCount,
    lastMessage,
    lastActivityAt,
    archivedAt: null,
    financialHistorySharedAt: null,
    formerMembers: [],
    profile: { epoch: 1, revision: 2, ct: "\\x0102" },
  };
  const decode = (overrides: Record<string, unknown>) =>
    decodeSealedLedgerBootstrap({
      me,
      groups: [{ ...metadata, ...overrides }],
      serverTime: "2026-09-05T00:00:00.000Z",
    });

  it("decodes membership metadata exactly", () => {
    expect(decode({})).toEqual({
      ok: true,
      value: { me, groups: [metadata], serverTime: "2026-09-05T00:00:00.000Z" },
    });
  });

  it("carries the lifecycle fields through the bootstrap", () => {
    const lifecycle = {
      archivedAt: "2026-09-10T08:00:00.000Z",
      financialHistorySharedAt: "2026-09-09T08:00:00.000Z",
      formerMembers: [{ id: "user-9", handle: "jennie", name: "Jennie", avatarUrl: null, isBot: false }],
    };
    expect(decode(lifecycle)).toEqual({
      ok: true,
      value: { me, groups: [{ ...metadata, ...lifecycle }], serverTime: "2026-09-05T00:00:00.000Z" },
    });
  });

  it("rejects a group entry that misses the lifecycle keys", () => {
    const entry = Object.fromEntries(Object.entries(metadata).filter(([key]) => key !== "formerMembers"));
    expect(decodeSealedLedgerBootstrap({ me, groups: [entry], serverTime: "2026-09-05T00:00:00.000Z" })).toEqual({
      ok: false,
      issue: { code: "invalid_wire", path: ["groups", 0, "formerMembers"] },
    });
  });

  it.each([
    [{ balances: [] }, ["groups", 0, "balances"]],
    [{ dmCounterparty: members[0].user }, ["groups", 0, "dmCounterparty"]],
    [{ dmState: "closed" }, ["groups", 0, "dmState"]],
    [{ unreadCount: -1 }, ["groups", 0, "unreadCount"]],
    [{ profile: { epoch: 0, revision: 2, ct: "\\x0102" } }, ["groups", 0, "profile", "epoch"]],
  ])("rejects %j", (overrides, path) => {
    expect(decode(overrides)).toEqual({ ok: false, issue: { code: "invalid_wire", path } });
  });
});

describe("decodeSealedGroupLedgerMetadata lifecycle fields", () => {
  const { group, dmCounterparty, dmState, members, lastEventId, unreadCount, lastMessage, lastActivityAt } =
    wireSnapshot("group-1");
  const metadata = {
    group,
    dmCounterparty,
    dmState,
    members,
    lastEventId,
    unreadCount,
    lastMessage,
    lastActivityAt,
    archivedAt: "2026-09-10T08:00:00.000Z",
    financialHistorySharedAt: "2026-09-09T08:00:00.000Z",
    formerMembers: [{ id: "user-9", handle: "jennie", name: "Jennie", avatarUrl: null, isBot: false }],
    profile: { epoch: 1, revision: 2, ct: "\\x0102" },
  };

  it("decodes archivedAt, financialHistorySharedAt and former members", () => {
    expect(decodeSealedGroupLedgerMetadata(metadata)).toEqual({ ok: true, value: metadata });
  });

  it("accepts null lifecycle fields and no former members", () => {
    const cleared = { ...metadata, archivedAt: null, financialHistorySharedAt: null, formerMembers: [] };
    expect(decodeSealedGroupLedgerMetadata(cleared)).toEqual({ ok: true, value: cleared });
  });

  it("rejects a missing lifecycle key", () => {
    const withoutArchivedAt = Object.fromEntries(Object.entries(metadata).filter(([key]) => key !== "archivedAt"));
    expect(decodeSealedGroupLedgerMetadata(withoutArchivedAt)).toEqual({
      ok: false,
      issue: { code: "invalid_wire", path: ["archivedAt"] },
    });
  });

  it("rejects an unknown key", () => {
    expect(decodeSealedGroupLedgerMetadata({ ...metadata, extra: true })).toEqual({
      ok: false,
      issue: { code: "invalid_wire", path: ["extra"] },
    });
  });

  it("rejects a former member without a handle", () => {
    expect(decodeSealedGroupLedgerMetadata({ ...metadata, formerMembers: [{ id: "user-9" }] })).toEqual({
      ok: false,
      issue: { code: "invalid_wire", path: ["formerMembers", 0, "handle"] },
    });
  });
});

describe("sealed group overview", () => {
  const groupId = "00000000-0000-4000-8000-000000000001";
  const invitedGroupId = "00000000-0000-4000-8000-000000000002";
  const viewer = { ...me, id: "00000000-0000-4000-8000-000000000003" };
  const sender = {
    id: "00000000-0000-4000-8000-000000000004",
    handle: "bob",
    name: "Bob",
    avatarUrl: null,
    isBot: false,
  };
  const { group, members } = wireSnapshot(groupId);
  const lastMessage = {
    id: "00000000-0000-4000-8000-000000000005",
    clientId: "00000000-0000-4000-8000-000000000006",
    groupId,
    senderId: sender.id,
    createdAt: "2026-09-02T11:00:00.123456Z",
    sender,
    erased: false,
    epoch: 2,
    senderGeneration: 1,
    ct: `\\x${"ab".repeat(64)}`,
    commitment: `\\x${"ab".repeat(32)}`,
    signature: `\\x${"ab".repeat(64)}`,
  } satisfies NonNullable<SealedGroupLedgerMetadata["lastMessage"]>;
  const accepted: SealedGroupLedgerMetadata = {
    group: { ...group, creatorId: viewer.id },
    dmCounterparty: null,
    dmState: "normal",
    members: [
      { ...members[0], userId: viewer.id, user: { ...members[0].user, id: viewer.id } },
      { ...members[0], userId: sender.id, user: sender, invitedBy: viewer.id },
    ],
    lastEventId: 42,
    unreadCount: 2,
    lastMessage,
    lastActivityAt: lastMessage.createdAt,
    archivedAt: null,
    financialHistorySharedAt: group.createdAt,
    formerMembers: [],
    profile: { epoch: 1, revision: 2, ct: "\\x0102" },
  };
  const invited: SealedGroupLedgerMetadata = {
    ...accepted,
    group: { ...accepted.group, id: invitedGroupId, creatorId: sender.id, ledgerVersion: 0 },
    members: [
      { ...accepted.members[1], groupId: invitedGroupId, invitedBy: null },
      { ...accepted.members[0], groupId: invitedGroupId, invitedBy: sender.id, acceptedAt: null, status: "invited" },
    ],
    lastEventId: 0,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: null,
    financialHistorySharedAt: null,
  };
  const serverTime = "2026-09-05T00:00:00.000Z";

  it("keeps accepted and invited metadata in the sealed bootstrap", () => {
    const bootstrap = { me: viewer, groups: [accepted, invited], serverTime };
    expect(decodeSealedGroupLedgerMetadata(accepted)).toEqual({ ok: true, value: accepted });
    expect(decodeSealedLedgerBootstrap(bootstrap)).toEqual({ ok: true, value: bootstrap });
  });

  it("keeps a declined DM, its moderated tombstone, and its structural unread count", () => {
    const dmGroupId = "00000000-0000-4000-8000-000000000007";
    const dm: SealedGroupLedgerMetadata = {
      ...accepted,
      group: { ...accepted.group, id: dmGroupId, kind: "dm", dmUserA: viewer.id, dmUserB: sender.id },
      members: accepted.members.map((member) => ({ ...member, groupId: dmGroupId })),
      dmCounterparty: sender,
      dmState: "declined",
      profile: null,
      lastMessage: {
        ...lastMessage,
        groupId: dmGroupId,
        sender: null,
        erased: true,
        epoch: null,
        senderGeneration: null,
        ct: null,
        commitment: null,
        signature: null,
      },
    };
    expect(decodeSealedGroupLedgerMetadata(dm)).toEqual({ ok: true, value: dm });
    expect(decodeSealedGroupLedgerMetadata({ ...dm, lastMessage: { ...dm.lastMessage, ct: lastMessage.ct } })).toEqual({
      ok: false,
      issue: { code: "invalid_wire", path: ["lastMessage", "ct"] },
    });
  });

  it.each([
    { override: { lastMessage: { ...lastMessage, groupId: invitedGroupId } }, field: ["lastMessage", "groupId"] },
    { override: { lastMessage: { ...lastMessage, content: "Oi" } }, field: ["lastMessage", "content"] },
    { override: { unreadCount: Number.MAX_SAFE_INTEGER + 1 }, field: ["unreadCount"] },
  ])("rejects malformed sealed metadata at $field", ({ override, field }) => {
    expect(decodeSealedGroupLedgerMetadata({ ...accepted, ...override }, ["metadata"])).toEqual({
      ok: false,
      issue: { code: "invalid_wire", path: ["metadata", ...field] },
    });
  });

  it.each([
    { field: "lastEventId", value: -1 },
    { field: "lastEventId", value: 1.5 },
    { field: "lastEventId", value: Number.MAX_SAFE_INTEGER + 1 },
    { field: "lastEventId", value: "42" },
    { field: "unreadCount", value: -1 },
    { field: "unreadCount", value: 1.5 },
  ])("rejects $field $value", ({ field, value }) => {
    expect(decodeSealedGroupLedgerMetadata({ ...accepted, [field]: value }, ["metadata"])).toEqual({
      ok: false,
      issue: { code: "invalid_wire", path: ["metadata", field] },
    });
  });

  it.each([
    { field: "archivedAt", value: 5 },
    { field: "financialHistorySharedAt", value: {} },
    { field: "lastActivityAt", value: true },
  ])("rejects a non-string $field", ({ field, value }) => {
    expect(decodeSealedGroupLedgerMetadata({ ...accepted, [field]: value }, ["metadata"])).toEqual({
      ok: false,
      issue: { code: "invalid_wire", path: ["metadata", field] },
    });
  });

  it("rejects a counterparty on a group that is not a DM", () => {
    expect(decodeSealedGroupLedgerMetadata({ ...accepted, dmCounterparty: sender }, ["metadata"])).toEqual({
      ok: false,
      issue: { code: "invalid_wire", path: ["metadata", "dmCounterparty"] },
    });
  });

  it("accepts a DM without a counterparty", () => {
    const dmGroupId = "00000000-0000-4000-8000-000000000008";
    const dmWithoutCounterparty: SealedGroupLedgerMetadata = {
      ...accepted,
      group: { ...accepted.group, id: dmGroupId, kind: "dm", dmUserA: viewer.id, dmUserB: sender.id },
      members: accepted.members.map((member) => ({ ...member, groupId: dmGroupId })),
      dmCounterparty: null,
      dmState: "normal",
      lastMessage: null,
      lastActivityAt: null,
    };
    expect(decodeSealedGroupLedgerMetadata(dmWithoutCounterparty)).toEqual({ ok: true, value: dmWithoutCounterparty });
  });

  it.each([{ entry: null }, { entry: [] }])("rejects a metadata entry $entry", ({ entry }) => {
    expect(decodeSealedGroupLedgerMetadata(entry, ["metadata"])).toEqual({
      ok: false,
      issue: { code: "invalid_wire", path: ["metadata"] },
    });
  });

  it.each([
    { bootstrap: { me: viewer, groups: [accepted] }, path: ["bootstrap", "serverTime"] },
    { bootstrap: { me: viewer, groups: [accepted], serverTime, extra: true }, path: ["bootstrap", "extra"] },
    { bootstrap: { me: viewer, groups: [accepted], serverTime: 5 }, path: ["bootstrap", "serverTime"] },
    { bootstrap: { me: viewer, groups: [null], serverTime }, path: ["bootstrap", "groups", 0] },
    { bootstrap: { me: viewer, groups: {}, serverTime }, path: ["bootstrap", "groups"] },
  ])("rejects a bootstrap at $path", ({ bootstrap, path }) => {
    expect(decodeSealedLedgerBootstrap(bootstrap, ["bootstrap"])).toEqual({
      ok: false,
      issue: { code: "invalid_wire", path },
    });
  });

  it("does not switch row codecs based on the returned shape", () => {
    const plain = { senderId: sender.id, createdAt: lastMessage.createdAt, content: "Oi" };
    const bootstrap = { me: viewer, groups: [invited, { ...accepted, lastMessage: plain }], serverTime };
    expect(decodeSealedLedgerBootstrap(bootstrap, ["bootstrap"])).toEqual({
      ok: false,
      issue: { code: "invalid_wire", path: ["bootstrap", "groups", 1, "lastMessage", "id"] },
    });
  });
});
