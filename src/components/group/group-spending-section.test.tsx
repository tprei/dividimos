import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GroupSpendingSection } from "./group-spending-section";

const spending = {
  totalCents: 12000,
  expenseCount: 2,
  participants: [
    {
      kind: "user" as const,
      participantId: "alice",
      user: { id: "alice", handle: "@alice", name: "Alice", avatarUrl: null, isBot: false },
      shareCents: 4000,
      paidCents: 12000,
    },
    {
      kind: "guest" as const,
      participantId: "guest-1",
      displayName: "Tio Beto",
      shareCents: 8000,
      paidCents: 0,
    },
  ],
};

describe("GroupSpendingSection", () => {
  it("does not turn an unavailable overview into a zero total", () => {
    render(<GroupSpendingSection spending={undefined} meId="alice" />);

    expect(screen.getByTestId("group-spending-loading")).toHaveTextContent("Carregando");
    expect(screen.queryByText("R$ 0,00")).not.toBeInTheDocument();
  });

  it("hides restricted spending while keeping a successful zero visible", () => {
    const { rerender } = render(<GroupSpendingSection spending={null} meId="alice" />);
    expect(screen.queryByTestId("group-spending")).not.toBeInTheDocument();

    rerender(<GroupSpendingSection spending={{ totalCents: 0, expenseCount: 0, participants: [] }} meId="alice" />);
    expect(screen.getByTestId("group-spending")).toBeInTheDocument();
    expect(screen.getAllByText("R$ 0,00")).toHaveLength(2);
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
  });

  it("shows the total, the viewer's part and who paid, biggest first", () => {
    render(<GroupSpendingSection spending={spending} meId="alice" />);

    const region = screen.getByRole("region", { name: "Gastos do grupo" });
    expect(region).toHaveTextContent(/O grupo gastou\s*R\$\s120,00\s*em 2 contas/);
    expect(region).toHaveTextContent(/Sua parte\s*R\$\s40,00/);
    const [first, second] = screen.getAllByTestId(/group-spending-row-/);
    expect(first).toHaveTextContent(/Você.*120,00/);
    expect(second).toHaveTextContent(/Tio \(convidado\).*0,00/);
  });

  it("switches to what each person spent", async () => {
    render(<GroupSpendingSection spending={spending} meId="alice" />);

    await userEvent.click(screen.getByRole("radio", { name: "Quem gastou" }));

    const [first, second] = screen.getAllByTestId(/group-spending-row-/);
    expect(first).toHaveTextContent(/Tio \(convidado\).*80,00/);
    expect(second).toHaveTextContent(/Você.*40,00/);
  });
});
