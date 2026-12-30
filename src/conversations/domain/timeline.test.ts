import { describe, expect, it } from "vitest";
import type { GroupEvent } from "@/conversations/domain/message";
import type { ChatMessage } from "@/groups/domain/message";
import { eventRows, isFinancialEvent, onlyArrivals, timelineBlocks } from "./timeline";

process.env.TZ = "UTC";

function event(id: number, kind: GroupEvent["kind"], createdAt = "2026-03-10T12:00:00Z", actorId = "ana"): GroupEvent {
  return {
    id,
    groupId: "g1",
    actorId,
    kind,
    expenseId: null,
    settlementId: null,
    subjectUserId: actorId,
    payload: {},
    createdAt,
    actor: null,
    expenseTitle: null,
  };
}

function message(id: string, senderId: string, createdAt: string): ChatMessage {
  return { id, clientId: id, groupId: "g1", senderId, content: id, erased: false, createdAt, sender: null };
}

function shape(messages: ChatMessage[], events: GroupEvent[]) {
  return timelineBlocks(messages, events).map(({ at, startsDay, entries }) => ({
    at,
    startsDay,
    keys: entries.map((entry) => entry.key),
  }));
}

describe("eventRows", () => {
  const ids = (events: GroupEvent[]) => eventRows(events).map((row) => row.map(({ id }) => id));

  it("folds everyone who joined together, even between invitations", () => {
    expect(
      ids([
        event(1, "member_invited"),
        event(2, "member_joined"),
        event(3, "member_invited"),
        event(4, "member_joined"),
      ]),
    ).toEqual([
      [1, 3],
      [2, 4],
    ]);
  });

  it("reads someone who left and came back as back", () => {
    expect(ids([event(1, "member_joined"), event(2, "member_left"), event(3, "member_joined")])).toEqual([
      [1],
      [2],
      [3],
    ]);
  });

  it("keeps invitations by different people apart", () => {
    expect(ids([event(1, "member_invited", undefined, "ana"), event(2, "member_invited", undefined, "bia")])).toEqual([
      [1],
      [2],
    ]);
  });

  it("starts over after anything else happens", () => {
    expect(
      ids([
        event(1, "member_joined"),
        event(2, "expense_created"),
        event(3, "expense_created"),
        event(4, "member_joined"),
      ]),
    ).toEqual([[1], [2], [3], [4]]);
  });
});

describe("timelineBlocks", () => {
  it("puts what happened within five minutes under one time", () => {
    expect(
      shape(
        [message("m1", "ana", "2026-03-10T12:01:00Z"), message("m2", "ana", "2026-03-10T12:06:00Z")],
        [event(1, "expense_created", "2026-03-10T12:00:00Z"), event(2, "settlement_recorded", "2026-03-10T12:05:00Z")],
      ),
    ).toEqual([
      { at: "2026-03-10T12:00:00Z", startsDay: true, keys: ["event-1", "m1", "event-2"] },
      { at: "2026-03-10T12:06:00Z", startsDay: false, keys: ["m2"] },
    ]);
  });

  it("starts a new block at midnight and marks the day", () => {
    expect(
      shape([message("m1", "ana", "2026-03-10T23:59:00Z"), message("m2", "ana", "2026-03-11T00:01:00Z")], []),
    ).toEqual([
      { at: "2026-03-10T23:59:00Z", startsDay: true, keys: ["m1"] },
      { at: "2026-03-11T00:01:00Z", startsDay: true, keys: ["m2"] },
    ]);
  });

  it("shows a sender once per run, and again after someone else", () => {
    const [block] = timelineBlocks(
      [
        message("m1", "ana", "2026-03-10T12:00:00Z"),
        message("m2", "ana", "2026-03-10T12:01:00Z"),
        message("m3", "bia", "2026-03-10T12:02:00Z"),
        message("m4", "ana", "2026-03-10T12:03:00Z"),
      ],
      [],
    );
    expect(block.entries.map((entry) => entry.kind === "message" && entry.startsRun)).toEqual([
      true,
      false,
      true,
      true,
    ]);
  });

  it("is empty with nothing to show", () => {
    expect(timelineBlocks([], [])).toEqual([]);
  });
});

describe("isFinancialEvent", () => {
  it("covers bills, payments and rooms, and nothing about people", () => {
    const financial: GroupEvent["kind"][] = ["expense_created", "settlement_voided", "assignment_room_opened"];
    expect(financial.map((kind) => isFinancialEvent(event(1, kind)))).toEqual([true, true, true]);
    expect(isFinancialEvent(event(1, "member_joined"))).toBe(false);
  });
});

describe("onlyArrivals", () => {
  it("is true while people only came in", () => {
    expect(onlyArrivals([event(1, "member_invited"), event(2, "member_joined")])).toBe(true);
    expect(onlyArrivals([event(1, "member_joined"), event(2, "expense_created")])).toBe(false);
    expect(onlyArrivals([])).toBe(false);
  });
});
