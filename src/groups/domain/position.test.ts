import { describe, expect, it } from "vitest";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { Person } from "@/people/domain/person";
import { groupNetCents } from "./position";

const me: Person = { id: "user-1", handle: "alice", name: "Alice", avatarUrl: null, isBot: false };
const bob: Person = { id: "user-2", handle: "bob", name: "Bob", avatarUrl: null, isBot: false };

function member(user: Person, status: "accepted" | "invited") {
  return { groupId: "g1", userId: user.id, status, invitedBy: null, acceptedAt: null, user };
}

function snapshot(overrides: Partial<GroupSnapshot> = {}): GroupSnapshot {
  return {
    group: {
      id: "g1",
      kind: "group",
      name: "Viagem",
      creatorId: me.id,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00Z",
    },
    dmCounterparty: null,
    dmState: "normal",
    members: [member(me, "accepted"), member(bob, "accepted")],
    balances: [],
    guests: [],
    settlements: [],
    recentExpenses: [],
    expenseCount: 0,
    lastEventId: 0,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: null,
    pairwiseEdges: [],
    archivedAt: null,
    financialHistorySharedAt: null,
    formerGuests: [],
    formerMembers: [],
    ...overrides,
  };
}

describe("groupNetCents", () => {
  it("returns my own user balance and 0 without one", () => {
    expect(
      groupNetCents(snapshot({ balances: [{ kind: "user", participantId: me.id, netCents: -4143 }] }), me.id),
    ).toBe(-4143);
    expect(
      groupNetCents(snapshot({ balances: [{ kind: "guest", participantId: "guest-1", netCents: 900 }] }), me.id),
    ).toBe(0);
    expect(groupNetCents(snapshot({ balances: [] }), me.id)).toBe(0);
  });
});
