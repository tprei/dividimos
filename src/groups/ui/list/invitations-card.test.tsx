import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { InvitationsCard } from "./invitations-card";
import type { PendingInvitation } from "@/groups/application/group-lists";

function invitation(overrides: Partial<PendingInvitation> = {}): PendingInvitation {
  return {
    groupId: "g1",
    kind: "group",
    title: "Jantar",
    inviter: { id: "user-2", name: "Carol Souza", avatarUrl: null },
    ...overrides,
  };
}

function renderCard(invitations: PendingInvitation[], pendingGroupId: string | null = null) {
  const onAccept = vi.fn();
  const onDecline = vi.fn();
  render(
    <InvitationsCard
      invitations={invitations}
      pendingGroupId={pendingGroupId}
      onAccept={onAccept}
      onDecline={onDecline}
    />,
  );
  return { onAccept, onDecline };
}

describe("InvitationsCard", () => {
  it("passes the invitation to the accept and decline actions", () => {
    const invited = invitation();
    const { onAccept, onDecline } = renderCard([invited]);

    fireEvent.click(screen.getByRole("button", { name: "Aceitar convite para Jantar" }));
    fireEvent.click(screen.getByRole("button", { name: "Recusar convite para Jantar" }));

    expect(onAccept).toHaveBeenCalledWith(invited);
    expect(onDecline).toHaveBeenCalledWith(invited);
  });

  it("says who invites and opens the invite before it is answered", () => {
    renderCard([invitation(), invitation({ groupId: "g-dm", kind: "dm", title: "Carol Souza" })]);

    expect(screen.getByRole("link", { name: /Jantar.*Convite de Carol Souza/ })).toHaveAttribute("href", "/app/groups/g1");
    expect(screen.getByRole("link", { name: /Quer conversar com você/ })).toHaveAttribute("href", "/app/conversations/user-2");
    expect(screen.getByRole("button", { name: "Aceitar convite para conversa com Carol Souza" })).toBeEnabled();
  });

  it("disables both actions while its invitation is pending", () => {
    renderCard([invitation()], "g1");

    expect(screen.getByRole("button", { name: "Aceitar convite para Jantar" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Recusar convite para Jantar" })).toBeDisabled();
  });

  it("shows the tapped decline as busy once its invitation is pending", () => {
    const invited = invitation();
    const card = (pendingGroupId: string | null) => (
      <InvitationsCard
        invitations={[invited]}
        pendingGroupId={pendingGroupId}
        onAccept={vi.fn()}
        onDecline={vi.fn()}
      />
    );
    const { rerender } = render(card(null));

    fireEvent.click(screen.getByRole("button", { name: "Recusar convite para Jantar" }));
    rerender(card("g1"));

    const decline = screen.getByRole("button", { name: "Recusar convite para Jantar" });
    expect(decline).toBeDisabled();
    expect(decline).toHaveAttribute("aria-busy", "true");
    const accept = screen.getByRole("button", { name: "Aceitar convite para Jantar" });
    expect(accept).toBeDisabled();
    expect(accept).not.toHaveAttribute("aria-busy");
  });

  it("shows the rest of the invitations once and keeps focus in the list", () => {
    renderCard([
      invitation({ groupId: "g1", title: "Grupo 1" }),
      invitation({ groupId: "g2", title: "Grupo 2" }),
      invitation({ groupId: "g3", title: "Grupo 3" }),
      invitation({ groupId: "g4", title: "Grupo 4" }),
    ]);
    expect(screen.getAllByRole("button", { name: /Aceitar convite/ })).toHaveLength(3);

    fireEvent.click(screen.getByRole("button", { name: "Ver todos (4)" }));

    expect(screen.getAllByRole("button", { name: /Aceitar convite/ })).toHaveLength(4);
    expect(screen.queryByRole("button", { name: /^Ver / })).not.toBeInTheDocument();
    expect(screen.getByText("Grupo 4").closest("a")).toHaveFocus();
  });

  it("renders nothing without invitations", () => {
    renderCard([]);

    expect(screen.queryByRole("region", { name: "Convites" })).not.toBeInTheDocument();
  });
});
