import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfirmationDialog } from "./confirmation-dialog";

function question(open: boolean) {
  return (
    <ConfirmationDialog
      open={open}
      title="Excluir?"
      confirmLabel="Excluir"
      onConfirm={() => undefined}
      onCancel={() => undefined}
    >
      <button type="button">Desfazer</button>
    </ConfirmationDialog>
  );
}

describe("ConfirmationDialog", () => {
  const original = Object.getOwnPropertyDescriptor(Element.prototype, "getAnimations");

  beforeEach(() => {
    const neverEnds = { finished: new Promise(() => undefined) };
    Object.defineProperty(Element.prototype, "getAnimations", { configurable: true, value: () => [neverEnds] });
  });

  afterEach(() => {
    if (original) Object.defineProperty(Element.prototype, "getAnimations", original);
    else Reflect.deleteProperty(Element.prototype, "getAnimations");
  });

  it("takes no answer while it fades out", () => {
    const { rerender } = render(question(true));
    const confirm = screen.getByRole("button", { name: "Excluir" });
    const choice = screen.getByRole("button", { name: "Desfazer" });
    expect(confirm.closest("[inert]")).toBeNull();
    expect(choice.closest("[inert]")).toBeNull();

    rerender(question(false));
    expect(confirm).toBeInTheDocument();
    expect(confirm.closest("[inert]")).not.toBeNull();
    expect(choice.closest("[inert]")).not.toBeNull();
  });
});
