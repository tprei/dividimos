import { describe, expect, it } from "vitest";
import type { GroupEvent } from "@/conversations/domain/message";
import { activityDays } from "./activity-days";

process.env.TZ = "UTC";

function event(
  id: number,
  groupId: string,
  createdAt: string,
  kind: GroupEvent["kind"] = "expense_created",
): GroupEvent {
  return {
    id,
    groupId,
    actorId: "ana",
    kind,
    expenseId: null,
    settlementId: null,
    subjectUserId: "ana",
    payload: {},
    createdAt,
    actor: null,
    expenseTitle: null,
  };
}

describe("activityDays", () => {
  it("groups each day by group, newest first, folding people who joined", () => {
    const days = activityDays(
      [
        event(6, "trip", "2026-03-10T15:00:00Z"),
        event(5, "home", "2026-03-10T14:00:00Z"),
        event(4, "trip", "2026-03-10T13:00:00Z", "member_joined"),
        event(3, "trip", "2026-03-10T12:00:00Z", "member_joined"),
        event(2, "trip", "2026-03-09T12:00:00Z"),
        event(1, "trip", "2026-02-01T12:00:00Z"),
      ],
      new Date("2026-03-10T18:00:00Z"),
    );

    expect(
      days.map(({ label, groups }) => ({
        label,
        groups: groups.map(({ groupId, rows }) => [groupId, rows.map((row) => row.map(({ id }) => id))]),
      })),
    ).toEqual([
      {
        label: "Hoje",
        groups: [
          ["trip", [[6], [4, 3]]],
          ["home", [[5]]],
        ],
      },
      { label: "Ontem", groups: [["trip", [[2]]]] },
      { label: "1 de fevereiro", groups: [["trip", [[1]]]] },
    ]);
  });

  it("is empty with no events", () => {
    expect(activityDays([], new Date("2026-03-10T18:00:00Z"))).toEqual([]);
  });
});
