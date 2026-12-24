import { describe, it, expect } from "vitest";
import type { GroupEvent } from "@/conversations/domain/message";
import type { GroupSnapshot } from "@/groups/domain/group";
import { hasUnreadActivity, isEventUnread, newestActivityAt } from "./unread-activity";

function group(id: string, lastActivityAt: string): GroupSnapshot {
  return {
    group: {
      id,
      kind: "group",
      name: id,
      creatorId: "u1",
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    dmCounterparty: null,
    dmState: "normal",
    members: [],
    balances: [],
    guests: [],
    settlements: [],
    recentExpenses: [],
    lastEventId: 1,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt,
    expenseCount: 0,
    pairwiseEdges: [],
    archivedAt: null,
    financialHistorySharedAt: null,
    formerGuests: [],
    formerMembers: [],
  };
}

function event(id: number, createdAt: string): GroupEvent {
  return {
    id,
    groupId: "g1",
    actorId: null,
    kind: "expense_created",
    expenseId: null,
    settlementId: null,
    subjectUserId: null,
    payload: {},
    createdAt,
    actor: null,
    expenseTitle: null,
  };
}

describe("newestActivityAt", () => {
  it("is null without groups and otherwise the latest across them", () => {
    expect(newestActivityAt({}, new Set())).toBeNull();
    expect(
      newestActivityAt(
        {
          a: group("a", "2026-01-02T10:00:00.000Z"),
          b: group("b", "2026-01-05T10:00:00.000Z"),
          c: group("c", "2026-01-03T10:00:00.000Z"),
        },
        new Set(),
      ),
    ).toBe("2026-01-05T10:00:00.000Z");
  });

  it("ignores the archived groups the badge hides", () => {
    const archived = group("arch", "2026-01-09T10:00:00.000Z");
    archived.archivedAt = "2026-01-09T12:00:00.000Z";

    expect(
      newestActivityAt(
        {
          a: group("a", "2026-01-02T10:00:00.000Z"),
          arch: archived,
        },
        new Set(["arch"]),
      ),
    ).toBe("2026-01-02T10:00:00.000Z");
    expect(newestActivityAt({ arch: archived }, new Set(["arch"]))).toBeNull();
  });

  it("counts an archived group the badge does not hide", () => {
    const archived = group("arch", "2026-01-09T10:00:00.000Z");
    archived.archivedAt = "2026-01-09T12:00:00.000Z";

    expect(newestActivityAt({ arch: archived }, new Set())).toBe("2026-01-09T10:00:00.000Z");
  });
});

describe("hasUnreadActivity", () => {
  it("is false when there is no activity at all", () => {
    expect(hasUnreadActivity(null, undefined)).toBe(false);
    expect(hasUnreadActivity(null, "2026-01-01T00:00:00.000Z")).toBe(false);
  });

  it("treats an account that has never viewed activity as having unread", () => {
    expect(hasUnreadActivity("2026-01-02T10:00:00.000Z", undefined)).toBe(true);
  });

  it("compares against what this account actually saw", () => {
    expect(hasUnreadActivity("2026-01-02T10:00:00.000Z", "2026-01-02T10:00:00.000Z")).toBe(false);
    expect(hasUnreadActivity("2026-01-03T10:00:00.000Z", "2026-01-02T10:00:00.000Z")).toBe(true);
    // A view recorded later than the newest row leaves nothing unread.
    expect(hasUnreadActivity("2026-01-01T10:00:00.000Z", "2026-01-02T10:00:00.000Z")).toBe(false);
  });
});

describe("isEventUnread", () => {
  it("is unread when it is newer than the last view and absent from readIds", () => {
    expect(isEventUnread(event(9, "2026-09-19T12:00:00.000Z"), [7], "2026-09-18T00:00:00.000Z")).toBe(true);
  });

  it("is read once its id is in readIds even though it is newer than the last view", () => {
    expect(isEventUnread(event(9, "2026-09-19T12:00:00.000Z"), [9], "2026-09-18T00:00:00.000Z")).toBe(false);
  });
});
