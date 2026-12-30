import { describe, expect, it } from "vitest";
import type { GroupEvent } from "@/conversations/domain/message";
import type { GroupPerson } from "@/groups/domain/event-names";
import { facesOf } from "./event-faces";

function event(overrides: Partial<GroupEvent>): GroupEvent {
  return {
    id: 1,
    groupId: "g1",
    actorId: "ana",
    kind: "expense_created",
    expenseId: null,
    settlementId: null,
    subjectUserId: null,
    payload: {},
    createdAt: "2026-03-10T12:00:00Z",
    actor: null,
    expenseTitle: null,
    ...overrides,
  };
}

const person = (id: string, isGuest = false): GroupPerson => ({ id, name: id, avatarUrl: null, isBot: false, isGuest });
const people = [person("ana"), person("bia"), person("caio"), person("beto", true)];
const personOf = (id: string) => people.find((one) => one.id === id) ?? null;

describe("facesOf", () => {
  it("shows whoever paid, not whoever recorded it", () => {
    const payload = { amountCents: 100, fromKind: "guest", fromId: "beto", toUserId: "ana" };
    expect(facesOf([event({ kind: "settlement_recorded", payload })], personOf)).toEqual([person("beto", true)]);
    expect(facesOf([event({ kind: "settlement_recorded" })], personOf)).toEqual([person("ana")]);
  });

  it("shows everyone who came in", () => {
    const joined = (subjectUserId: string) => event({ kind: "member_joined", actorId: subjectUserId, subjectUserId });
    expect(facesOf([joined("bia"), joined("caio")], personOf)).toEqual([person("bia"), person("caio")]);
  });

  it("uses the event's own profile for someone the group no longer lists", () => {
    const actor = { id: "zeca", handle: "zeca", name: "Zeca", avatarUrl: null, isBot: false };
    expect(facesOf([event({ actorId: "zeca", actor })], personOf)).toEqual([{ ...actor, isGuest: false }]);
    expect(facesOf([event({ actorId: "zeca" })], personOf)).toEqual([]);
  });
});
