import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { SplitPanelState } from "@/rooms/domain/old-board/pick-rows";
import { SplitPanel, type SplitPanelProps } from "@/rooms/ui/old-board/split-panel";
import { useRoomPeople } from "@/rooms/ui/board/use-room-people";
import { fixtureItem, fixturePerson, fixtureRoom } from "@/test/room-domain-fixtures";

const pizza = fixtureItem("pizza", 0, { description: "Pizza", unitPriceCents: 10_000, totalPriceCents: 10_000 });
const room = fixtureRoom({
  items: [pizza],
  participants: [
    fixturePerson("ana", 0, { displayName: "Ana" }),
    fixturePerson("bia", 1, { displayName: "Bia" }),
    fixturePerson("caio", 2, { displayName: "Caio" }),
  ],
});

const halves: SplitPanelState = {
  even: true,
  people: [
    { participantId: "ana", cents: 5_000, percent: 50, parts: 1 },
    { participantId: "bia", cents: 5_000, percent: 50, parts: 1 },
  ],
};
const doubleForAna: SplitPanelState = {
  even: false,
  people: [
    { participantId: "ana", cents: 5_000, percent: 50, parts: 2 },
    { participantId: "bia", cents: 2_500, percent: 25, parts: 1 },
    { participantId: "caio", cents: 2_500, percent: 25, parts: 1 },
  ],
};

function Panel(props: Partial<SplitPanelProps> & Pick<SplitPanelProps, "state">) {
  const people = useRoomPeople(room);
  return <SplitPanel item={pizza} people={people} selfId="ana" saved={false} onSplit={vi.fn()} onLevel={vi.fn()} {...props} />;
}

describe("SplitPanel", () => {
  it("moves the second person when the first one's slider moves", () => {
    const onSplit = vi.fn();
    render(<Panel state={halves} onSplit={onSplit} />);
    const slider = screen.getByRole("slider", { name: "Parte de Você em Pizza" });
    expect(slider).toHaveAttribute("aria-valuetext", "50%, R$ 50,00");
    fireEvent.change(slider, { target: { value: "70" } });
    expect(onSplit).toHaveBeenLastCalledWith([
      { participantId: "ana", ticks: 84_000 },
      { participantId: "bia", ticks: 36_000 },
    ]);
  });

  it("gives one person another part of the whole item", async () => {
    const user = userEvent.setup();
    const onSplit = vi.fn();
    render(<Panel state={doubleForAna} onSplit={onSplit} />);
    expect(screen.getByText("2 partes")).toBeVisible();
    expect(screen.getByRole("button", { name: "Menos uma parte de Bia" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Mais uma parte de Bia" }));
    expect(onSplit).toHaveBeenLastCalledWith([
      { participantId: "ana", ticks: 48_000 },
      { participantId: "bia", ticks: 48_000 },
      { participantId: "caio", ticks: 24_000 },
    ]);
  });

  it("goes back to equal parts when the last difference is taken away", async () => {
    const user = userEvent.setup();
    const onSplit = vi.fn();
    const onLevel = vi.fn();
    render(<Panel state={doubleForAna} onSplit={onSplit} onLevel={onLevel} />);
    await user.click(screen.getByRole("button", { name: "Menos uma parte de Você" }));
    expect(onLevel).toHaveBeenCalledOnce();
    expect(onSplit).not.toHaveBeenCalled();
  });

  it("offers Dividir igual only while uneven", async () => {
    const user = userEvent.setup();
    const onLevel = vi.fn();
    const { rerender } = render(<Panel state={doubleForAna} onLevel={onLevel} />);
    await user.click(screen.getByRole("button", { name: "Dividir igual" }));
    expect(onLevel).toHaveBeenCalledOnce();
    rerender(<Panel state={halves} onLevel={onLevel} saved />);
    expect(screen.queryByRole("button", { name: "Dividir igual" })).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Salvo");
  });
});
