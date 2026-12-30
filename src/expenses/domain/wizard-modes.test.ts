import { describe, expect, it } from "vitest";
import { parseWizardModes } from "./wizard-modes";

function params(values: Record<string, string>): { get(name: string): string | null } {
  return {
    get(name) {
      return values[name] ?? null;
    },
  };
}

describe("parseWizardModes chat actor fields", () => {
  it("keeps validated participant and payer IDs", () => {
    const result = parseWizardModes(
      params({
        groupId: "group-1",
        title: "Jantar",
        amount: "10000",
        type: "itemized",
        participantIds: "user-me,user-other",
        payerId: "user-other",
      }),
    );

    expect(result.chatDraft).toEqual({
      groupId: "group-1",
      title: "Jantar",
      amountCents: 10000,
      expenseType: "itemized",
      actors: { participantIds: ["user-me", "user-other"], payerId: "user-other" },
    });
  });

  it("keeps what each of them consumed, and rejects parts it cannot read", () => {
    const charge = {
      groupId: "group-1",
      title: "Uber",
      amount: "12193",
      participantIds: "user-me,user-other",
      payerId: "user-me",
    };
    expect(parseWizardModes(params({ ...charge, shares: "0,12193" })).chatDraft?.actors?.shareCents).toEqual([
      0, 12193,
    ]);
    for (const shares of ["", "12193", "0,121.93", "-1,12194", "0,6000,6193"]) {
      expect(parseWizardModes(params({ ...charge, shares })).chatDraft).toBeNull();
    }
  });

  it("rejects incomplete or duplicate actor query values", () => {
    expect(
      parseWizardModes(
        params({
          groupId: "group-1",
          title: "Jantar",
          amount: "10000",
          participantIds: "user-me,user-me",
          payerId: "user-me",
        }),
      ).chatDraft,
    ).toBeNull();

    expect(
      parseWizardModes(
        params({
          groupId: "group-1",
          title: "Jantar",
          amount: "10000",
          participantIds: "user-me,user-other",
        }),
      ).chatDraft,
    ).toBeNull();
  });

  it("preserves old chat draft URLs without actor fields", () => {
    expect(parseWizardModes(params({ groupId: "group-1", title: "Jantar", amount: "10000" })).chatDraft).toEqual({
      groupId: "group-1",
      title: "Jantar",
      amountCents: 10000,
      expenseType: "single_amount",
    });
  });
});
