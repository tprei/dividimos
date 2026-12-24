import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { runBackHandlers } from "@/shared/device/back-handler";
import { shareKeyedLinkToWhatsApp } from "@/shared/device/share";
import { qrShape } from "@/shared/ui/qr-shape";
import { GuestClaimShareModal } from "./guest-claim-share-modal";
import type * as Qr from "@/shared/ui/qr-shape";

vi.mock("@/shared/ui/qr-shape", async (importOriginal) => ({
  ...(await importOriginal<typeof Qr>()),
  qrShape: vi.fn(() => Promise.resolve({ size: 21, path: "M0 0h7v1H0z" })),
}));

vi.mock("@/shared/device/share", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  shareKeyedLinkToWhatsApp: vi.fn(),
}));

const defaultProps = {
  open: true,
  onClose: vi.fn(),
  guestId: "guest-1",
  guestName: "João",
  credential: { token: "test-token-123", linkKey: "K".repeat(43) },
  expenseTitle: "Almoço",
  replacing: false,
  onReplace: vi.fn(),
};

describe("GuestClaimShareModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(shareKeyedLinkToWhatsApp).mockResolvedValue("dismissed");
  });

  it("renders nothing when closed or the credential is null", () => {
    const { container, rerender } = render(
      <GuestClaimShareModal {...defaultProps} open={false} />,
    );
    expect(container).toBeEmptyDOMElement();

    rerender(<GuestClaimShareModal {...defaultProps} credential={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("paints the claim QR once the dialog opens", async () => {
    const { rerender } = render(<GuestClaimShareModal {...defaultProps} open={false} />);
    expect(qrShape).not.toHaveBeenCalled();

    rerender(<GuestClaimShareModal {...defaultProps} />);

    expect(await screen.findByRole("img", { name: "QR code para entrar na conta" })).toBeInTheDocument();
    expect(qrShape).toHaveBeenCalledWith(expect.stringContaining("test-token-123"));
  });

  it("names the guest and the bill", () => {
    render(<GuestClaimShareModal {...defaultProps} />);
    const dialog = screen.getByRole("dialog", { name: "Convidar João" });
    expect(dialog).toHaveTextContent("Almoço");
  });

  it("closes on hardware Back instead of navigating away", () => {
    render(<GuestClaimShareModal {...defaultProps} />);
    expect(runBackHandlers()).toBe(true);
    expect(defaultProps.onClose).toHaveBeenCalled();
  });

  it("sends the credential through the platform router", async () => {
    const user = userEvent.setup();
    render(<GuestClaimShareModal {...defaultProps} />);

    await user.click(screen.getByRole("button", { name: "Mandar no WhatsApp" }));

    expect(shareKeyedLinkToWhatsApp).toHaveBeenCalledExactlyOnceWith({
      message: 'João, participe da conta "Almoço" no Dividimos!',
      url: `http://localhost:3000/claim#test-token-123~${"K".repeat(43)}`,
    });
  });

  it("asks for a new link and waits for it in place", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<GuestClaimShareModal {...defaultProps} />);

    await user.click(screen.getByRole("button", { name: "Novo link" }));
    expect(screen.getByText("O link atual para de funcionar.")).toBeInTheDocument();
    expect(defaultProps.onReplace).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Trocar link" }));
    expect(defaultProps.onReplace).toHaveBeenCalledOnce();

    rerender(<GuestClaimShareModal {...defaultProps} replacing />);
    expect(screen.getByRole("button", { name: "Gerando…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Copiar link" })).toBeDisabled();
    expect(screen.getByRole("status", { name: "Gerando QR code" })).toBeInTheDocument();
  });
});
