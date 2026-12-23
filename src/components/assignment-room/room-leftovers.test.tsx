import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { AssignmentRoomClaim, AssignmentRoomSnapshot } from "@/types/assignment-room";
import { RoomLeftovers } from "./room-leftovers";

vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn() }) }));

const UNIT = 120_000;

function room(claims: AssignmentRoomClaim[]): AssignmentRoomSnapshot {
  return {
    id: "00000000-0000-4000-8000-000000000002",
    revision: 9,
    status: "open",
    title: "Boteco da Vila",
    occurredOn: "2026-12-20",
    serviceFeeBasisPoints: 0,
    fixedFeeCents: 0,
    totalCents: 9_000,
    selfParticipantId: "host",
    items: [
      { id: "beer", ordinal: 0, revision: 2, description: "Cerveja", quantityMilliunits: 1_000, unitPriceCents: 1_000, totalPriceCents: 1_000, splitMode: "per_unit" },
      { id: "fries", ordinal: 1, revision: 4, description: "Batata", quantityMilliunits: 3_000, unitPriceCents: 1_000, totalPriceCents: 3_000, splitMode: "per_unit" },
      { id: "wine", ordinal: 2, revision: 7, description: "Vinho", quantityMilliunits: 2_000, unitPriceCents: 2_500, totalPriceCents: 5_000, splitMode: "per_unit" },
    ],
    participants: [
      { id: "host", ordinal: 0, displayName: "Rafa", avatarUrl: null, isGuest: false, removed: false, erased: false, done: false },
      { id: "bia", ordinal: 1, displayName: "Bia", avatarUrl: null, isGuest: true, removed: false, erased: false, done: true },
      { id: "caio", ordinal: 2, displayName: "Caio", avatarUrl: null, isGuest: true, removed: false, erased: false, done: false },
    ],
    claims,
    topic: null,
  };
}

const startingClaims: AssignmentRoomClaim[] = [
  { itemId: "beer", participantId: "bia", ticks: UNIT },
  { itemId: "fries", participantId: "caio", ticks: UNIT },
];

const props = { connected: true, pending: false, onBack: () => {}, onSplit: () => {} };

describe("RoomLeftovers", () => {
  it("lists only items with leftover capacity, every one checked", () => {
    render(<RoomLeftovers room={room(startingClaims)} {...props} />);
    const boxes = screen.getAllByRole("checkbox");
    expect(boxes).toHaveLength(2);
    expect(screen.getByRole("checkbox", { name: /Batata.*Sobrou 2 de 3/ })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Vinho.*Sobrou 2 de 2/ })).toBeChecked();
    expect(screen.queryByRole("checkbox", { name: /Cerveja/ })).not.toBeInTheDocument();
  });

  it("asks for people first and for an item when none is checked, keeping Dividir disabled", async () => {
    const user = userEvent.setup();
    render(<RoomLeftovers room={room(startingClaims)} {...props} />);
    const action = screen.getByRole("button", { name: "Dividir" });
    expect(screen.getAllByText("Escolha quem divide.")[0]).toBeVisible();
    expect(action).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Bia" }));
    expect(screen.queryByText("Escolha quem divide.")).not.toBeInTheDocument();
    expect(action).toBeEnabled();

    await user.click(screen.getByRole("checkbox", { name: /Batata/ }));
    await user.click(screen.getByRole("checkbox", { name: /Vinho/ }));
    expect(screen.getAllByText("Marque pelo menos um item.")[0]).toBeVisible();
    expect(action).toBeDisabled();
  });

  it("splits the checked items at the revisions on screen among the chosen people", async () => {
    const user = userEvent.setup();
    const onSplit = vi.fn();
    render(<RoomLeftovers room={room(startingClaims)} {...props} onSplit={onSplit} />);
    await user.click(screen.getByRole("button", { name: "Caio" }));
    await user.click(screen.getByRole("button", { name: "Bia" }));
    expect(screen.getByRole("button", { name: /ver cálculo/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Dividir" }));
    expect(onSplit).toHaveBeenCalledExactlyOnceWith(
      [{ itemId: "fries", expectedItemRevision: 4 }, { itemId: "wine", expectedItemRevision: 7 }],
      ["bia", "caio"],
    );
  });

  it("drops an item someone else claimed from the list and from the split", async () => {
    const user = userEvent.setup();
    const onSplit = vi.fn();
    const { rerender } = render(<RoomLeftovers room={room(startingClaims)} {...props} onSplit={onSplit} />);
    await user.click(screen.getByRole("button", { name: "Bia" }));
    await user.click(screen.getByRole("button", { name: "Caio" }));

    const claimed = room([...startingClaims, { itemId: "wine", participantId: "caio", ticks: 2 * UNIT }]);
    rerender(<RoomLeftovers room={{ ...claimed, items: claimed.items.map((item) => item.id === "wine" ? { ...item, revision: 8 } : item) }} {...props} onSplit={onSplit} />);
    expect(screen.queryByRole("checkbox", { name: /Vinho/ })).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /Batata/ })).toBeChecked();

    await user.click(screen.getByRole("button", { name: "Dividir" }));
    expect(onSplit).toHaveBeenCalledExactlyOnceWith([{ itemId: "fries", expectedItemRevision: 4 }], ["bia", "caio"]);
  });

  it("locks every control while the split is being written", () => {
    render(<RoomLeftovers room={room(startingClaims)} {...props} pending error="Essa conta mudou durante a edição. É preciso recarregar antes de salvar." />);
    for (const box of screen.getAllByRole("checkbox")) expect(box).toBeDisabled();
    expect(screen.getByRole("button", { name: "Bia" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Dividindo..." })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("Essa conta mudou durante a edição.");
  });
});
