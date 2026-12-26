import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { qrShape } from "@/shared/ui/qr-shape";
import { QuickChargeModal } from "./quick-charge-modal";
import { useAppStore } from "@/store/app-store";
import type { Charge } from "@/settlements/domain/charge";
import { cancelCharge, confirmCharge, recordCharge } from "@/settlements/application/charge-someone";
import { generateSelfPixCode } from "@/settlements/application/pix-keys";
import { haptics } from "@/shared/device/haptics";
import type * as Qr from "@/shared/ui/qr-shape";

vi.mock("@/shared/ui/qr-shape", async (importOriginal) => ({
  ...(await importOriginal<typeof Qr>()),
  qrShape: vi.fn(() => Promise.resolve({ size: 21, path: "M0 0h7v1H0z" })),
}));

const toastError = vi.fn();
const toastSuccess = vi.fn();
vi.mock("@/shared/device/haptics", () => ({
  haptics: {
    success: vi.fn(),
    error: vi.fn(),
    selectionChanged: vi.fn(),
    tap: vi.fn(),
  },
}));

vi.mock("react-hot-toast", () => ({
  default: {
    error: (message: string) => toastError(message),
    success: (message: string) => toastSuccess(message),
  },
}));

vi.mock("@/settlements/application/charge-someone", () => ({
  cancelCharge: vi.fn(async () => {}),
  confirmCharge: vi.fn(async (chargeId: string) => ({
    id: chargeId,
    userId: "user-me",
    locked: false,
    amountCents: 2000,
    description: "Taxa",
    status: "received" as const,
    createdAt: "2026-09-06T12:00:00Z",
    confirmedAt: "2026-09-06T12:05:00Z",
  })),
  recordCharge: vi.fn(async (input: { id: string; amountCents: number; description: string | null }) => ({
    id: "charge-123",
    userId: "user-me",
    locked: false,
    amountCents: input.amountCents,
    description: input.description,
    status: "pending" as const,
    createdAt: "2026-09-06T12:00:00Z",
    confirmedAt: null,
  })),
}));


vi.mock("@/settlements/application/pix-keys", () => ({
  generateSelfPixCode: vi.fn(),
}));



