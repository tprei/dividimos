import { beforeEach, describe, expect, it } from "vitest";
import type { GroupEvent } from "@/conversations/domain/message";
import { me, member, readyReads, snapshot } from "@/test/store-fixtures";
import { useAppStore } from "../../store/app-store";
import { selectVisibleActivityEvents } from "@/shell/application/activity-rows";

beforeEach(() => {
  useAppStore.getState().reset();
});

describe("selectVisibleActivityEvents", () => {
  function event(id: number, groupId: string): GroupEvent {
    return {
      id,
      groupId,
      actorId: null,
      kind: "expense_created",
      expenseId: null,
      settlementId: null,
      subjectUserId: null,
      payload: {},
      createdAt: "2026-01-02T00:00:00Z",
      actor: null,
      expenseTitle: null,
    };
  }

  it("drops events whose group is archived and keeps the rest in order", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1"),
        g2: snapshot("g2", {
          members: [member(me.id, "accepted")],
          archivedAt: "2026-01-03T00:00:00Z",
        }),
      },
      ledgerRead: readyReads("g2"),
      activity: {
        items: [event(1, "g2"), event(2, "g1"), event(3, "g2"), event(4, "g1")],
        oldestId: 1,
        complete: true,
        read: { status: "ready" },
        readIds: [],
        dismissedIds: [],
      },
    });

    expect(selectVisibleActivityEvents(useAppStore.getState()).map((e) => e.id)).toEqual([2, 4]);
  });

  it("shows events of an archived group again while its money is loading", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1"),
        g2: snapshot("g2", {
          members: [member(me.id, "accepted")],
          archivedAt: "2026-01-03T00:00:00Z",
        }),
      },
      ledgerRead: readyReads("g2"),
      activity: {
        items: [event(1, "g2"), event(2, "g1")],
        oldestId: 1,
        complete: true,
        read: { status: "ready" },
        readIds: [],
        dismissedIds: [],
      },
    });
    expect(selectVisibleActivityEvents(useAppStore.getState()).map((e) => e.id)).toEqual([2]);

    useAppStore.setState({ ledgerRead: {} });
    expect(selectVisibleActivityEvents(useAppStore.getState()).map((e) => e.id)).toEqual([1, 2]);
  });

  it("keeps events for groups missing from the store", () => {
    useAppStore.setState({
      me,
      groups: {},
      activity: {
        items: [event(9, "unknown")],
        oldestId: 9,
        complete: true,
        read: { status: "ready" },
        readIds: [],
        dismissedIds: [],
      },
    });

    expect(selectVisibleActivityEvents(useAppStore.getState()).map((e) => e.id)).toEqual([9]);
  });

  it("keeps the array while activity items and groups are unchanged", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1") },
      activity: {
        items: [event(1, "g1")],
        oldestId: 1,
        complete: true,
        read: { status: "ready" },
        readIds: [],
        dismissedIds: [],
      },
    });
    const before = selectVisibleActivityEvents(useAppStore.getState());

    useAppStore.setState({ activityViewedAt: { [me.id]: "2026-02-01T00:00:00Z" } });

    expect(selectVisibleActivityEvents(useAppStore.getState())).toBe(before);
  });

  it("keeps the array when an unrelated group refresh replaces the groups record", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1"),
        g2: snapshot("g2", {
          members: [member(me.id, "accepted")],
          archivedAt: "2026-01-03T00:00:00Z",
        }),
      },
      ledgerRead: readyReads("g2"),
      activity: {
        items: [event(1, "g2"), event(2, "g1")],
        oldestId: 1,
        complete: true,
        read: { status: "ready" },
        readIds: [],
        dismissedIds: [],
      },
    });
    const before = selectVisibleActivityEvents(useAppStore.getState());

    useAppStore.setState({
      groups: {
        g1: snapshot("g1", { unreadCount: 3 }),
        g2: snapshot("g2", {
          members: [member(me.id, "accepted")],
          archivedAt: "2026-01-03T00:00:00Z",
        }),
      },
    });

    expect(selectVisibleActivityEvents(useAppStore.getState())).toBe(before);

    useAppStore.setState({
      groups: {
        g1: snapshot("g1", { unreadCount: 3 }),
        g2: snapshot("g2"),
      },
    });

    expect(selectVisibleActivityEvents(useAppStore.getState()).map((e) => e.id)).toEqual([1, 2]);
  });
});
