import * as React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { RoomShare } from "@/rooms/ui/share/room-share";

vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn() }) }));

const shareProps = {
  url: "https://dividimos.test/room/room-id#secret",
  rotating: false,
  rotationDisabled: false,
  errorMessage: null,
  onRotate: vi.fn(),
  selfParticipantId: "viewer",
  primary: true,
};

/**
 * The route owns whether the invite is showing, so the test owns it too.
 */
function ControlledShare(
  props: Omit<React.ComponentProps<typeof RoomShare>, "open" | "onOpenChange"> & {
    onOpenChange?: (open: boolean) => void;
  },
) {
  const { onOpenChange, ...rest } = props;
  const [open, setOpen] = React.useState(false);
  return (
    <RoomShare
      {...rest}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        onOpenChange?.(next);
      }}
    />
  );
}

describe("RoomShare", () => {
  it("opens the named invite dialog and returns focus to Convidar on close", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(<ControlledShare {...shareProps} onOpenChange={onOpenChange} />);

    await user.click(screen.getByRole("button", { name: "Convidar" }));
    const dialog = screen.getByRole("dialog", { name: "Chamar pra sala" });
    expect(within(dialog).queryByText(/secret/)).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Fechar diálogo" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Convidar" })).toHaveFocus(),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("keeps generation failures inside the dialog and disables copying while rotating", async () => {
    const user = userEvent.setup();
    const onRotate = vi.fn();
    const { rerender } = render(
      <RoomShare
        {...shareProps}
        open
        onOpenChange={vi.fn()}
        errorMessage="Não foi possível gerar o convite. Tente novamente."
        onRotate={onRotate}
      />,
    );

    const dialog = screen.getByRole("dialog", { name: "Chamar pra sala" });
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Não foi possível gerar o convite");
    await user.click(within(dialog).getByRole("button", { name: "Novo link" }));
    expect(within(dialog).getByText("O link atual para de funcionar.")).toBeInTheDocument();
    expect(onRotate).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Trocar link" }));
    expect(onRotate).toHaveBeenCalledOnce();

    rerender(
      <RoomShare
        {...shareProps}
        open
        onOpenChange={vi.fn()}
        rotating
        errorMessage="Não foi possível gerar o convite. Tente novamente."
        onRotate={onRotate}
      />,
    );
    expect(within(dialog).getByRole("button", { name: "Gerando…" })).toBeDisabled();
    expect(within(dialog).getByRole("status", { name: "Gerando QR code" })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Copiar link" })).toBeDisabled();

    rerender(
      <RoomShare {...shareProps} open onOpenChange={vi.fn()} rotationDisabled onRotate={onRotate} />,
    );
    expect(within(dialog).getByRole("button", { name: "Novo link" })).toBeDisabled();
  });

  it("makes an invite only when asked when this device has none", async () => {
    const user = userEvent.setup();
    const onRotate = vi.fn();
    const { rerender } = render(
      <RoomShare {...shareProps} url={null} open onOpenChange={vi.fn()} onRotate={onRotate} />,
    );

    const dialog = screen.getByRole("dialog", { name: "Chamar pra sala" });
    expect(within(dialog).queryByLabelText("QR code do convite")).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Copiar link" })).not.toBeInTheDocument();
    expect(onRotate).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Gerar link" }));
    expect(onRotate).toHaveBeenCalledOnce();

    rerender(<RoomShare {...shareProps} url={null} open onOpenChange={vi.fn()} rotating onRotate={onRotate} />);
    expect(within(dialog).getByRole("button", { name: "Gerando link…" })).toBeDisabled();

    rerender(<RoomShare {...shareProps} url={null} open onOpenChange={vi.fn()} rotationDisabled onRotate={onRotate} />);
    expect(within(dialog).getByRole("button", { name: "Gerar link" })).toBeDisabled();
  });
});
