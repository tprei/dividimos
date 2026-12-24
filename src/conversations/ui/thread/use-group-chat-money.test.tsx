import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { groupSnapshotOf, metadataOfSnapshot, EMPTY_GROUP_MONEY } from "@/groups/domain/group-snapshot";
import type { Person } from "@/people/domain/person";
import { me, member, snapshot } from "@/test/store-fixtures";
import { useGroupChatMoney } from "./use-group-chat-money";

const tobias: Person = { id: "user-9", handle: "tobias", name: "Tobias Neri", avatarUrl: null, isBot: false };

describe("useGroupChatMoney", () => {
  it("names someone who settled up and left, without offering to pay them", () => {
    const group = groupSnapshotOf({
      meta: {
        ...metadataOfSnapshot(snapshot("g1", { members: [member(me.id, "accepted"), member("user-2", "accepted")] })),
        formerMembers: [tobias],
      },
      money: EMPTY_GROUP_MONEY,
      viewerId: me.id,
      moneyConfirmed: true,
    });

    const { result } = renderHook(() => useGroupChatMoney({ me, snapshot: group }));

    expect(result.current.nameOf("user-9")).toBe("Tobias Neri");
    expect(result.current.profileOf("user-9")).toEqual(tobias);
    expect(result.current.nameOf("stranger")).toBe("Alguém");
    expect(result.current.paymentCounterparties.map(({ id }) => id)).toEqual(["user-2"]);
  });
});
