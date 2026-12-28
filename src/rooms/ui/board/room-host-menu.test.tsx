import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { RoomHostMenu } from "./room-host-menu";

async function askToCancel(onCancel: () => Promise<void>) {
  const user = userEvent.setup();
  render(<RoomHostMenu onCancel={onCancel} onShowGuide={vi.fn()} />);
  await user.click(screen.getByRole("button", { name: "Mais" }));
  await user.click(screen.getByRole("button", { name: "Cancelar sala" }));
  const question = within(await screen.findByRole("alertdialog", { name: "Cancelar a sala?" }));
  return { user, question };
}

describe("RoomHostMenu", () => {
  it("cancels only after the question, and keeps the room on Voltar", async () => {
    const onCancel = vi.fn(() => Promise.resolve());
    const { user, question } = await askToCancel(onCancel);
    expect(onCancel).not.toHaveBeenCalled();

    await user.click(question.getByRole("button", { name: "Voltar" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("keeps the question open with Cancelando… until the cancel settles", async () => {
    const cancelling = Promise.withResolvers<void>();
    const onCancel = vi.fn(() => cancelling.promise);
    const { user, question } = await askToCancel(onCancel);

    await user.click(question.getByRole("button", { name: "Cancelar sala" }));
    expect(onCancel).toHaveBeenCalledOnce();
    const confirm = question.getByRole("button", { name: "Cancelando…" });
    expect(confirm).toHaveAttribute("aria-disabled", "true");
    expect(confirm).toHaveAttribute("aria-busy", "true");
    expect(question.getByRole("button", { name: "Voltar" })).toBeDisabled();

    cancelling.resolve();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  });
});
