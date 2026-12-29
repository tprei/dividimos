import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { PickTarget } from "@/rooms/domain/old-board/pick-line";
import { pickRows } from "@/rooms/domain/old-board/pick-rows";
import type { RoomView } from "@/rooms/domain/room";
import { projectRoomMoney } from "@/rooms/domain/room-preview";
import { PickList, type PickListProps } from "@/rooms/ui/old-board/pick-list";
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
const sharedPizza = [fixtureClaim("pizza", "ana", 60_000), fixtureClaim("pizza", "bia", 60_000)];

const bia: PickTarget = { kind: "person", participantId: "bia" };
const everyone: PickTarget = { kind: "everyone" };

function List({ view, target, ...props }: { view: RoomView; target?: PickTarget } & Partial<PickListProps>) {
  const people = useRoomPeople(view.room);
  const selfId = view.room.selfParticipantId;
  const chosen = target ?? { kind: "person", participantId: selfId };
  const money = projectRoomMoney(view.room);
  if (!money.ok) throw new Error("fixture does not project");
  return (
    <PickList
      rows={pickRows(view, money.value, chosen)}
      people={people}
      target={chosen}
      selfId={selfId}
      readOnly={false}
      openSplitId={null}
      splitSaved={false}
      onPick={vi.fn()}
      onPickUnit={vi.fn()}
      onStep={vi.fn()}
      onToggleSplit={vi.fn()}
      onSplit={vi.fn()}
      onLevel={vi.fn()}
      {...props}
    />
  );
}

describe("PickList", () => {
  it("names the row by what the tap does", () => {
    const view = hostRoomView(
      fixtureRoom({ participants, items: [pizza, ...cokes, beer], claims: [...sharedPizza, fixtureClaim("beer", "bia")] }),
    );
    const { rerender } = render(<List view={view} />);
    expect(screen.getByRole("button", { name: "Tirar Pizza" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Tirar Pizza" })).toHaveAccessibleDescription("De você e Bia");
    expect(screen.getByRole("button", { name: "Somar 1 Coca" })).toHaveAccessibleDescription("Sem dono");
    expect(screen.getByRole("button", { name: "Somar 1 Chope" })).toBeVisible();

    rerender(<List view={view} target={{ kind: "person", participantId: "caio" }} />);
    expect(screen.getByRole("button", { name: "Marcar Pizza para Caio" })).toHaveAttribute("aria-pressed", "false");

    rerender(<List view={view} target={bia} />);
    expect(screen.getByRole("button", { name: "Tirar 1 Chope de Bia" })).toBeVisible();

    rerender(<List view={view} target={everyone} />);
    expect(screen.getByRole("button", { name: "Marcar Pizza para todos" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Dividir Coca entre todos" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Dividir Chope entre todos" })).toBeVisible();
  });

  it("shows one face per unit and three plus when shared alike", async () => {
    const user = userEvent.setup();
    const onPickUnit = vi.fn();
    const onPick = vi.fn();
    const some = hostRoomView(
      fixtureRoom({
        participants,
        items: cokes,
        claims: [
          fixtureClaim("coke-1", "ana"),
          fixtureClaim("coke-2", "ana", 60_000),
          fixtureClaim("coke-2", "bia", 60_000),
        ],
      }),
    );
    const { rerender } = render(<List view={some} onPickUnit={onPickUnit} onPick={onPick} />);
    expect(screen.getByRole("button", { name: "Coca, 1 de 3, de você" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Coca, 2 de 3, de você e Bia" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Coca, 3 de 3, sem dono" }));
    expect(onPickUnit).toHaveBeenCalledExactlyOnceWith(cokes[2]);
    expect(onPick).not.toHaveBeenCalled();

    const alike = hostRoomView(
      fixtureRoom({
        participants,
        items: cokes,
        claims: cokes.flatMap(({ id }) => [fixtureClaim(id, "ana", 60_000), fixtureClaim(id, "bia", 60_000)]),
      }),
    );
    rerender(<List view={alike} />);
    expect(screen.getByRole("listitem")).toHaveTextContent(/3 ×ANBI$/);
    expect(screen.queryByRole("button", { name: /de 3/ })).toBeNull();
  });

  it("shows what the chosen person pays for a shared item", () => {
    const view = hostRoomView(fixtureRoom({ participants, items: [pizza], claims: sharedPizza }));
    const { rerender } = render(<List view={view} />);
    expect(screen.getByRole("listitem")).toHaveTextContent("você R$ 45,00");
    rerender(<List view={view} target={bia} />);
    expect(screen.getByRole("listitem")).toHaveTextContent("Bia R$ 45,00");
    rerender(<List view={view} target={everyone} />);
    expect(screen.getByRole("listitem")).toHaveTextContent("R$ 45,00 cada");
  });

  it("opens the sliders without marking the item", async () => {
    const user = userEvent.setup();
    const onPick = vi.fn();
    const onToggleSplit = vi.fn();
    const view = hostRoomView(fixtureRoom({ participants, items: [pizza], claims: sharedPizza }));
    render(<List view={view} onPick={onPick} onToggleSplit={onToggleSplit} />);
    await user.click(screen.getByRole("button", { name: "Dividir Pizza em partes diferentes" }));
    expect(onToggleSplit).toHaveBeenCalledExactlyOnceWith("pizza");
    expect(onPick).not.toHaveBeenCalled();
  });

  it("gives a guest no sliders", () => {
    const view = guestRoomView(fixtureRoom({ participants, items: [pizza], claims: sharedPizza }));
    render(<List view={view} />);
    expect(screen.getByRole("button", { name: "Tirar Pizza" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Dividir Pizza em partes diferentes" })).toBeNull();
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

  it("keeps focus on the row when the tapped unit folds into the shared faces", async () => {
    const user = userEvent.setup();
    const pair = (ids: string[]) => ids.map((id) => fixtureClaim(id, "ana", 60_000)).concat(
      ids.map((id) => fixtureClaim(id, "bia", 60_000)),
    );
    const units = (claims: ReturnType<typeof pair>) =>
      hostRoomView(fixtureRoom({ participants, items: cokes, claims }));
    const { rerender } = render(<List view={units(pair(["coke-1", "coke-2"]))} />);

    await user.click(screen.getByRole("button", { name: "Coca, 3 de 3, sem dono" }));
    rerender(<List view={units(pair(["coke-1", "coke-2", "coke-3"]))} />);

    expect(screen.getByRole("button", { name: "Tirar Coca" })).toHaveFocus();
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
    render(<List view={view} target={bia} />);

    expect(screen.getByRole("button", { name: "Chope: todas as unidades já têm dono" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Somar/ })).not.toBeInTheDocument();
  });
});
