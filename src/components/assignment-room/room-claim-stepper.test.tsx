import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { RoomItemRow } from "./room-item-row";
import type { AssignmentRoomItem } from "@/types/assignment-room";

const item: AssignmentRoomItem = {
  id: "queijo", description: "Queijo", ordinal: 0, revision: 1, splitMode: "per_unit",
  quantityMilliunits: 3_000, unitPriceCents: 1_000, totalPriceCents: 3_000,
};

const base = { item, role: "participant" as const, showIcon: false, ownTicks: 120_000, availableTicks: 240_000, pending: false, disabled: false, amount: null, error: null };

function quantityButton() {
  return screen.getByRole("button", { name: /de Queijo, pegar uma parte$/ });
}

describe("RoomItemRow guest stepper", () => {
  it("sets exactly the whole step or chosen fraction, and closes the choices", async () => {
    const user = userEvent.setup();
    const onClaim = vi.fn();
    render(<ul><RoomItemRow {...base} onClaim={onClaim} /></ul>);

    await user.click(screen.getByRole("button", { name: "Aumentar uma unidade" }));
    await user.click(screen.getByRole("button", { name: "Diminuir uma unidade" }));
    await user.click(quantityButton());
    const parts = within(screen.getByRole("group", { name: "Queijo: parte de uma unidade" }));
    expect(parts.queryByRole("button", { name: /^O resto/ })).not.toBeInTheDocument();
    await user.click(parts.getByRole("button", { name: "Um terço" }));

    expect(onClaim.mock.calls).toEqual([["queijo", 240_000], ["queijo", 0], ["queijo", 40_000]]);
    expect(quantityButton()).toHaveAttribute("aria-expanded", "false");
    expect(quantityButton()).toHaveFocus();
  });

  it("shows the distinct remainder of a partly claimed single line", async () => {
    const user = userEvent.setup();
    const onClaim = vi.fn();
    render(<ul><RoomItemRow {...base} item={{ ...item, quantityMilliunits: 1_000 }} ownTicks={0} availableTicks={80_000} onClaim={onClaim} /></ul>);

    expect(screen.getByRole("button", { name: "Pegar o item inteiro" })).toBeDisabled();
    await user.click(quantityButton());
    const rest = screen.getByRole("button", { name: "O resto, 2/3" });
    expect(rest).toHaveTextContent("Resto");
    await user.click(rest);
    expect(onClaim).toHaveBeenCalledExactlyOnceWith("queijo", 80_000);
  });

  it("disables the open controls while a write is pending, then restores them", async () => {
    const user = userEvent.setup();
    const onClaim = vi.fn();
    const { rerender } = render(<ul><RoomItemRow {...base} onClaim={onClaim} /></ul>);
    await user.click(quantityButton());
    rerender(<ul><RoomItemRow {...base} onClaim={onClaim} pending /></ul>);

    const stepper = within(screen.getByRole("group", { name: "Quantidade de Queijo" }));
    const parts = within(screen.getByRole("group", { name: "Queijo: parte de uma unidade" }));
    expect(stepper.getByRole("button", { name: "Aumentar uma unidade" })).toBeDisabled();
    expect(stepper.getByRole("button", { name: "Diminuir uma unidade" })).toBeDisabled();
    expect(quantityButton()).toBeDisabled();
    expect(parts.getByRole("button", { name: "Metade" })).toBeDisabled();
    rerender(<ul><RoomItemRow {...base} onClaim={onClaim} /></ul>);
    await user.click(quantityButton());
    expect(screen.queryByRole("group", { name: "Queijo: parte de uma unidade" })).not.toBeInTheDocument();
    expect(onClaim).not.toHaveBeenCalled();
  });

  it.each([
    ["Aumentar uma unidade", "Diminuir uma unidade"],
    ["Diminuir uma unidade", "Aumentar uma unidade"],
  ])("shows the pending mark on %s while the claim is saved", async (tapped, other) => {
    const user = userEvent.setup();
    const onClaim = vi.fn();
    const { rerender } = render(<ul><RoomItemRow {...base} onClaim={onClaim} /></ul>);
    await user.click(screen.getByRole("button", { name: tapped }));
    rerender(<ul><RoomItemRow {...base} onClaim={onClaim} pending /></ul>);

    const stepper = within(screen.getByRole("group", { name: "Quantidade de Queijo" }));
    expect(stepper.getByRole("button", { name: tapped })).toBeDisabled();
    expect(stepper.getByRole("button", { name: tapped })).toHaveAttribute("aria-busy", "true");
    expect(stepper.getByRole("button", { name: other })).toBeDisabled();
    expect(stepper.getByRole("button", { name: other })).not.toHaveAttribute("aria-busy", "true");
  });

  it("shows the pending mark in the quantity readout while a fraction claim is saved", async () => {
    const user = userEvent.setup();
    const onClaim = vi.fn();
    const { rerender } = render(<ul><RoomItemRow {...base} onClaim={onClaim} /></ul>);
    await user.click(quantityButton());
    await user.click(within(screen.getByRole("group", { name: "Queijo: parte de uma unidade" })).getByRole("button", { name: "Um terço" }));
    rerender(<ul><RoomItemRow {...base} onClaim={onClaim} pending /></ul>);

    expect(quantityButton().querySelector('[data-slot="brand-mark"]')).not.toBeNull();
  });
});
