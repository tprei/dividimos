import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { qrShape } from "@/shared/ui/qr-shape";
import { QrCode } from "@/shared/ui/qr-code";

vi.mock("@/shared/ui/qr-shape", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/shared/ui/qr-shape")>()),
  qrShape: vi.fn(),
}));

const LABEL = "QR Pix de R$ 10,00";
const SHAPE = { size: 21, path: "M0 0h7v1H0z" };

describe("QrCode", () => {
  it("holds the place of the code while there is nothing to encode yet", async () => {
    vi.mocked(qrShape).mockResolvedValue(SHAPE);
    const { rerender } = render(<QrCode value={null} label={LABEL} />);
    expect(screen.getByRole("status", { name: "Gerando QR code" })).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: LABEL })).toBeNull();

    rerender(<QrCode value="00020126pix" label={LABEL} />);
    expect(await screen.findByRole("img", { name: LABEL })).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("never leaves the previous code on screen for a new value", async () => {
    vi.mocked(qrShape)
      .mockResolvedValueOnce(SHAPE)
      .mockReturnValueOnce(new Promise(() => {}));
    const { rerender } = render(<QrCode value="dez reais" label={LABEL} />);
    await screen.findByRole("img", { name: LABEL });

    rerender(<QrCode value="vinte reais" label="QR Pix de R$ 20,00" />);
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByRole("status", { name: "Gerando QR code" })).toBeInTheDocument();
  });

  it("offers a retry when the code cannot be drawn and draws it on retry", async () => {
    vi.mocked(qrShape).mockRejectedValueOnce(new Error("chunk failed")).mockResolvedValueOnce(SHAPE);
    const user = userEvent.setup();
    render(<QrCode value="00020126pix" label={LABEL} />);

    await user.click(await screen.findByRole("button", { name: "Tentar de novo" }));

    expect(await screen.findByRole("img", { name: LABEL })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tentar de novo" })).toBeNull();
  });
});
