import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { runBackHandlers } from "@/shared/device/back-handler";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { ProfileShareModal } from "./profile-share-modal";
import type * as QrModule from "@/shared/ui/qr-shape";
import { qrShape } from "@/shared/ui/qr-shape";

vi.mock("@/shared/ui/qr-shape", async (importOriginal) => ({
  ...(await importOriginal<typeof QrModule>()),
  qrShape: vi.fn(() => Promise.resolve({ size: 21, path: "M0 0h7v1H0z" })),
}));

vi.mock("react-hot-toast", () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("next/image", () => ({
  default: (props: Record<string, unknown>) => {
    const { fill, ...rest } = props;
    return <img alt="" {...rest} data-fill={fill ? "true" : undefined} />;
  },
}));

const defaultProps = {
  id: "maria-id",
  open: true,
  onClose: vi.fn(),
  handle: "maria",
  name: "Maria Silva",
  avatarUrl: "https://example.com/avatar.jpg",
};

describe("ProfileShareModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders nothing when closed", () => {
    const { container } = render(
      <ProfileShareModal {...defaultProps} open={false} />,
    );
    expect(container.innerHTML).toBe("");
  });

  it("displays user name and handle", () => {
    render(<ProfileShareModal {...defaultProps} />);
    expect(screen.getByText("Maria Silva")).toBeInTheDocument();
    expect(screen.getByText("@maria")).toBeInTheDocument();
  });


  it("draws the profile QR code", async () => {
    render(<ProfileShareModal {...defaultProps} />);
    expect(await screen.findByRole("img", { name: "QR code do perfil de Maria Silva" })).toBeInTheDocument();
    expect(vi.mocked(qrShape).mock.calls[0][0]).toMatch(/\/u\/maria$/);
  });

  it("shows a QR-shaped skeleton while the code is still being drawn", () => {
    vi.mocked(qrShape).mockReturnValueOnce(new Promise<never>(() => {}));
    render(<ProfileShareModal {...defaultProps} />);
    expect(screen.getByRole("status", { name: "Gerando QR code" })).toBeInTheDocument();
  });

  it("calls onClose when the close button is clicked", () => {
    render(<ProfileShareModal {...defaultProps} />);
    const closeButton = screen.getByRole("button", { name: "Fechar diálogo" });
    fireEvent.click(closeButton);
    expect(defaultProps.onClose).toHaveBeenCalled();
  });
  it("closes on hardware Back instead of navigating away", () => {
    render(<ProfileShareModal {...defaultProps} />);
    expect(runBackHandlers()).toBe(true);
    expect(defaultProps.onClose).toHaveBeenCalled();
  });


  it("renders the WhatsApp button", () => {
    render(<ProfileShareModal {...defaultProps} />);
    expect(screen.getByText("Enviar pelo WhatsApp")).toBeInTheDocument();
  });

  it("renders the copy link button", () => {
    render(<ProfileShareModal {...defaultProps} />);
    expect(screen.getByText("Copiar link")).toBeInTheDocument();
  });

  it("copies the profile URL when copy button is clicked", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", {
      ...navigator,
      clipboard: { writeText },
    });

    render(<ProfileShareModal {...defaultProps} />);
    fireEvent.click(screen.getByText("Copiar link"));

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        expect.stringContaining("/u/maria"),
      );
    });
    vi.unstubAllGlobals();
  });

  it("opens WhatsApp link in a new window", () => {
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);

    render(<ProfileShareModal {...defaultProps} />);
    fireEvent.click(screen.getByText("Enviar pelo WhatsApp"));

    expect(openSpy).toHaveBeenCalledWith(
      expect.stringContaining("wa.me"),
      "_blank",
    );
    openSpy.mockRestore();
  });

});
