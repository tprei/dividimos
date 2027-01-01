import { describe, expect, it } from "vitest";
import type { GroupSnapshot, GroupMember } from "@/groups/domain/group";
import { makeGroupMember } from "@/test/fixtures";
import { voicePeople } from "./voice-people";

function snapshot(groupId: string, members: GroupMember[]): GroupSnapshot {
  return {
    group: {
      id: groupId,
      kind: "group",
      name: `Group ${groupId}`,
      creatorId: "user-me",
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00Z",
    },
    dmState: "normal",
    dmCounterparty: null,
    members,
    balances: [],
    guests: [],
    settlements: [],
    recentExpenses: [],
    expenseCount: 0,
    lastEventId: 0,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: "2026-01-02T00:00:00Z",
    pairwiseEdges: [],
    archivedAt: null,
    financialHistorySharedAt: null,
    formerGuests: [],
    formerMembers: [],
  };
}

describe("voicePeople", () => {
  it("lists only the members of the selected group", () => {
    const casa = snapshot("g-casa", [
      makeGroupMember("user-ana", "Ana Souza"),
      makeGroupMember("user-berg", "Berg Lopes"),
    ]);
    const trip = snapshot("g-trip", [makeGroupMember("user-diego", "Diego Ramos")]);

    const people = voicePeople(casa, { "g-casa": casa, "g-trip": trip }, ["g-casa", "g-trip"], "user-me", []);

    expect(people.map((person) => person.name)).toEqual(["Ana Souza", "Berg Lopes"]);
  });

  it("adds the guests of the selected group, with two of the same name told apart", () => {
    const guest = (id: string, displayName: string) => ({ id, displayName, expenseId: "e1", billCount: 1 });
    const casa = {
      ...snapshot("g-casa", [makeGroupMember("user-ana", "Ana Souza")]),
      guests: [guest("guest-1", "João"), guest("guest-2", "João")],
    };

    const people = voicePeople(casa, { "g-casa": casa }, ["g-casa"], "user-me", []);

    expect(people.map(({ id, name, guestLabel }) => [id, name, guestLabel])).toEqual([
      ["user-ana", "Ana Souza", undefined],
      ["guest-1", "João", "João"],
      ["guest-2", "João", "João 2"],
    ]);
  });

  it("lists people from shared groups without you or blocked users when no group is selected", () => {
    const casa = snapshot("g-casa", [
      makeGroupMember("user-me", "Marina Neves"),
      makeGroupMember("user-berg", "Berg Lopes"),
      makeGroupMember("user-carla", "Carla Dias"),
      makeGroupMember("user-ana", "Ana Souza"),
    ]);
    const trip = snapshot("g-trip", [
      makeGroupMember("user-me", "Marina Neves"),
      makeGroupMember("user-ana", "Ana Souza"),
      makeGroupMember("user-diego", "Diego Ramos"),
    ]);
    const blocked = makeGroupMember("user-carla", "Carla Dias").user;

    const people = voicePeople(null, { "g-casa": casa, "g-trip": trip }, ["g-casa", "g-trip"], "user-me", [blocked]);

    expect(people.map((person) => person.name)).toEqual(["Ana Souza", "Berg Lopes", "Diego Ramos"]);
  });

  it("caps the list at 100 people when no group is selected", () => {
    const members = Array.from({ length: 120 }, (_, index) => makeGroupMember(`user-${index}`, `Pessoa ${index}`));
    const big = snapshot("g-big", [makeGroupMember("user-me", "Marina Neves"), ...members]);

    const people = voicePeople(null, { "g-big": big }, ["g-big"], "user-me", []);

    expect(people).toHaveLength(100);
  });
});