describe("QuickChargeModal", () => {
  beforeEach(() => {
    useAppStore.getState().reset();
    vi.clearAllMocks();
    vi.mocked(generateSelfPixCode).mockResolvedValue("00020126580014br.gov.bcb.pix");
  });

  it("does not render when open is false", () => {
    render(<QuickChargeModal anchor={null} open={false} onClose={vi.fn()} />);
    expect(screen.queryByRole("heading", { name: "Cobrar rápido" })).not.toBeInTheDocument();
  });


  it("generates QR code and upserts recorded charge into store", async () => {
    render(<QuickChargeModal anchor={null} open={true} onClose={vi.fn()} />);

    const descInput = screen.getByPlaceholderText("Descrição (opcional)");
    fireEvent.change(descInput, { target: { value: "Ingresso" } });

    const quickAddButton = screen.getByRole("button", { name: "Adicionar R$20" });
    fireEvent.click(quickAddButton);

    const generateButton = screen.getByRole("button", { name: "Gerar QR" });
    fireEvent.click(generateButton);

    await waitFor(() => {
      expect(recordCharge).toHaveBeenCalledWith({
        id: expect.any(String),
        amountCents: 2000,
        description: "Ingresso",
      });
    });

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Copiar código" })).toBeInTheDocument();
    });

    const storeCharges = useAppStore.getState().vendorCharges;
    expect(storeCharges).toHaveLength(1);
    expect(storeCharges[0].id).toBe("charge-123");
    expect(storeCharges[0].status).toBe("pending");
  });

  it("never charges an amount other than the one typed", async () => {
    const user = userEvent.setup();
    render(<QuickChargeModal anchor={null} open onClose={vi.fn()} />);
    const amount = screen.getByRole("textbox", { name: "Valor da cobrança" });

    await user.type(amount, "7,831.13");
    expect(amount).toHaveValue("7,831.13");
    await user.click(screen.getByRole("button", { name: "Gerar QR" }));

    expect(generateSelfPixCode).not.toHaveBeenCalled();
    expect(recordCharge).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Escreva assim: 10,50. O máximo é R$ 999.999,99.");

    await user.clear(amount);
    await user.type(amount, "7.831,13");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Gerar QR" }));

    await waitFor(() => expect(recordCharge).toHaveBeenCalledOnce());
    expect(vi.mocked(recordCharge).mock.calls[0][0].amountCents).toBe(783113);
  });

  it("keeps the QR hidden until it records, and retries a failed record under the same charge id", async () => {
    const insert = Promise.withResolvers<Charge>();
    vi.mocked(recordCharge).mockImplementationOnce(() => insert.promise);
    render(<QuickChargeModal anchor={null} open={true} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Adicionar R$20" }));

    fireEvent.click(screen.getByRole("button", { name: "Gerar QR" }));
    expect(await screen.findByText("Registrando cobrança…")).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: /QR Pix/ })).not.toBeInTheDocument();
    expect(qrShape).not.toHaveBeenCalled();

    insert.reject(new Error("offline"));

    expect(await screen.findByRole("alert")).toHaveTextContent("Não deu para registrar a cobrança.");
    expect(screen.queryByRole("img", { name: /QR Pix/ })).not.toBeInTheDocument();
    expect(qrShape).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Copiar código" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Compartilhar" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByRole("img", { name: /QR Pix/ })).toBeInTheDocument();
    expect(recordCharge).toHaveBeenCalledTimes(2);
    const [[firstAttempt], [retryAttempt]] = vi.mocked(recordCharge).mock.calls;
    expect(retryAttempt).toEqual(firstAttempt);
    expect(useAppStore.getState().vendorCharges).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Alterar valor" }));
    fireEvent.click(screen.getByRole("button", { name: "Gerar QR" }));
    await waitFor(() => expect(recordCharge).toHaveBeenCalledTimes(3));
    expect(vi.mocked(recordCharge).mock.calls[2][0].id).not.toBe(firstAttempt.id);
  });

  it("resets the form on reopening without forgetting the failed charge id", async () => {
    vi.mocked(recordCharge).mockRejectedValueOnce(new Error("offline"));
    const onClose = vi.fn();
    const view = render(<QuickChargeModal anchor={null} open onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Adicionar R$20" }));
    fireEvent.click(screen.getByRole("button", { name: "Gerar QR" }));
    await screen.findByRole("alert");

    view.rerender(<QuickChargeModal anchor={null} open={false} onClose={onClose} />);
    view.rerender(<QuickChargeModal anchor={null} open onClose={onClose} />);

    const generateButton = screen.getByRole("button", { name: "Gerar QR" });
    expect(generateButton).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Adicionar R$20" }));
    fireEvent.click(generateButton);

    expect(await screen.findByRole("img", { name: /QR Pix/ })).toBeInTheDocument();
    expect(recordCharge).toHaveBeenCalledTimes(2);
    const [[firstAttempt], [retryAttempt]] = vi.mocked(recordCharge).mock.calls;
    expect(retryAttempt).toEqual(firstAttempt);
  });

  it("draws the Pix code once the QR phase mounts", async () => {
    render(<QuickChargeModal anchor={null} open={true} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Adicionar R$20" }));
    fireEvent.click(screen.getByRole("button", { name: "Gerar QR" }));

    await waitFor(() => {
      expect(qrShape).toHaveBeenCalledWith("00020126580014br.gov.bcb.pix");
    });
  });

  it("confirms charge, upserts it into the store and reports the confirmation once", async () => {
    const onConfirmed = vi.fn();
    render(
      <QuickChargeModal
        anchor={null}
        open={true}
        onClose={vi.fn()}
        onChargeConfirmed={onConfirmed}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Adicionar R$20" }));
    fireEvent.click(screen.getByRole("button", { name: "Gerar QR" }));

    await waitFor(() => {
      expect(screen.getByText(/Já recebi/i)).toBeInTheDocument();
    });
    expect(onConfirmed).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText(/Já recebi/i));

    await waitFor(() => {
      expect(confirmCharge).toHaveBeenCalledWith("charge-123");
    });

    const storeCharges = useAppStore.getState().vendorCharges;
    expect(storeCharges[0].status).toBe("received");
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("button", { name: "Fechar" }));
    expect(onConfirmed).toHaveBeenCalledOnce();
  });
  it("does not insert when the modal closes before Pix generation resolves", async () => {
    const { promise: codePromise, resolve: resolveCode } = Promise.withResolvers<string>();
    vi.mocked(generateSelfPixCode).mockImplementationOnce(() => codePromise);

    const view = render(<QuickChargeModal anchor={null} open={true} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Adicionar R$20" }));
    fireEvent.click(screen.getByRole("button", { name: "Gerar QR" }));
    await waitFor(() => expect(generateSelfPixCode).toHaveBeenCalledTimes(1));

    view.rerender(<QuickChargeModal anchor={null} open={false} onClose={vi.fn()} />);
    resolveCode("00020126580014br.gov.bcb.pix");

    await waitFor(() => expect(recordCharge).not.toHaveBeenCalled());
  });
  it("does not insert when the component unmounts before Pix generation resolves", async () => {
    const { promise: codePromise, resolve: resolveCode } = Promise.withResolvers<string>();
    vi.mocked(generateSelfPixCode).mockImplementationOnce(() => codePromise);

    const view = render(<QuickChargeModal anchor={null} open={true} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Adicionar R$20" }));
    fireEvent.click(screen.getByRole("button", { name: "Gerar QR" }));
    await waitFor(() => expect(generateSelfPixCode).toHaveBeenCalledTimes(1));

    view.unmount();
    resolveCode("00020126580014br.gov.bcb.pix");

    await waitFor(() => expect(recordCharge).not.toHaveBeenCalled());
  });

  it("cancels an insert that resolves after modal close", async () => {
    const insert = Promise.withResolvers<{
      id: string;
      userId: string;
      locked: false;
      amountCents: number;
      description: string | null;
      status: "pending";
      createdAt: string;
      confirmedAt: null;
    }>();
    vi.mocked(recordCharge).mockImplementationOnce(() => insert.promise);

    const view = render(<QuickChargeModal anchor={null} open={true} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Adicionar R$20" }));
    fireEvent.click(screen.getByRole("button", { name: "Gerar QR" }));
    await waitFor(() => expect(recordCharge).toHaveBeenCalledTimes(1));

    view.rerender(<QuickChargeModal anchor={null} open={false} onClose={vi.fn()} />);
    insert.resolve({
      id: "charge-late",
      userId: "user-me",
      locked: false,
      amountCents: 2000,
      description: null,
      status: "pending",
      createdAt: "2026-09-06T12:00:00Z",
      confirmedAt: null,
    });

    await waitFor(() =>
      expect(cancelCharge).toHaveBeenCalledWith("charge-late"),
    );
  });

  it("cancels a deferred insert when the user changes the amount", async () => {
    const insert = Promise.withResolvers<{
      id: string;
      userId: string;
      locked: false;
      amountCents: number;
      description: string | null;
      status: "pending";
      createdAt: string;
      confirmedAt: null;
    }>();
    vi.mocked(recordCharge).mockImplementationOnce(() => insert.promise);

    render(<QuickChargeModal anchor={null} open={true} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Adicionar R$20" }));
    fireEvent.click(screen.getByRole("button", { name: "Gerar QR" }));
    await waitFor(() => expect(recordCharge).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("button", { name: "Alterar valor" }));
    insert.resolve({
      id: "charge-changed",
      userId: "user-me",
      locked: false,
      amountCents: 2000,
      description: null,
      status: "pending",
      createdAt: "2026-09-06T12:00:00Z",
      confirmedAt: null,
    });

    await waitFor(() =>
      expect(cancelCharge).toHaveBeenCalledWith("charge-changed"),
    );
  });

  it("shows a visible error when deferred cancellation fails", async () => {
    const insert = Promise.withResolvers<{
      id: string;
      userId: string;
      locked: false;
      amountCents: number;
      description: string | null;
      status: "pending";
      createdAt: string;
      confirmedAt: null;
    }>();
    vi.mocked(recordCharge).mockImplementationOnce(() => insert.promise);
    vi.mocked(cancelCharge).mockRejectedValueOnce(new Error("falha"));

    render(<QuickChargeModal anchor={null} open={true} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Adicionar R$20" }));
    fireEvent.click(screen.getByRole("button", { name: "Gerar QR" }));
    await waitFor(() => expect(recordCharge).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("button", { name: "Alterar valor" }));
    insert.resolve({
      id: "charge-failed-cancel",
      userId: "user-me",
      locked: false,
      amountCents: 2000,
      description: null,
      status: "pending",
      createdAt: "2026-09-06T12:00:00Z",
      confirmedAt: null,
    });

    expect(
      await screen.findByText("Não foi possível cancelar a cobrança. Tente novamente."),
    ).toBeInTheDocument();
  });

  it("enables confirmation only after the exact insert and does not duplicate it", async () => {
    const insert = Promise.withResolvers<{
      id: string;
      userId: string;
      locked: false;
      amountCents: number;
      description: string | null;
      status: "pending";
      createdAt: string;
      confirmedAt: null;
    }>();
    vi.mocked(recordCharge).mockImplementationOnce(() => insert.promise);

    render(<QuickChargeModal anchor={null} open={true} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Adicionar R$20" }));
    fireEvent.click(screen.getByRole("button", { name: "Gerar QR" }));
    await waitFor(() => expect(recordCharge).toHaveBeenCalledTimes(1));
    const confirmButton = screen.getByRole("button", { name: "Já recebi" });
    expect(confirmButton).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(confirmButton);
    expect(confirmCharge).not.toHaveBeenCalled();

    insert.resolve({
      id: "charge-confirm",
      userId: "user-me",
      locked: false,
      amountCents: 2000,
      description: null,
      status: "pending",
      createdAt: "2026-09-06T12:00:00Z",
      confirmedAt: null,
    });

    await waitFor(() => {
      expect(confirmButton).toBeEnabled();
      expect(confirmButton).not.toHaveAttribute("aria-disabled", "true");
    });
    fireEvent.click(confirmButton);

    await waitFor(() => expect(confirmCharge).toHaveBeenCalledWith("charge-confirm"));
    expect(recordCharge).toHaveBeenCalledTimes(1);
  });
  it("allows retrying confirmation after a failed request", async () => {
    vi.mocked(confirmCharge).mockRejectedValueOnce(new Error("offline"));

    const onConfirmed = vi.fn();
    render(<QuickChargeModal anchor={null} open={true} onClose={vi.fn()} onChargeConfirmed={onConfirmed} />);
    fireEvent.click(screen.getByRole("button", { name: "Adicionar R$20" }));
    fireEvent.click(screen.getByRole("button", { name: "Gerar QR" }));
    await waitFor(() => expect(screen.getByText(/Já recebi/i)).toBeInTheDocument());

    fireEvent.click(screen.getByText(/Já recebi/i));
    await waitFor(() =>
      expect(confirmCharge).toHaveBeenCalledTimes(1),
    );
    await waitFor(() => expect(screen.getByText(/Já recebi/i)).toBeInTheDocument());
    expect(onConfirmed).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText(/Já recebi/i));
    await waitFor(() =>
      expect(confirmCharge).toHaveBeenCalledTimes(2),
    );
    expect(useAppStore.getState().vendorCharges[0].status).toBe("received");
    expect(onConfirmed).toHaveBeenCalledOnce();
  });

  it("falls back to a selectable code and keeps copy enabled when the clipboard rejects", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("Clipboard blocked"));
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    render(<QuickChargeModal anchor={null} open={true} onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Adicionar R$20" }));
    fireEvent.click(screen.getByRole("button", { name: "Gerar QR" }));

    const copyButton = await waitFor(() => {
      const button = screen.getByRole("button", { name: "Copiar código" });
      expect(button).toBeEnabled();
      return button;
    });

    fireEvent.click(copyButton);

    await waitFor(() => {
      expect(toastError).toHaveBeenCalledWith(
        "Não foi possível copiar. Use o código abaixo para copiar manualmente.",
      );
    });
    expect(haptics.error).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("textbox", { name: "Código Pix copia e cola" })).toHaveValue(
      "00020126580014br.gov.bcb.pix",
    );
    expect(copyButton).toBeEnabled();
  });

  it("copies the code with success haptic when the clipboard resolves", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    render(<QuickChargeModal anchor={null} open={true} onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Adicionar R$20" }));
    fireEvent.click(screen.getByRole("button", { name: "Gerar QR" }));

    const copyButton = await waitFor(() => {
      const button = screen.getByRole("button", { name: "Copiar código" });
      expect(button).toBeEnabled();
      return button;
    });

    fireEvent.click(copyButton);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith("00020126580014br.gov.bcb.pix");
    });
    expect(haptics.success).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Copiado!")).toBeInTheDocument();
  });
});
