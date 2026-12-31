import type { ComponentProps } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GroupMember, GroupSnapshot } from "@/groups/domain/group";
import type { Me } from "@/people/domain/person";
import { useAppStore } from "@/store/app-store";
import { VoidSettlementDialog } from "./void-settlement-dialog";
import { person, membership } from "@/test/store-fixtures";

function member(id: string, name: string): GroupMember {
  return membership("g1", person({ id, handle: id, name }), { acceptedAt: "2026-01-01T00:00:00Z" });
}

beforeEach(() => useAppStore.getState().reset());

function renderDialog(props: Partial<ComponentProps<typeof VoidSettlementDialog>> = {}) {
  return render(
    <VoidSettlementDialog
      open
      amountCents={5000}
      groupId="g1"
      payerId="alice"
      recipientId="bob"
      busy={false}
      onCancel={vi.fn()}
      onConfirm={vi.fn()}
      {...props}
    />,
  );
}

describe("VoidSettlementDialog", () => {
  it("calls onSkipFutureConfirmations before onConfirm when checkbox is checked", () => {
    const onSkipFutureConfirmations = vi.fn();
    const onConfirm = vi.fn();
    const calls: string[] = [];

    onSkipFutureConfirmations.mockImplementation(() => {
      calls.push("skip");
    });
    onConfirm.mockImplementation(() => {
      calls.push("confirm");
    });

    renderDialog({ onConfirm, onSkipFutureConfirmations });

    const checkbox = screen.getByLabelText("Não perguntar de novo");
    expect(checkbox).not.toBeChecked();

    fireEvent.click(checkbox);
    expect(checkbox).toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: "Desfazer" }));

    expect(onSkipFutureConfirmations).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(["skip", "confirm"]);
  });

  it("does not call onSkipFutureConfirmations if checkbox is left unchecked", () => {
    const onSkipFutureConfirmations = vi.fn();
    const onConfirm = vi.fn();

    renderDialog({ onConfirm, onSkipFutureConfirmations });

    fireEvent.click(screen.getByRole("button", { name: "Desfazer" }));

    expect(onSkipFutureConfirmations).not.toHaveBeenCalled();
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("calls the viewer você and keeps the initials of their name", () => {
    useAppStore.setState({
      me: { id: "alice" } as Me,
      groups: {
        g1: {
          members: [member("alice", "Alice Prado"), member("bob", "Bob Reis")],
          guests: [],
          formerGuests: [],
        } as unknown as GroupSnapshot,
      },
    });
    renderDialog({ payerId: "alice", recipientId: "bob" });

    expect(screen.getByText("Você")).toBeInTheDocument();
    expect(screen.getByText("AP")).toBeInTheDocument();
    expect(screen.getByText("Bob Reis")).toBeInTheDocument();
  });

  it("prevents repeated confirmation while busy", () => {
    renderDialog({ amountCents: 3500, busy: true });

    expect(screen.getByRole("button", { name: "Desfazendo…" })).toHaveAttribute("aria-disabled", "true");
  });
});
