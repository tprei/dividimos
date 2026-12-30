import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { SplitPanelState } from "@/rooms/domain/pick-rows";
import { SplitPanel, type SplitPanelProps } from "@/rooms/ui/board/split-panel";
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
    { participantId: "ana", cents: 5_000, ticks: 60_000 },
    { participantId: "bia", cents: 5_000, ticks: 60_000 },
  ],
};
const thirds: SplitPanelState = {
  even: true,
  people: [
    { participantId: "ana", cents: 3_334, ticks: 40_000 },
    { participantId: "bia", cents: 3_333, ticks: 40_000 },
    { participantId: "caio", cents: 3_333, ticks: 40_000 },
  ],
};
const halfForAna: SplitPanelState = {
  even: false,
  people: [
    { participantId: "ana", cents: 5_000, ticks: 60_000 },
    { participantId: "bia", cents: 2_500, ticks: 30_000 },
    { participantId: "caio", cents: 2_500, ticks: 30_000 },
  ],
};

function Panel(props: Partial<SplitPanelProps> & Pick<SplitPanelProps, "state">) {
  const people = useRoomPeople(room);
  return (
    <SplitPanel
      item={pizza}
      people={people}
      selfId="ana"
      onSplit={vi.fn()}
      onSplitEnd={vi.fn()}
      onLevel={vi.fn()}
      {...props}
    />
  );
}

describe("SplitPanel", () => {
  it("moves the second person when the first one's slider moves", () => {
    const onSplit = vi.fn();
    render(<Panel state={halves} onSplit={onSplit} />);
    const slider = screen.getByRole("slider", { name: "Sua parte em Pizza" });
    expect(slider).toHaveAttribute("aria-valuetext", "50%, R$ 50,00");
    fireEvent.change(slider, { target: { value: "70" } });
    expect(onSplit).toHaveBeenLastCalledWith([
      { participantId: "ana", ticks: 84_000 },
      { participantId: "bia", ticks: 36_000 },
    ]);
  });

  it("takes from everyone else what one of three people gains", () => {
    const onSplit = vi.fn();
    render(<Panel state={thirds} onSplit={onSplit} />);
    expect(screen.getByRole("slider", { name: "Parte de Bia em Pizza" })).toHaveAttribute(
      "aria-valuetext",
      "33%, R$ 33,33",
    );
    fireEvent.change(screen.getByRole("slider", { name: "Sua parte em Pizza" }), { target: { value: "60" } });
    expect(onSplit).toHaveBeenLastCalledWith([
      { participantId: "ana", ticks: 72_000 },
      { participantId: "bia", ticks: 24_000 },
      { participantId: "caio", ticks: 24_000 },
    ]);
  });

  it.each([
    { people: "two", state: halves, release: "pointer up", end: (slider: HTMLElement) => fireEvent.pointerUp(slider) },
    {
      people: "two",
      state: halves,
      release: "pointer cancel",
      end: (slider: HTMLElement) => fireEvent.pointerCancel(slider),
    },
    {
      people: "two",
      state: halves,
      release: "key up",
      end: (slider: HTMLElement) => fireEvent.keyUp(slider, { key: "ArrowRight" }),
    },
    { people: "two", state: halves, release: "blur", end: (slider: HTMLElement) => fireEvent.blur(slider) },
    {
      people: "three",
      state: thirds,
      release: "pointer up",
      end: (slider: HTMLElement) => fireEvent.pointerUp(slider),
    },
    {
      people: "three",
      state: thirds,
      release: "pointer cancel",
      end: (slider: HTMLElement) => fireEvent.pointerCancel(slider),
    },
    {
      people: "three",
      state: thirds,
      release: "key up",
      end: (slider: HTMLElement) => fireEvent.keyUp(slider, { key: "ArrowRight" }),
    },
    { people: "three", state: thirds, release: "blur", end: (slider: HTMLElement) => fireEvent.blur(slider) },
  ])("ends the adjustment between $people people on $release", ({ state, end }) => {
    const heard: string[] = [];
    render(<Panel state={state} onSplit={() => heard.push("split")} onSplitEnd={() => heard.push("end")} />);
    const slider = screen.getByRole("slider", { name: "Sua parte em Pizza" });

    fireEvent.change(slider, { target: { value: "70" } });
    expect(heard).toEqual(["split"]);
    end(slider);

    expect(heard).toEqual(["split", "end"]);
  });

  it("counts the snap on release as part of the same adjustment", () => {
    const heard: unknown[] = [];
    const almost: SplitPanelState = {
      even: false,
      people: [
        { participantId: "ana", cents: 7_200, ticks: 86_400 },
        { participantId: "bia", cents: 2_800, ticks: 33_600 },
      ],
    };
    render(
      <Panel state={almost} onSplit={([first]) => heard.push(first.ticks)} onSplitEnd={() => heard.push("end")} />,
    );

    fireEvent.pointerUp(screen.getByRole("slider", { name: "Sua parte em Pizza" }));

    expect(heard).toEqual([84_000, "end"]);
  });

  it("says what is being split and offers Dividir igual only while uneven", async () => {
    const user = userEvent.setup();
    const onLevel = vi.fn();
    const { rerender } = render(<Panel state={halfForAna} onLevel={onLevel} />);
    const panel = screen.getByRole("group", { name: "Divisão de Pizza" });
    expect(panel).toHaveAccessibleDescription(/^R\$\s100,00 entre 3$/);
    await user.click(screen.getByRole("button", { name: "Dividir igual" }));
    expect(onLevel).toHaveBeenCalledOnce();

    rerender(<Panel state={halves} onLevel={onLevel} />);
    expect(screen.queryByRole("button", { name: "Dividir igual" })).not.toBeInTheDocument();
    expect(panel).toHaveAccessibleDescription(/^R\$\s100,00 entre 2$/);
    expect(panel).toHaveFocus();
  });

  it("asks who shared it when nobody is left", () => {
    render(<Panel state={{ even: true, people: [] }} />);
    expect(screen.getByText("Escolha quem dividiu")).toBeVisible();
    expect(screen.queryByRole("slider")).not.toBeInTheDocument();
  });
});
