import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DiscardDraftDialog } from "./discard-draft-dialog";

describe("DiscardDraftDialog", () => {
  it("calls onKeep when clicking Manter rascunho", async () => {
    const user = userEvent.setup();
    const onDiscard = vi.fn();
    const onKeep = vi.fn();

    render(
      <DiscardDraftDialog
        open={true}
        draftTitle="Rascunho"
        itemCount={1}
        totalCents={2000}
        mode="new-bill"
        onDiscard={onDiscard}
        onKeep={onKeep}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Manter rascunho" }));
    expect(onKeep).toHaveBeenCalledOnce();
    expect(onDiscard).not.toHaveBeenCalled();
  });

  it("calls onDiscard when clicking Descartar rascunho", async () => {
    const user = userEvent.setup();
    const onDiscard = vi.fn();
    const onKeep = vi.fn();

    render(
      <DiscardDraftDialog
        open={true}
        draftTitle="Rascunho"
        itemCount={1}
        totalCents={2000}
        mode="new-bill"
        onDiscard={onDiscard}
        onKeep={onKeep}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Descartar rascunho" }));
    expect(onDiscard).toHaveBeenCalledOnce();
    expect(onKeep).not.toHaveBeenCalled();
  });

  it("names what is lost, and only what the draft has", () => {
    const { rerender } = render(
      <DiscardDraftDialog
        open
        draftTitle="Pizza"
        itemCount={3}
        totalCents={8000}
        mode="new-bill"
        onDiscard={vi.fn()}
        onKeep={vi.fn()}
      />,
    );
    expect(screen.getByRole("dialog")).toHaveTextContent(/«Pizza» \(3 itens, R\$\s80,00\)/);

    rerender(
      <DiscardDraftDialog
        open
        draftTitle="Pizza"
        itemCount={0}
        totalCents={0}
        mode="new-bill"
        onDiscard={vi.fn()}
        onKeep={vi.fn()}
      />,
    );
    expect(screen.getByRole("dialog")).toHaveTextContent("Isso apaga «Pizza» do rascunho.");
  });

  it("keeps the items when the change to one total is refused", async () => {
    const user = userEvent.setup();
    const onDiscard = vi.fn();
    const onKeep = vi.fn();
    render(
      <DiscardDraftDialog
        open
        draftTitle="Pizza"
        itemCount={1}
        totalCents={2000}
        mode="type-switch"
        onDiscard={onDiscard}
        onKeep={onKeep}
      />,
    );
    expect(screen.getByRole("dialog")).toHaveTextContent(/1 item sai da conta e fica só o total de R\$\s20,00/);
    await user.click(screen.getByRole("button", { name: "Manter itens" }));
    expect(onKeep).toHaveBeenCalledOnce();
    expect(onDiscard).not.toHaveBeenCalled();
  });

  it("keeps the draft when Escape dismisses the confirmation", async () => {
    const user = userEvent.setup();
    const onKeep = vi.fn();
    const onDiscard = vi.fn();
    render(
      <DiscardDraftDialog
        open
        draftTitle="Pizza"
        itemCount={0}
        totalCents={8000}
        mode="banner-discard"
        onDiscard={onDiscard}
        onKeep={onKeep}
      />,
    );
    await user.keyboard("{Escape}");
    expect(onKeep).toHaveBeenCalledOnce();
    expect(onDiscard).not.toHaveBeenCalled();
  });
});
