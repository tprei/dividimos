import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { AmountExplanation } from "@/lib/assignment-room-projection";
import type { AssignmentRoomItem, AssignmentRoomParticipant } from "@/types/assignment-room";
import { RoomSharedItem } from "./room-shared-item";

const item: AssignmentRoomItem = {
  id: "porcao", description: "Porção de fritas", ordinal: 0, revision: 1, splitMode: "shared",
  quantityMilliunits: 1_000, unitPriceCents: 6_000, totalPriceCents: 6_000,
};
const bia: AssignmentRoomParticipant = { id: "bia", displayName: "Bia", ordinal: 0, avatarUrl: null, isGuest: false, removed: false, erased: false, done: false };
const caio: AssignmentRoomParticipant = { ...bia, id: "caio", displayName: "Caio", ordinal: 1 };
const people = new Map([
  ["bia", { displayName: "Você", avatarUrl: null, isViewer: true }],
  ["caio", { displayName: "Caio", avatarUrl: null }],
]);
const amount: AmountExplanation = { resultCents: 3_000, operands: [{ op: "start", label: "Porção de fritas", cents: 6_000 }, { op: "divide", label: "2 pessoas", people: ["bia", "caio"] }] };
const common = { item, showIcon: false, selfParticipantId: "bia", people, disabled: false, pending: false };

describe("RoomSharedItem", () => {
  it("lets the guest enter and leave through the same action, from the latest membership", async () => {
    const user = userEvent.setup();
    const onMembershipChange = vi.fn();
    const props = { ...common, role: "participant" as const, amount, error: null, onMembershipChange };
    const { rerender } = render(<ul><RoomSharedItem {...props} members={[caio]} /></ul>);
    expect(screen.getByText("Se entrar, você paga")).toBeInTheDocument();
    expect(screen.getByText("Caio")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Entrar" }));
    expect(onMembershipChange).toHaveBeenCalledExactlyOnceWith("porcao", "bia", true);

    rerender(<ul><RoomSharedItem {...props} members={[bia, caio]} /></ul>);
    expect(screen.getByText("Você paga")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "R$ 30,00 ver cálculo" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Sair" }));
    expect(onMembershipChange).toHaveBeenLastCalledWith("porcao", "bia", false);
    expect(onMembershipChange).toHaveBeenCalledTimes(2);
  });

  it("toggles the named participant immediately, without changing another participant", async () => {
    const user = userEvent.setup();
    const onMembershipChange = vi.fn();
    render(<ul><RoomSharedItem {...common} role="host" participants={[bia, caio]} members={[caio]} amounts={[]} menuTriggerId="fritas-menu" onMembershipChange={onMembershipChange} onSwitchMode={vi.fn()} onAdjustValues={vi.fn()} /></ul>);
    await user.click(screen.getByRole("button", { name: "Quem divide Porção de fritas" }));
    const chips = within(screen.getByRole("group", { name: "Quem divide Porção de fritas" }));
    await user.click(chips.getByRole("button", { name: "Caio", pressed: true }));
    expect(onMembershipChange).toHaveBeenCalledExactlyOnceWith("porcao", "caio", false);
    expect(chips.getByRole("button", { name: "Você", pressed: false })).toBeInTheDocument();
  });
});
