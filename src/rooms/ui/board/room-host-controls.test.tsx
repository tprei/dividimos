import { render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { RoomHostControls, RoomHostMenu, RoomHostPerson } from "./room-host-controls";

vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn() }) }));

const participants = [
  { id: "person-1", ordinal: 0, displayName: "Bia", avatarUrl: null, isGuest: true, removed: false, erased: false, done: false },
  { id: "person-2", ordinal: 1, displayName: "Caio", avatarUrl: null, isGuest: true, removed: false, erased: false, done: false },
];

describe("Host controls", () => {
  it("removes through the anchored person confirmation and blocks pending removal", async () => {
    const user = userEvent.setup();
    const onRemove = vi.fn();
    const { rerender } = render(<RoomHostPerson participant={participants[1]} label="Caio" disabled removable pending={false} onRemove={onRemove} />);
    await user.click(screen.getByRole("button", { name: "Caio" }));
    expect(screen.getByRole("button", { name: "Remover da sala" })).toBeDisabled();
    rerender(<RoomHostPerson participant={participants[1]} label="Caio" disabled={false} removable pending={false} onRemove={onRemove} />);
    await user.click(screen.getByRole("button", { name: "Remover da sala" }));
    expect(onRemove).toHaveBeenCalledWith("person-2");
    expect(screen.queryByRole("button", { name: "Remover da sala" })).not.toBeInTheDocument();
  });

  it("keeps the host non-removable and closed-room people read-only", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<RoomHostPerson participant={participants[0]} label="Você" disabled={false} removable pending={false} onRemove={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Bia" }));
    expect(screen.queryByRole("button", { name: /Remover/ })).not.toBeInTheDocument();
    rerender(<RoomHostPerson participant={participants[1]} label="Caio" disabled={false} removable={false} pending={false} onRemove={vi.fn()} />);
    expect(screen.queryByRole("button", { name: /Remover/ })).not.toBeInTheDocument();
  });

  it("gates closing and returns closed rooms to review", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onReturnToReview = vi.fn();
    const footer = { totalCents: 4_000, leftoverItemCount: 0, onReviewLeftovers: vi.fn(), onClose };
    const { rerender } = render(<RoomHostControls {...footer} complete={false} closed={false} />);
    expect(screen.getByRole("button", { name: "Encerrar sala" })).toBeDisabled();
    rerender(<RoomHostControls {...footer} complete closed={false} />);
    await user.click(screen.getByRole("button", { name: "Encerrar sala" }));
    expect(onClose).toHaveBeenCalledOnce();
    rerender(<RoomHostControls {...footer} complete closed onReturnToReview={onReturnToReview} />);
    await user.click(screen.getByRole("button", { name: "Voltar à revisão" }));
    expect(onReturnToReview).toHaveBeenCalledOnce();
  });

  it("requires the existing dialog confirmation after opening Mais", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<RoomHostMenu cancelPending={false} onCancel={onCancel} />);
    await user.click(screen.getByRole("button", { name: "Mais" }));
    await user.click(screen.getByRole("button", { name: "Cancelar sala" }));
    expect(onCancel).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog", { name: "Cancelar sala" });
    await user.click(within(dialog).getByRole("button", { name: "Cancelar sala" }));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("keeps the cancel confirmation open with Cancelando… until the cancel settles", async () => {
    const user = userEvent.setup();
    let resolveCancel: (() => void) | undefined;
    const onCancel = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveCancel = resolve;
        }),
    );
    const { rerender } = render(<RoomHostMenu cancelPending={false} onCancel={onCancel} />);
    await user.click(screen.getByRole("button", { name: "Mais" }));
    await user.click(screen.getByRole("button", { name: "Cancelar sala" }));
    await user.click(within(screen.getByRole("dialog", { name: "Cancelar sala" })).getByRole("button", { name: "Cancelar sala" }));
    expect(onCancel).toHaveBeenCalledOnce();

    rerender(<RoomHostMenu cancelPending onCancel={onCancel} />);
    const confirm = within(screen.getByRole("dialog", { name: "Cancelar sala" })).getByRole("button", { name: "Cancelando…" });
    expect(confirm).toBeDisabled();
    expect(confirm).toHaveAttribute("aria-busy", "true");

    resolveCancel?.();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Cancelar sala" })).not.toBeInTheDocument());
  });

  it("shows Removendo… on the tapped person until the removal settles", async () => {
    const user = userEvent.setup();
    let resolveRemove: (() => void) | undefined;
    const onRemove = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveRemove = resolve;
        }),
    );
    const { rerender } = render(<RoomHostPerson participant={participants[1]} label="Caio" disabled={false} removable pending={false} onRemove={onRemove} />);
    await user.click(screen.getByRole("button", { name: "Caio" }));
    await user.click(screen.getByRole("button", { name: "Remover da sala" }));
    expect(onRemove).toHaveBeenCalledWith("person-2");

    rerender(<RoomHostPerson participant={participants[1]} label="Caio" disabled={false} removable pending onRemove={onRemove} />);
    expect(screen.getByRole("button", { name: "Removendo…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Removendo…" })).toHaveAttribute("aria-busy", "true");

    resolveRemove?.();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Removendo…" })).not.toBeInTheDocument());
  });
});
