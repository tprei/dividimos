import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { __resetBackHandlerStackForTests, runBackHandlers } from "@/lib/capacitor/back-handler";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { discardChoice, useConfirmation } from "./use-confirmation";

beforeEach(() => {
  __resetBackHandlerStackForTests();
});

function Harness({ onChoice }: { onChoice: (choice: boolean) => void }) {
  const { confirm, confirmation } = useConfirmation();
  return (
    <>
      <button type="button" onClick={async () => onChoice(await confirm(discardChoice("Descartar esta conta?")))}>
        Fechar
      </button>
      {confirmation}
    </>
  );
}

async function openChoice() {
  const user = userEvent.setup();
  const onChoice = vi.fn();
  render(<Harness onChoice={onChoice} />);
  await user.click(screen.getByRole("button", { name: "Fechar" }));
  await screen.findByRole("alertdialog", { name: "Descartar esta conta?" });
  return { user, onChoice };
}

describe("useConfirmation", () => {
  it("resolves true when the destructive choice is taken", async () => {
    const { user, onChoice } = await openChoice();
    await user.click(screen.getByRole("button", { name: "Descartar" }));
    await waitFor(() => expect(onChoice).toHaveBeenCalledWith(true));
  });

  it("resolves false when the person keeps editing", async () => {
    const { user, onChoice } = await openChoice();
    await user.click(screen.getByRole("button", { name: "Continuar editando" }));
    await waitFor(() => expect(onChoice).toHaveBeenCalledWith(false));
  });

  it("resolves false on Escape", async () => {
    const { user, onChoice } = await openChoice();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(onChoice).toHaveBeenCalledWith(false));
  });

  it("resolves false on a scrim tap", async () => {
    const { user, onChoice } = await openChoice();
    const scrim = document.querySelector<HTMLElement>("[data-slot=confirmation-backdrop]");
    expect(scrim).not.toBeNull();
    await user.click(scrim as HTMLElement);
    await waitFor(() => expect(onChoice).toHaveBeenCalledWith(false));
  });

  it("resolves false on the hardware back gesture", async () => {
    const { onChoice } = await openChoice();
    act(() => {
      expect(runBackHandlers()).toBe(true);
    });
    await waitFor(() => expect(onChoice).toHaveBeenCalledWith(false));
  });

  it("starts on the safe choice and gives focus back when it closes", async () => {
    const { user } = await openChoice();
    await waitFor(() => expect(screen.getByRole("button", { name: "Continuar editando" })).toHaveFocus());
    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Fechar" })).toHaveFocus();
  });

  it("answers a second request with false while the first is open", async () => {
    const { user, onChoice } = await openChoice();
    fireEvent.click(screen.getByRole("button", { name: "Fechar", hidden: true }));
    await waitFor(() => expect(onChoice).toHaveBeenCalledWith(false));
    await user.click(screen.getByRole("button", { name: "Descartar" }));
    await waitFor(() => expect(onChoice).toHaveBeenLastCalledWith(true));
    expect(onChoice.mock.calls).toEqual([[false], [true]]);
  });

  it("keeps the dialog underneath open when the choice is dismissed with Escape", async () => {
    const onClose = vi.fn();
    function Sheet() {
      const { confirm, confirmation } = useConfirmation();
      const close = async () => {
        if (await confirm(discardChoice("Descartar esta conta?"))) onClose();
      };
      return (
        <Dialog open onOpenChange={(next) => { if (!next) void close(); }}>
          {confirmation}
          <DialogContent showCloseButton={false}>
            <DialogTitle>Dividir conta</DialogTitle>
            <input aria-label="Nome da conta" />
          </DialogContent>
        </Dialog>
      );
    }
    const user = userEvent.setup();
    render(<Sheet />);
    await user.click(screen.getByRole("textbox", { name: "Nome da conta" }));
    await user.keyboard("{Escape}");
    await screen.findByRole("alertdialog");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(screen.getByRole("dialog", { name: "Dividir conta" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Nome da conta" })).toHaveFocus();
    expect(onClose).not.toHaveBeenCalled();
  });
});
