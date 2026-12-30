import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { PickTarget } from "@/rooms/domain/pick-line";
import { pickRows } from "@/rooms/domain/pick-rows";
import type { RoomView } from "@/rooms/domain/room";
import { projectRoomMoney } from "@/rooms/domain/room-preview";
import { PickList, type PickListProps } from "@/rooms/ui/board/pick-list";
import { useRoomPeople } from "@/rooms/ui/board/use-room-people";
import {
  fixtureClaim,
  fixtureItem,
  fixturePerson,
  fixtureRoom,
  guestRoomView,
  hostRoomView,
} from "@/test/room-domain-fixtures";

const participants = [
  fixturePerson("ana", 0, { displayName: "Ana" }),
  fixturePerson("bia", 1, { displayName: "Bia" }),
  fixturePerson("caio", 2, { displayName: "Caio" }),
];
const pizza = fixtureItem("pizza", 0, { description: "Pizza", unitPriceCents: 9_000, totalPriceCents: 9_000 });
const cokes = [1, 2, 3].map((ordinal) =>
  fixtureItem(`coke-${ordinal}`, ordinal, { description: "Coca", unitPriceCents: 600, totalPriceCents: 600 }),
);
const beer = fixtureItem("beer", 4, {
  description: "Chope",
  quantityMilliunits: 8_000,
  unitPriceCents: 1_200,
  totalPriceCents: 9_600,
  splitMode: "per_unit",
});
const olderCokes = fixtureItem("older", 0, {
  description: "Coca",
  quantityMilliunits: 3_000,
  unitPriceCents: 600,
  totalPriceCents: 1_800,
});
const sharedPizza = [fixtureClaim("pizza", "ana", 60_000), fixtureClaim("pizza", "bia", 60_000)];

interface ListProps extends Partial<PickListProps> {
  view: RoomView;
  target?: PickTarget;
  openItemId?: string | null;
}

function List({ view, target, openItemId = null, ...props }: ListProps) {
  const people = useRoomPeople(view.room);
  const selfId = view.room.selfParticipantId;
  const chosen = target ?? [selfId];
  const money = projectRoomMoney(view.room);
  if (!money.ok) throw new Error("fixture does not project");
  return (
    <PickList
      rows={pickRows(view, money.value, chosen, openItemId)}
      people={people}
      target={chosen}
      selfId={selfId}
      isHost={view.role === "host"}
      readOnly={false}
      repeatLineId={null}
      nudge={{ lineId: null, count: 0 }}
      onPick={vi.fn()}
      onPickUnit={vi.fn()}
      onTake={vi.fn()}
      onRepeat={vi.fn()}
      onToggleGroup={vi.fn()}
      onSplit={vi.fn()}
      onSplitEnd={vi.fn()}
      onLevel={vi.fn()}
      {...props}
    />
  );
}

