import { describe, expect, it } from "vitest";
import { decodeAllGroups } from "./all-groups-wire";

const GROUP_ID = "5f0c2a7e-3b1d-4e8a-9c6f-1a2b3c4d5e6f";
const OTHER_GROUP_ID = "9a1f0e2b-7c3d-4f5a-8b6c-2d3e4f5a6b7c";
const DIGEST = "0123456789abcdef0123456789abcdef";

function metadataFor(groupId: string) {
  const member = {
    groupId,
    userId: "user-1",
    status: "accepted",
    invitedBy: null,
    acceptedAt: "2026-09-01T12:00:00.000Z",
    user: { id: "user-1", handle: "alice", name: "Alice", avatarUrl: null, isBot: false },
  };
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
    members: [member],
    lastEventId: 42,
    unreadCount: 2,
    lastMessage: null,
    lastActivityAt: "2026-09-02T11:00:00.000Z",
    archivedAt: null,
    financialHistorySharedAt: null,
    formerMembers: [],
    profile: { epoch: 1, revision: 2, ct: "\\x0102" },
  };
}

const ledger = { facts: [], ledgerVersion: 3, hasMore: false };
const unchanged = { groupId: GROUP_ID, digest: DIGEST, currentEpoch: 1, metadata: null, ledger: null, contents: null };
const changed = { ...unchanged, metadata: metadataFor(GROUP_ID), ledger, contents: [] };
const decode = (group: Record<string, unknown>) => decodeAllGroups({ groups: [group] });

describe("decodeAllGroups", () => {
  it("decodes an unchanged entry without a payload", () => {
    expect(decode(unchanged)).toEqual({
      ok: true,
      value: { groups: [{ groupId: GROUP_ID, digest: DIGEST, currentEpoch: 1, change: null }] },
    });
  });

  it("decodes a changed entry with its metadata, ledger page and contents", () => {
    expect(decode(changed)).toEqual({
      ok: true,
      value: {
        groups: [
          {
            groupId: GROUP_ID,
            digest: DIGEST,
            currentEpoch: 1,
            change: { metadata: metadataFor(GROUP_ID), ledger, contents: [] },
          },
        ],
      },
    });
  });

  it.each([{ metadata: null }, { ledger: null }, { contents: null }, { metadata: null, ledger: null }])(
    "omits a payload that is only partly null: %j",
    (override) => {
      expect(decode({ ...changed, ...override })).toEqual({
        ok: true,
        value: { groups: [], firstIssue: { code: "invalid_wire", path: ["groups", 0, "metadata"] } },
      });
    },
  );

  it("omits metadata that belongs to another group", () => {
    expect(decode({ ...changed, metadata: metadataFor(OTHER_GROUP_ID) })).toEqual({
      ok: true,
      value: { groups: [], firstIssue: { code: "invalid_wire", path: ["groups", 0, "metadata", "group", "id"] } },
    });
  });

  it.each([DIGEST.slice(1), DIGEST.toUpperCase(), `${DIGEST}0`])("omits an entry with digest %s", (digest) => {
    expect(decode({ ...unchanged, digest })).toEqual({
      ok: true,
      value: { groups: [], firstIssue: { code: "invalid_wire", path: ["groups", 0, "digest"] } },
    });
  });

  it("omits an entry with an unknown key", () => {
    expect(decode({ ...unchanged, extra: true })).toEqual({
      ok: true,
      value: { groups: [], firstIssue: { code: "invalid_wire", path: ["groups", 0, "extra"] } },
    });
  });

  it("omits an entry with a currentEpoch below 1", () => {
    expect(decode({ ...unchanged, currentEpoch: 0 })).toEqual({
      ok: true,
      value: { groups: [], firstIssue: { code: "invalid_wire", path: ["groups", 0, "currentEpoch"] } },
    });
  });

  it.each([{ groups: {} }, { groups: [], extra: true }, {}])("rejects malformed envelopes: %j", (envelope) => {
    expect(decodeAllGroups(envelope)).toMatchObject({ ok: false, issue: { code: "invalid_wire" } });
  });
});
