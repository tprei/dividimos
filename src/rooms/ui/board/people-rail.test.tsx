import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OWN_SENTENCE } from "@/rooms/domain/board-header";
import { PeopleRail, type PeopleRailProps, type RailPerson } from "@/rooms/ui/board/people-rail";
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

function Rail(props: Partial<PeopleRailProps>) {
  const faces = useRoomPeople(room);
  return (
    <PeopleRail
      people={[ana, bia, caio]}
      faces={faces}
      target={["ana"]}
      sentence={OWN_SENTENCE}
      openGroupId={null}
      nudges={0}
      onUndo={null}
      onToggle={vi.fn()}
      onToggleEveryone={vi.fn()}
      onRemove={vi.fn()}
      whenLanded={() => Promise.resolve()}
      {...props}
    />
  );
}

describe("PeopleRail", () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => undefined);
  });

  it("lights any number of faces and tells who already finished", async () => {
    const user = userEvent.setup();
    const onToggle = vi.fn();
    render(<Rail target={["ana", "caio"]} onToggle={onToggle} />);

    expect(screen.getByRole("button", { name: "Você" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Caio" })).toHaveAttribute("aria-pressed", "true");
    const face = screen.getByRole("button", { name: "Bia" });
    expect(face).toHaveAttribute("aria-pressed", "false");
    expect(face).toHaveAccessibleDescription("Já escolheu tudo");
    await user.click(face);
    expect(onToggle).toHaveBeenCalledExactlyOnceWith("bia");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("opens the calculation from the amount without lighting the face", async () => {
    const user = userEvent.setup();
    const onToggle = vi.fn();
    render(<Rail onToggle={onToggle} />);

    await user.click(screen.getByRole("button", { name: "Bia, R$ 49,50 ver cálculo" }));
    const calculation = await screen.findByRole("dialog", { name: "Cálculo de R$ 49,50" });
    expect(within(calculation).getByText("Picanha")).toBeVisible();
    expect(within(calculation).getByText("R$ 45,00")).toBeVisible();
    expect(onToggle).not.toHaveBeenCalled();
  });

  it("asks before taking someone out", async () => {
    const user = userEvent.setup();
    const onRemove = vi.fn();
    render(<Rail onRemove={onRemove} />);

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
    render(<Rail people={[ana, { ...bia, removing: true }]} />);
    const amount = screen.getByRole("button", { name: "Bia, R$ 49,50 ver cálculo" });
    expect(within(amount).getByText("Tirando…")).toBeVisible();
    await user.click(amount);
    expect(await screen.findByRole("button", { name: "Tirando…" })).toBeDisabled();
  });

  it("lets the host take out someone who has nothing, and never the host", async () => {
    const user = userEvent.setup();
    render(<Rail />);
    await user.click(screen.getByRole("button", { name: "Caio, R$ 0,00 mais opções" }));
    expect(await screen.findByRole("button", { name: "Tirar da sala" })).toBeVisible();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Você, R$ 33,00 ver cálculo" }));
    await screen.findByRole("dialog", { name: "Cálculo de R$ 33,00" });
    expect(screen.queryByRole("button", { name: "Tirar da sala" })).not.toBeInTheDocument();
  });

  it("offers Todos from three people on, lit once everyone is", () => {
    const { rerender } = render(<Rail people={[ana, bia]} />);
    expect(screen.queryByRole("button", { name: "Todos" })).not.toBeInTheDocument();
    rerender(<Rail />);
    expect(screen.getByRole("button", { name: "Todos" })).toHaveAttribute("aria-pressed", "false");
    rerender(<Rail target={["ana", "bia", "caio"]} />);
    expect(screen.getByRole("button", { name: "Todos" })).toHaveAttribute("aria-pressed", "true");
  });

  it("takes Desfazer away with the last undo and leaves focus on the sentence", async () => {
    const user = userEvent.setup();
    const onUndo = vi.fn();
    const { rerender } = render(<Rail onUndo={onUndo} />);
    await user.click(screen.getByRole("button", { name: "Desfazer" }));
    expect(onUndo).toHaveBeenCalledOnce();

    rerender(<Rail onUndo={null} />);
    expect(screen.queryByRole("button", { name: "Desfazer" })).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveFocus();
  });
});