describe("PickList", () => {
  it("names the row by what the tap does", () => {
    const view = hostRoomView(
      fixtureRoom({
        participants,
        items: [pizza, ...cokes, beer],
        claims: [...sharedPizza, fixtureClaim("beer", "bia")],
      }),
    );
    const { rerender } = render(<List view={view} />);
    expect(screen.getByRole("button", { name: "Abrir Pizza" })).toHaveAccessibleDescription("De você e Bia");
    expect(screen.getByRole("button", { name: "Somar 1 Coca" })).toHaveAccessibleDescription("Sem dono");
    expect(screen.getByRole("button", { name: "Somar 1 Chope" })).toBeVisible();

    rerender(<List view={view} target={["caio"]} />);
    expect(screen.getByRole("button", { name: "Marcar Pizza para Caio" })).toHaveAttribute("aria-pressed", "false");

    rerender(<List view={view} target={["bia"]} />);
    expect(screen.getByRole("button", { name: "Tirar 1 Chope de Bia" })).toBeVisible();

    rerender(<List view={view} target={["ana", "bia", "caio"]} />);
    expect(screen.getByRole("button", { name: "Dividir Pizza entre todos" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Dividir 1 Coca entre todos" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Dividir 1 Chope entre todos" })).toBeVisible();

    rerender(<List view={view} target={[]} />);
    expect(screen.getByRole("button", { name: "Pizza, escolha quem dividiu" })).toBeVisible();
  });

  it("opens a shared item from its row instead of taking people off, and still adds who is missing", async () => {
    const user = userEvent.setup();
    const onPick = vi.fn();
    const onToggleGroup = vi.fn();
    const view = hostRoomView(fixtureRoom({ participants, items: [pizza], claims: sharedPizza }));
    const { rerender } = render(
      <List view={view} target={["ana", "bia"]} onPick={onPick} onToggleGroup={onToggleGroup} />,
    );
    await user.click(screen.getByRole("button", { name: "Abrir Pizza" }));
    expect(onToggleGroup).toHaveBeenCalledExactlyOnceWith("pizza");
    expect(onPick).not.toHaveBeenCalled();

    rerender(<List view={view} target={["caio"]} onPick={onPick} onToggleGroup={onToggleGroup} />);
    await user.click(screen.getByRole("button", { name: "Marcar Pizza para Caio" }));
    expect(onPick).toHaveBeenCalledOnce();
    expect(onToggleGroup).toHaveBeenCalledOnce();
  });

  it("closes the open item from its row and shows what each person pays", async () => {
    const user = userEvent.setup();
    const onToggleGroup = vi.fn();
    const view = hostRoomView(fixtureRoom({ participants, items: [pizza], claims: sharedPizza }));
    render(<List view={view} openItemId="pizza" onToggleGroup={onToggleGroup} />);

    expect(screen.getByRole("button", { name: "Pizza, de você e Bia" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("group", { name: "Divisão de Pizza" })).toHaveAccessibleDescription(/^R\$\s90,00 entre 2$/);
    await user.click(screen.getByRole("button", { name: "Fechar Pizza" }));
    expect(onToggleGroup).toHaveBeenCalledExactlyOnceWith("pizza");
  });

  it("opens a line of several units saved as one shared item, from its pill and from its row", async () => {
    const user = userEvent.setup();
    const onPick = vi.fn();
    const onToggleGroup = vi.fn();
    const claims = [fixtureClaim("older", "ana", 180_000), fixtureClaim("older", "bia", 180_000)];
    const view = hostRoomView(fixtureRoom({ participants, items: [olderCokes], claims }));
    render(<List view={view} onPick={onPick} onToggleGroup={onToggleGroup} />);

    await user.click(screen.getByRole("button", { name: "Coca, de você e Bia" }));
    await user.click(screen.getByRole("button", { name: "Abrir Coca" }));

    expect(onToggleGroup.mock.calls).toEqual([["older"], ["older"]]);
    expect(onPick).not.toHaveBeenCalled();
  });

  it("keeps that line open while its uneven split is saved, and counts its units once closed", () => {
    const shared = [fixtureClaim("older", "ana", 252_000), fixtureClaim("older", "bia", 108_000)];
    const saved = { ...olderCokes, splitMode: "per_unit" as const, revision: 2 };
    const roomWith = (item: typeof olderCokes) =>
      hostRoomView(fixtureRoom({ participants, items: [item], claims: shared }));
    const { rerender } = render(<List view={roomWith(olderCokes)} openItemId="older" />);
    rerender(<List view={roomWith(saved)} openItemId="older" />);

    expect(screen.getByRole("slider", { name: "Sua parte em Coca" })).toHaveAttribute(
      "aria-valuetext",
      "70%, R$ 12,60",
    );
    expect(screen.getByRole("button", { name: "Fechar Coca" })).toBeVisible();

    rerender(<List view={roomWith(saved)} />);
    expect(screen.queryByRole("slider")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tirar 1 Coca" })).toBeVisible();
  });

  it("marks one free unit and opens a shared one", async () => {
    const user = userEvent.setup();
    const onPickUnit = vi.fn();
    const onPick = vi.fn();
    const onToggleGroup = vi.fn();
    const claims = [
      fixtureClaim("coke-1", "ana"),
      fixtureClaim("coke-2", "ana", 60_000),
      fixtureClaim("coke-2", "bia", 60_000),
    ];
    const view = hostRoomView(fixtureRoom({ participants, items: cokes, claims }));
    render(<List view={view} onPickUnit={onPickUnit} onPick={onPick} onToggleGroup={onToggleGroup} />);
    expect(screen.getByRole("button", { name: "Coca, 1 de 3, de você" })).toHaveAttribute("aria-pressed", "true");

    await user.click(screen.getByRole("button", { name: "Coca, 3 de 3, sem dono" }));
    expect(onPickUnit).toHaveBeenCalledExactlyOnceWith({ kind: "units", items: cokes }, cokes[2]);
    await user.click(screen.getByRole("button", { name: "Coca, 2 de 3, de você e Bia" }));
    expect(onToggleGroup).toHaveBeenCalledExactlyOnceWith("coke-2");
    expect(onPick).not.toHaveBeenCalled();
  });

  it("tells a guest what they pay, and lets them leave from the row", () => {
    const view = guestRoomView(fixtureRoom({ participants, items: [pizza], claims: sharedPizza }));
    render(<List view={view} />);
    expect(screen.getByRole("listitem")).toHaveTextContent("você R$ 45,00");
    expect(screen.getByRole("button", { name: "Tirar Pizza" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("button", { name: "Pizza, de Ana e você" })).not.toBeInTheDocument();
  });

  it("offers Repetir only on the row that was just marked", async () => {
    const user = userEvent.setup();
    const onRepeat = vi.fn();
    const claims = [fixtureClaim("coke-1", "ana", 60_000), fixtureClaim("coke-1", "bia", 60_000)];
    const view = hostRoomView(fixtureRoom({ participants, items: [pizza, ...cokes], claims }));
    const { rerender } = render(<List view={view} target={["ana", "bia"]} onRepeat={onRepeat} />);
    expect(screen.queryByRole("button", { name: /^Repetir/ })).not.toBeInTheDocument();

    rerender(<List view={view} target={["ana", "bia"]} onRepeat={onRepeat} repeatLineId="coke-1" />);
    await user.click(screen.getByRole("button", { name: "Repetir em todos os 3 itens" }));
    expect(onRepeat).toHaveBeenCalledExactlyOnceWith({ kind: "units", items: cokes });
  });

  it("shows rows without buttons when the room is closed for the guest", () => {
    const view = guestRoomView(
      fixtureRoom({
        participants,
        status: "closed",
        items: [pizza, ...cokes, beer],
        claims: [...sharedPizza, fixtureClaim("coke-1", "caio"), fixtureClaim("beer", "bia", 240_000)],
      }),
    );
    render(<List view={view} readOnly />);
    expect(screen.queryByRole("button")).toBeNull();
    const [pizzaRow, cokeRow, beerRow] = screen.getAllByRole("listitem");
    expect(within(pizzaRow).getByText("De Ana e você")).toBeInTheDocument();
    expect(pizzaRow).toHaveTextContent("você R$ 45,00");
    expect(within(cokeRow).getByText("De Caio, parte sem dono")).toBeInTheDocument();
    expect(within(beerRow).getByText("2 ×")).toBeVisible();
  });

  it("keeps focus on the row when the tapped minus goes away", async () => {
    const user = userEvent.setup();
    const one = hostRoomView(fixtureRoom({ participants, items: [beer], claims: [fixtureClaim("beer", "ana")] }));
    const { rerender } = render(<List view={one} />);

    await user.click(screen.getByRole("button", { name: "Tirar 1 Chope" }));
    rerender(<List view={hostRoomView(fixtureRoom({ participants, items: [beer] }))} />);

    expect(screen.getByRole("button", { name: "Somar 1 Chope" })).toHaveFocus();
  });

  const thirds = ["ana", "bia", "caio"].map((id) => fixtureClaim("pizza", id, 40_000));
  const pizzaOf = (claims: typeof thirds) => hostRoomView(fixtureRoom({ participants, items: [pizza], claims }));

  it("moves focus to the group's pill when someone else's change replaces the focused slider", () => {
    const { rerender } = render(<List view={pizzaOf(thirds)} openItemId="pizza" />);
    act(() => screen.getByRole("slider", { name: "Parte de Bia em Pizza" }).focus());

    rerender(<List view={pizzaOf(sharedPizza)} openItemId="pizza" />);

    expect(screen.getByRole("button", { name: "Pizza, de você e Bia" })).toHaveFocus();
  });

  it("leaves focus alone when the person had already left the slider", () => {
    const { rerender } = render(<List view={pizzaOf(thirds)} openItemId="pizza" />);
    const slider = screen.getByRole("slider", { name: "Parte de Bia em Pizza" });
    act(() => slider.focus());
    act(() => slider.blur());

    rerender(<List view={pizzaOf(sharedPizza)} openItemId="pizza" />);

    expect(document.body).toHaveFocus();
  });

  it("shows and speaks the part of an item nobody owns", () => {
    const view = hostRoomView(
      fixtureRoom({ participants, items: [pizza], claims: [fixtureClaim("pizza", "ana", 84_000)] }),
    );
    render(<List view={view} />);

    expect(screen.getByRole("listitem")).toHaveTextContent(/falta\sR\$\s27,00/);
    expect(screen.getByRole("button", { name: "Tirar Pizza" })).toHaveAccessibleDescription("De você, parte sem dono");
  });

  it("names a full tally by why the tap adds nothing", () => {
    const view = hostRoomView(
      fixtureRoom({ participants, items: [beer], claims: [fixtureClaim("beer", "ana", 960_000)] }),
    );
    render(<List view={view} target={["bia"]} />);

    expect(screen.getByRole("button", { name: "Chope: todas as unidades já têm dono" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Somar/ })).not.toBeInTheDocument();
  });
});
