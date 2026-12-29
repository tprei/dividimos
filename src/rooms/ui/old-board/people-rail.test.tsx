import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PickTarget } from "@/rooms/domain/old-board/pick-line";
import { PeopleRail, type PeopleRailProps, type RailPerson } from "@/rooms/ui/old-board/people-rail";
import { useRoomPeople } from "@/rooms/ui/board/use-room-people";
import { fixtureItem, fixturePerson, fixtureRoom } from "@/test/room-domain-fixtures";

vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn() }) }));

const room = fixtureRoom({
  items: [fixtureItem("pizza", 0)],
  participants: [
    fixturePerson("ana", 0, { displayName: "Ana" }),
    fixturePerson("bia", 1, { displayName: "Bia" }),
    fixturePerson("caio", 2, { displayName: "Caio" }),
  ],
});

const ana: RailPerson = {
  id: "ana",
  label: "Você",
  cents: 3_300,
  done: false,
  explanation: { operands: [{ op: "start", label: "Pizza por 2", cents: 3_300 }], resultCents: 3_300 },
  removable: false,
  removing: false,
};
const bia: RailPerson = {
  id: "bia",
  label: "Bia",
  cents: 4_950,
  done: true,
  explanation: {
    operands: [
      { op: "start", label: "Picanha", cents: 4_500 },
      { op: "add", label: "Taxa de serviço (10%)", cents: 450 },
    ],
    resultCents: 4_950,
  },
  removable: true,
  removing: false,
};
const caio: RailPerson = {
  id: "caio",
  label: "Caio",
  cents: 0,
  done: false,
  explanation: { operands: [], resultCents: 0 },
  removable: true,
  removing: false,
};

function Rail({ initialTarget = { kind: "person", participantId: "ana" }, onTarget, ...props }: Partial<PeopleRailProps> & {
  initialTarget?: PickTarget;
}) {
  const faces = useRoomPeople(room);
  const [target, setTarget] = useState(initialTarget);
  return (
    <PeopleRail
      people={[ana, bia, caio]}
      faces={faces}
      target={target}
      showEveryone
      onTarget={(next) => {
        setTarget(next);
        onTarget?.(next);
      }}
      onRemove={vi.fn()}
      {...props}
    />
  );
}

describe("PeopleRail", () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => undefined);
  });

  it("opens the calculation on the second tap of the same face", async () => {
    const user = userEvent.setup();
    const onTarget = vi.fn();
    render(<Rail onTarget={onTarget} />);

    await user.click(screen.getByRole("button", { name: "Marcar para Bia" }));
    expect(onTarget).toHaveBeenCalledExactlyOnceWith({ kind: "person", participantId: "bia" });
    expect(screen.queryByRole("dialog")).toBeNull();

    const chosen = screen.getByRole("button", { name: "Bia, R$ 49,50 ver cálculo" });
    expect(chosen).toHaveAttribute("aria-pressed", "true");
    expect(chosen).toHaveAccessibleDescription("Já escolheu tudo");
    await user.click(chosen);
    const calculation = await screen.findByRole("dialog", { name: "Cálculo de R$ 49,50" });
    expect(within(calculation).getByText("Picanha")).toBeVisible();
    expect(within(calculation).getByText("R$ 45,00")).toBeVisible();
    expect(onTarget).toHaveBeenCalledOnce();
  });

  it("asks before taking someone out", async () => {
    const user = userEvent.setup();
    const onRemove = vi.fn();
    render(<Rail initialTarget={{ kind: "person", participantId: "bia" }} onRemove={onRemove} />);

    await user.click(screen.getByRole("button", { name: "Bia, R$ 49,50 ver cálculo" }));
    await user.click(await screen.findByRole("button", { name: "Tirar da sala" }));
    const question = await screen.findByRole("alertdialog", { name: "Tirar Bia da sala?" });
    expect(question).toHaveAccessibleDescription("O que essa pessoa marcou fica sem dono.");
    expect(onRemove).not.toHaveBeenCalled();
    await user.click(within(question).getByRole("button", { name: "Tirar" }));
    await vi.waitFor(() => expect(onRemove).toHaveBeenCalledExactlyOnceWith("bia"));
  });

  it("shows Tirando… until the person is gone", async () => {
    const user = userEvent.setup();
    render(
      <Rail people={[ana, { ...bia, removing: true }]} initialTarget={{ kind: "person", participantId: "bia" }} />,
    );
    const face = screen.getByRole("button", { name: "Bia, R$ 49,50 ver cálculo" });
    expect(within(face).getByText("Tirando…")).toBeVisible();
    await user.click(face);
    expect(await screen.findByRole("button", { name: "Tirando…" })).toBeDisabled();
  });

  it("lets the host take out someone who has nothing, and never the host", async () => {
    const user = userEvent.setup();
    render(<Rail initialTarget={{ kind: "person", participantId: "caio" }} />);
    await user.click(screen.getByRole("button", { name: "Caio, R$ 0,00 mais opções" }));
    expect(await screen.findByRole("button", { name: "Tirar da sala" })).toBeVisible();
    await user.keyboard("{Escape}");
    await user.click(await screen.findByRole("button", { name: "Marcar para você" }));
    await user.click(screen.getByRole("button", { name: "Você, R$ 33,00 ver cálculo" }));
    await screen.findByRole("dialog", { name: "Cálculo de R$ 33,00" });
    expect(screen.queryByRole("button", { name: "Tirar da sala" })).toBeNull();
  });

  it("hides Todos while the host is alone", () => {
    const { rerender } = render(<Rail people={[ana]} showEveryone={false} />);
    expect(screen.queryByRole("button", { name: "Marcar para todos" })).toBeNull();
    rerender(<Rail showEveryone />);
    expect(screen.getByRole("button", { name: "Marcar para todos" })).toHaveAttribute("aria-pressed", "false");
  });
});
