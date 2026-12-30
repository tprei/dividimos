import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GroupMember, GroupSnapshot } from "@/groups/domain/group";
import type { Me } from "@/people/domain/person";
import { useAppStore } from "@/store/app-store";
import { VoidSettlementDialog } from "./void-settlement-dialog";

function member(id: string, name: string): GroupMember {
  return {
    groupId: "g1",
    userId: id,
    status: "accepted",
    invitedBy: null,
    acceptedAt: "2026-01-01T00:00:00Z",
    user: { id, handle: id, name, avatarUrl: null, isBot: false },
  };
}

beforeEach(() => useAppStore.getState().reset());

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

    render(
      <VoidSettlementDialog
        open
        amountCents={5000}
        groupId="g1"
        payerId="alice"
        recipientId="bob"
        busy={false}
        onCancel={vi.fn()}
        onConfirm={onConfirm}
        onSkipFutureConfirmations={onSkipFutureConfirmations}
      />,
    );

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

    render(
      <VoidSettlementDialog
        open
        amountCents={5000}
        groupId="g1"
        payerId="alice"
        recipientId="bob"
        busy={false}
        onCancel={vi.fn()}
        onConfirm={onConfirm}
        onSkipFutureConfirmations={onSkipFutureConfirmations}
      />,
    );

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
    render(
      <VoidSettlementDialog
        open
        amountCents={5000}
        groupId="g1"
        payerId="alice"
        recipientId="bob"
        busy={false}
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );

    expect(screen.getByText("Você")).toBeInTheDocument();
    expect(screen.getByText("AP")).toBeInTheDocument();
    expect(screen.getByText("Bob Reis")).toBeInTheDocument();
  });

  it("prevents repeated confirmation while busy", () => {
    render(
      <VoidSettlementDialog
        open
        amountCents={3500}
        groupId="g1"
        payerId="alice"
        recipientId="bob"
        busy
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Desfazendo…" })).toHaveAttribute("aria-disabled", "true");
  });
});
