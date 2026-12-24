import { render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { RoomHostMenu } from "./room-host-menu";

describe("RoomHostMenu", () => {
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
});
