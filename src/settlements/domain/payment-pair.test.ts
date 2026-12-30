import { describe, expect, it } from "vitest";
import type { DebtRow } from "@/groups/domain/debts";
import type { Person } from "@/people/domain/person";
import { paymentCounterpartiesOf } from "./payment-pair";

const person = (id: string): Person => ({ id, handle: id, name: id, avatarUrl: null, isBot: false });

function debt(counterpartyId: string, direction: DebtRow["direction"], amountCents: number): DebtRow {
  return {
    groupId: "g1",
    groupName: "Viagem",
    isDm: false,
    counterpartyKind: "user",
    counterpartyId,
    counterpartyName: counterpartyId,
    counterpartyHandle: counterpartyId,
    counterpartyAvatarUrl: null,
    counterpartyDeparted: false,
    amountCents,
    direction,
  };
}

describe("paymentCounterpartiesOf", () => {
  it("keeps everyone, each with what is open in either direction", () => {
    expect(
      paymentCounterpartiesOf(
        [person("bia"), person("caio"), person("duda")],
        [debt("bia", "owes", 1200), debt("caio", "owed", 3400)],
      ),
    ).toEqual([
      { ...person("bia"), owedByMeCents: 1200, owedToMeCents: 0 },
      { ...person("caio"), owedByMeCents: 0, owedToMeCents: 3400 },
      { ...person("duda"), owedByMeCents: 0, owedToMeCents: 0 },
    ]);
  });
});
