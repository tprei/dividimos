import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { BalanceRow } from "@/ledger/domain/balances";
import type { SettlementPerson } from "@/settlements/domain/settlement-people";
import { BalanceBars } from "./balance-bars";

function person(id: string, name: string, overrides: Partial<SettlementPerson> = {}): SettlementPerson {
  return { id, name, handle: id, avatarUrl: null, isGuest: false, isPending: false, isDeparted: false, ...overrides };
}

function balance(participantId: string, netCents: number): BalanceRow {
  return { kind: "user", participantId, netCents };
}

const people = [person("ana", "Ana Lima"), person("bruno", "Bruno Dias"), person("caio", "Caio Reis")];

function sentences() {
  return within(screen.getByRole("region", { name: "Saldo de cada um" }))
    .getAllByRole("listitem")
    .map((row) => row.querySelector(".sr-only")?.textContent?.replace(/\s/g, " "));
}

describe("BalanceBars", () => {
  it("goes from who receives most to who pays most and calls the viewer você", () => {
    render(
      <BalanceBars
        balances={[balance("ana", -3000), balance("bruno", 5000), balance("caio", -2000)]}
        people={people}
        viewerId="ana"
      />,
    );

    expect(sentences()).toEqual([
      "Bruno recebe R$ 50,00",
      "Caio paga R$ 20,00",
      "Você paga R$ 30,00",
    ]);
  });

  it("leaves out whoever is settled", () => {
    render(
      <BalanceBars
        balances={[balance("ana", 0), balance("bruno", 5000), balance("caio", -5000)]}
        people={people}
        viewerId="ana"
      />,
    );

    expect(sentences()).toEqual(["Bruno recebe R$ 50,00", "Caio paga R$ 50,00"]);
  });

  it("says when a balance belongs to someone who left", () => {
    render(
      <BalanceBars
        balances={[balance("ana", 5000), balance("bruno", -5000)]}
        people={[people[0], person("bruno", "Bruno Dias", { isDeparted: true })]}
        viewerId="ana"
      />,
    );

    expect(sentences()).toEqual(["Você recebe R$ 50,00", "Bruno paga R$ 50,00, saiu do grupo"]);
  });
});
