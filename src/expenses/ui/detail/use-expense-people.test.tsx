import { renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import type { Person } from "@/people/domain/person";
import { me, member, snapshot } from "@/test/store-fixtures";
import { useExpensePeople } from "./use-expense-people";

const tobias: Person = {
  id: "user-9", handle: "tobias", name: "Tobias Neri", avatarUrl: "https://example.com/tobias.png", isBot: false,
};

it("names someone who changed the bill, settled up and left without being in it", () => {
  const group = snapshot("g1", {
    members: [member(me.id, "accepted"), member("user-2", "accepted")],
    formerMembers: [],
    departedMembers: [tobias],
  });

  const { result } = renderHook(() => useExpensePeople({ expenseId: "e1", detail: undefined, snapshot: group }));

  expect(result.current.nameOf("user-9")).toBe("Tobias Neri");
  expect(result.current.avatarUrlOf("user-9")).toBe("https://example.com/tobias.png");
  expect(result.current.nameOf("stranger")).toBe("Alguém");
});
