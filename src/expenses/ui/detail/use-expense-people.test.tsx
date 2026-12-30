import { renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import type { Person } from "@/people/domain/person";
import { makeExpenseDetail, makeExpenseVersion } from "@/test/fixtures";
import { me, member, snapshot } from "@/test/store-fixtures";
import { useExpensePeople } from "./use-expense-people";

const tobias: Person = {
  id: "user-9",
  handle: "tobias",
  name: "Tobias Neri",
  avatarUrl: "https://example.com/tobias.png",
  isBot: false,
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

it("knows a claimed guest by the account that claimed them, in the items too", () => {
  const detail = makeExpenseDetail({
    current: {
      payload: {
        items: [],
        participants: [
          { kind: "guest", guestId: "guest-1", displayName: "Tobi" },
          { kind: "guest", guestId: "guest-2", displayName: "Lia" },
        ],
        shares: [500, 500],
        payers: [],
        itemAssignments: null,
      },
    },
    participants: [
      {
        participantIndex: 0,
        kind: "guest",
        shareCents: 500,
        paidCents: 0,
        user: tobias,
        guest: { id: "guest-1", displayName: "Tobi", claimedBy: tobias.id, claimLinkGeneration: 1 },
      },
      {
        participantIndex: 1,
        kind: "guest",
        shareCents: 500,
        paidCents: 0,
        user: null,
        guest: { id: "guest-2", displayName: "Lia", claimedBy: null, claimLinkGeneration: 0 },
      },
    ],
  });

  const { result } = renderHook(() => useExpensePeople({ expenseId: "e1", detail, snapshot: snapshot("g1") }));

  expect(result.current.participantId(0)).toBe("user-9");
  expect(result.current.participantName(0)).toBe("Tobias Neri");
  expect(result.current.participantAvatarUrl(0)).toBe("https://example.com/tobias.png");
  expect(result.current.participantIsGuest(0)).toBe(false);
  expect(result.current.participantName(1)).toBe("Lia");
  expect(result.current.participantIsGuest(1)).toBe(true);
});

it("names a guest who is no longer on the bill by the last name they had there", () => {
  const withGuests = (versionNo: number, ...names: string[]) =>
    makeExpenseVersion({
      versionNo,
      payload: {
        items: [],
        participants: names.map((displayName, index) => ({
          kind: "guest",
          guestId: `guest-${index + 1}`,
          displayName,
        })),
        shares: names.map(() => 500),
        payers: [],
        itemAssignments: null,
      },
    });
  const versions = [withGuests(3), withGuests(2, "Ruizinho"), withGuests(1, "Rui", "Lia")];
  const detail = { ...makeExpenseDetail(), current: versions[0], versions };

  const { result } = renderHook(() => useExpensePeople({ expenseId: "e1", detail, snapshot: snapshot("g1") }));

  expect(result.current.nameOf("guest-1")).toBe("Ruizinho");
  expect(result.current.nameOf("guest-2")).toBe("Lia");
});
