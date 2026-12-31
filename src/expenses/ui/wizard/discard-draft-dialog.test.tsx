import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { DiscardDraftDialog } from "./discard-draft-dialog";

function dialog(
  props: Pick<ComponentProps<typeof DiscardDraftDialog>, "mode"> & Partial<ComponentProps<typeof DiscardDraftDialog>>,
) {
  return (
    <DiscardDraftDialog
      open
      draftTitle="Rascunho"
      itemCount={1}
      totalCents={2000}
      onDiscard={vi.fn()}
      onKeep={vi.fn()}
      {...props}
    />
  );
}

describe("DiscardDraftDialog", () => {
  it("calls onKeep when clicking Manter rascunho", async () => {
    const user = userEvent.setup();
    const onDiscard = vi.fn();
    const onKeep = vi.fn();

    render(dialog({ mode: "new-bill", onDiscard, onKeep }));

    await user.click(screen.getByRole("button", { name: "Manter rascunho" }));
    expect(onKeep).toHaveBeenCalledOnce();
    expect(onDiscard).not.toHaveBeenCalled();
  });

  it("calls onDiscard when clicking Descartar rascunho", async () => {
    const user = userEvent.setup();
    const onDiscard = vi.fn();
    const onKeep = vi.fn();

    render(dialog({ mode: "new-bill", onDiscard, onKeep }));

    await user.click(screen.getByRole("button", { name: "Descartar rascunho" }));
    expect(onDiscard).toHaveBeenCalledOnce();
    expect(onKeep).not.toHaveBeenCalled();
  });

  it("names what is lost, and only what the draft has", () => {
    const { rerender } = render(dialog({ draftTitle: "Pizza", itemCount: 3, totalCents: 8000, mode: "new-bill" }));
    expect(screen.getByRole("dialog")).toHaveTextContent(/«Pizza» \(3 itens, R\$\s80,00\)/);

    rerender(dialog({ draftTitle: "Pizza", itemCount: 0, totalCents: 0, mode: "new-bill" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Isso apaga «Pizza» do rascunho.");
  });

  it("keeps the items when the change to one total is refused", async () => {
    const user = userEvent.setup();
    const onDiscard = vi.fn();
    const onKeep = vi.fn();
    render(dialog({ draftTitle: "Pizza", itemCount: 1, totalCents: 2000, mode: "type-switch", onDiscard, onKeep }));
    expect(screen.getByRole("dialog")).toHaveTextContent(/1 item sai da conta e fica só o total de R\$\s20,00/);
    await user.click(screen.getByRole("button", { name: "Manter itens" }));
    expect(onKeep).toHaveBeenCalledOnce();
    expect(onDiscard).not.toHaveBeenCalled();
  });

  it("keeps the draft when Escape dismisses the confirmation", async () => {
    const user = userEvent.setup();
    const onKeep = vi.fn();
    const onDiscard = vi.fn();
    render(dialog({ draftTitle: "Pizza", itemCount: 0, totalCents: 8000, mode: "banner-discard", onDiscard, onKeep }));
    await user.keyboard("{Escape}");
    expect(onKeep).toHaveBeenCalledOnce();
    expect(onDiscard).not.toHaveBeenCalled();
  });
});
