import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { equalDivision, type ItemDivisionValue } from "@/expenses/domain/item-division";
import type { DraftItemSplit, DraftItem } from "@/expenses/domain/expense-draft";
import type { SplitPerson } from "@/expenses/ui/division/split-editor";
import { SplitSection, type SplitSectionProps } from "./split-section";

const YOU: SplitPerson = { id: "u1", name: "Ana Lima", label: "Você", avatarUrl: null, isGuest: false };
const BRUNO: SplitPerson = { id: "u2", name: "Bruno Reis", label: "Bruno", avatarUrl: null, isGuest: false };
const CRIS: SplitPerson = { id: "g1", name: "Cris", label: "Cris", avatarUrl: null, isGuest: true };

function item(id: string, description: string, totalPriceCents: number): DraftItem {
  return {
    id,
    expenseId: "e1",
    description,
    quantity: 1000,
    unitPriceCents: totalPriceCents,
    totalPriceCents,
    createdAt: "2026-01-01",
  };
}

function splitsFor(division: ItemDivisionValue | null, itemId: string): DraftItemSplit[] {
  if (!division) throw new Error(`equalDivision returned null for ${itemId}`);
  return division.shares.map((share, index) => ({
    id: `${itemId}-${index}`,
    itemId,
    userId: share.participantId,
    splitType: "equal" as const,
    value: 100 / division.shares.length,
    computedAmountCents: share.cents,
  }));
}

function renderSplitSection(props: Partial<SplitSectionProps> = {}) {
  const onSaveDivision = vi.fn();
  const onUnassign = vi.fn();
  render(
    <SplitSection
      items={[]}
      people={[]}
      splits={[]}
      serviceFeeCents={0}
      fixedFees={0}
      discountCents={0}
      expandedId={null}
      onToggleItem={vi.fn()}
      onSaveDivision={onSaveDivision}
      onUnassign={onUnassign}
      onAssignSelected={vi.fn()}
      onAddPerson={null}
      {...props}
    />,
  );
  return { onSaveDivision, onUnassign };
}

const splitAll = () => screen.getByRole("button", { name: "Tudo igual pra todos" });
const consumersOf = (name: string) => within(screen.getByRole("group", { name: `Quem consumiu ${name}` }));

