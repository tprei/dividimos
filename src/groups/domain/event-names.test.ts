import { describe, expect, it } from "vitest";
import type { GroupMember, GroupSnapshot } from "@/groups/domain/group";
import type { Person } from "@/people/domain/person";
import { EMPTY_GROUP_MONEY, groupSnapshotOf } from "./group-snapshot";
import { groupSizeLabel, makeNameOf, personIn } from "./event-names";

function profile(id: string): Person {
  return { id, handle: id, name: `Nome ${id}`, avatarUrl: `https://example.com/${id}.png`, isBot: false };
}

function member(id: string, status: GroupMember["status"] = "accepted"): GroupMember {
  return { groupId: "g1", userId: id, status, invitedBy: null, acceptedAt: null, user: profile(id) };
}

const group = {
  members: [member("ana"), member("bia", "invited")],
  guests: [{ id: "guest-1", displayName: "Tio Beto", expenseId: "e1" }],
  formerMembers: [profile("caio")],
  formerGuests: [{ id: "guest-2", displayName: "Prima Lu", expenseId: "e2" }],
} as unknown as GroupSnapshot;

describe("personIn", () => {
  it("finds members, also after they left", () => {
    expect(personIn(group, "ana")).toEqual({ id: "ana", name: "Nome ana", avatarUrl: "https://example.com/ana.png", isBot: false, isGuest: false });
    expect(personIn(group, "caio")).toMatchObject({ name: "Nome caio", isGuest: false });
  });

  it("marks guests, also past ones", () => {
    expect(personIn(group, "guest-1")).toMatchObject({ name: "Tio Beto", avatarUrl: null, isGuest: true });
    expect(personIn(group, "guest-2")).toMatchObject({ name: "Prima Lu", isGuest: true });
  });

  it("returns null for someone the group never listed", () => {
    expect(personIn(group, "zeca")).toBeNull();
    expect(personIn(undefined, "ana")).toBeNull();
  });
});

describe("someone who settled up and left", () => {
  const snapshot = groupSnapshotOf({
    meta: {
      group: {
        id: "g1", kind: "group", name: "Feijoada", creatorId: "ana", dmUserA: null, dmUserB: null,
        ledgerVersion: 5, createdAt: "2026-11-02T10:00:00.000Z",
      },
      dmCounterparty: null,
      dmState: "normal",
      members: [member("ana")],
      lastEventId: 4,
      unreadCount: 0,
      lastMessage: null,
      lastActivityAt: null,
      archivedAt: null,
      financialHistorySharedAt: null,
      formerMembers: [profile("tobias")],
      overview: { avatar: { kind: "initials" } },
    },
    money: EMPTY_GROUP_MONEY,
    viewerId: "ana",
    moneyConfirmed: true,
  });

  it("keeps their name and photo on payments", () => {
    expect(personIn(snapshot, "tobias")).toEqual({
      id: "tobias", name: "Nome tobias", avatarUrl: "https://example.com/tobias.png", isBot: false, isGuest: false,
    });
  });

  it("keeps their name in the group's activity", () => {
    const nameOf = makeNameOf("g1", { g1: snapshot }, "ana");
    expect(nameOf("tobias")).toBe("Nome tobias");
    expect(nameOf("ana")).toBe("você");
    expect(nameOf("zeca")).toBe("alguém");
  });
});

describe("groupSizeLabel", () => {
  it("counts accepted members and guests, not pending invitations", () => {
    expect(groupSizeLabel(group)).toBe("2 pessoas");
    expect(groupSizeLabel({ ...group, guests: [] })).toBe("1 pessoa");
  });
});