describe("SplitSection", () => {
  it("assigns an equal split across everyone to every item in one tap, taking turns on the leftover cents", () => {
    const items = [item("a", "Pizza", 1001), item("b", "Refrigerante", 501)];
    const { onSaveDivision } = renderSplitSection({ items, people: [YOU, BRUNO] });

    fireEvent.click(splitAll());

    expect(onSaveDivision).toHaveBeenCalledTimes(2);
    expect(onSaveDivision).toHaveBeenNthCalledWith(1, "a", {
      mode: "equal",
      shares: [
        { participantId: "u1", cents: 501 },
        { participantId: "u2", cents: 500 },
      ],
    });
    expect(onSaveDivision).toHaveBeenNthCalledWith(2, "b", {
      mode: "equal",
      shares: [
        { participantId: "u1", cents: 250 },
        { participantId: "u2", cents: 251 },
      ],
    });
  });

  it("includes a person added after the first division when everything is split again", () => {
    const { onSaveDivision } = renderSplitSection({
      items: [item("a", "Pizza", 900)],
      people: [YOU, BRUNO, CRIS],
      splits: splitsFor(equalDivision(["u1", "u2"], 900), "a"),
    });

    expect(screen.queryByText("Pendente")).not.toBeInTheDocument();
    fireEvent.click(splitAll());

    expect(onSaveDivision).toHaveBeenCalledWith("a", {
      mode: "equal",
      shares: [
        { participantId: "u1", cents: 300 },
        { participantId: "u2", cents: 300 },
        { participantId: "g1", cents: 300 },
      ],
    });
  });

  it("marks an item as pending when its division names someone off the bill", () => {
    renderSplitSection({
      items: [item("a", "Pizza", 1000), item("b", "Água", 400)],
      people: [YOU, BRUNO],
      splits: [
        ...splitsFor(equalDivision(["u1", "gone"], 1000), "a"),
        ...splitsFor(equalDivision(["u1", "u2"], 400), "b"),
      ],
    });
    expect(screen.getAllByText("Pendente")).toHaveLength(1);
  });

  it("shows the discount as a subtraction, even without fees", () => {
    renderSplitSection({ items: [item("a", "Pizza", 9000)], people: [YOU, BRUNO], discountCents: 2500 });

    expect(screen.getByText("Desconto").nextElementSibling).toHaveTextContent(/^−R\$\s25,00$/);
  });

  it("disables the bulk action without people or without items", () => {
    const { rerender } = render(
      <SplitSection
        items={[item("a", "Pizza", 1000)]}
        people={[]}
        splits={[]}
        serviceFeeCents={0}
        fixedFees={0}
        discountCents={0}
        expandedId={null}
        onToggleItem={vi.fn()}
        onSaveDivision={vi.fn()}
        onUnassign={vi.fn()}
        onAssignSelected={vi.fn()}
        onAddPerson={null}
      />,
    );
    expect(splitAll()).toBeDisabled();
    rerender(
      <SplitSection
        items={[]}
        people={[YOU]}
        splits={[]}
        serviceFeeCents={0}
        fixedFees={0}
        discountCents={0}
        expandedId={null}
        onToggleItem={vi.fn()}
        onSaveDivision={vi.fn()}
        onUnassign={vi.fn()}
        onAssignSelected={vi.fn()}
        onAddPerson={null}
      />,
    );
    expect(splitAll()).toBeDisabled();
  });

  it("keeps an item split equally as people are toggled in", () => {
    const { onSaveDivision } = renderSplitSection({
      items: [item("a", "Pizza", 1000)],
      people: [YOU, BRUNO],
      splits: splitsFor(equalDivision(["u1"], 1000), "a"),
    });

    expect(consumersOf("Pizza").getByRole("button", { name: /^Você: 100%, R\$\s10,00$/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(consumersOf("Pizza").getByRole("button", { name: "Bruno" }));

    expect(onSaveDivision).toHaveBeenCalledWith("a", {
      mode: "equal",
      shares: [
        { participantId: "u1", cents: 500 },
        { participantId: "u2", cents: 500 },
      ],
    });
  });

  it("leaves an item with nobody when its last person is taken off", () => {
    const { onSaveDivision, onUnassign } = renderSplitSection({
      items: [item("a", "Pizza", 1000)],
      people: [YOU, BRUNO],
      splits: splitsFor(equalDivision(["u1"], 1000), "a"),
    });

    fireEvent.click(consumersOf("Pizza").getByRole("button", { name: /^Você:/ }));

    expect(onUnassign).toHaveBeenCalledWith("a", "u1");
    expect(onSaveDivision).not.toHaveBeenCalled();
  });

  it("names each person's share of an equal split", () => {
    renderSplitSection({
      items: [item("a", "Pizza", 1001)],
      people: [YOU, BRUNO, CRIS],
      splits: splitsFor(equalDivision(["u1", "g1"], 1001), "a"),
    });

    const consumers = consumersOf("Pizza");
    expect(consumers.getByRole("button", { name: /^Você: 50,05%, R\$\s5,01$/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(consumers.getByRole("button", { name: "Bruno" })).toHaveAttribute("aria-pressed", "false");
    expect(consumers.getByRole("button", { name: /^Cris: 49,95%, R\$\s5,00$/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("opens the editor instead of flattening a custom split when a person is tapped", () => {
    const splits: DraftItemSplit[] = [
      { id: "s1", itemId: "a", userId: "u1", splitType: "percentage", value: 60, computedAmountCents: 600 },
      { id: "s2", itemId: "a", userId: "u2", splitType: "percentage", value: 40, computedAmountCents: 400 },
    ];
    const onToggleItem = vi.fn();
    const { onSaveDivision, onUnassign } = renderSplitSection({
      items: [item("a", "Pizza", 1000)],
      people: [YOU, BRUNO, CRIS],
      splits,
      onToggleItem,
    });

    const consumers = consumersOf("Pizza");
    expect(consumers.getByRole("button", { name: /^Você: 60%, R\$\s6,00$/ })).not.toHaveAttribute("aria-pressed");
    expect(consumers.getByRole("button", { name: /^Bruno: 40%, R\$\s4,00$/ })).toBeInTheDocument();
    fireEvent.click(consumers.getByRole("button", { name: "Cris" }));

    expect(onToggleItem).toHaveBeenCalledWith("a");
    expect(onSaveDivision).not.toHaveBeenCalled();
    expect(onUnassign).not.toHaveBeenCalled();
  });

  it("gives an item to nobody again when everyone leaves it in the open editor", () => {
    const { onSaveDivision, onUnassign } = renderSplitSection({
      items: [item("a", "Pizza", 1000)],
      people: [YOU, BRUNO],
      splits: splitsFor(equalDivision(["u1"], 1000), "a"),
      expandedId: "a",
    });

    fireEvent.click(
      within(screen.getByRole("list", { name: "Quem consumiu Pizza" })).getByRole("button", { name: "Você" }),
    );

    expect(onUnassign).toHaveBeenCalledWith("a", "u1");
    expect(onSaveDivision).not.toHaveBeenCalled();
  });
});
