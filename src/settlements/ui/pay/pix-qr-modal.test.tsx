import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { useState } from "react";
import { RequestError } from "@/shared/kernel/request-error";
import type * as PixModule from "@/settlements/application/pix-keys";
import { PixRequestError } from "@/settlements/application/pix-keys";
import { qrShape } from "@/shared/ui/qr-shape";
import { haptics } from "@/shared/device/haptics";
import { PixQrModal } from "./pix-qr-modal";
import { formatBRL } from "@/shared/kernel/cents";
import { useAppStore } from "@/store/app-store";
import type { Me } from "@/people/domain/person";
import type * as QrModule from "@/shared/ui/qr-shape";

vi.mock("@/shared/ui/qr-shape", async (importOriginal) => ({
  ...(await importOriginal<typeof QrModule>()),
  qrShape: vi.fn(() => Promise.resolve({ size: 21, path: "M0 0h7v1H0z" })),
}));

const mocks = vi.hoisted(() => ({ generatePixCode: vi.fn() }));

vi.mock("@/settlements/application/pix-keys", async (importOriginal) => ({
  ...(await importOriginal<typeof PixModule>()),
  generatePixCode: mocks.generatePixCode,
}));


vi.mock("@/shared/device/haptics", () => ({
  haptics: {
    tap: vi.fn(),
    impact: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    selectionChanged: vi.fn(),
  },
}));

const toastDefault = vi.fn();
const toastError = vi.fn();
const toastSuccess = vi.fn();
vi.mock("react-hot-toast", () => ({
  default: Object.assign((message: string) => toastDefault(message), {
    error: (message: string) => toastError(message),
    success: (message: string) => toastSuccess(message),
  }),
}));

vi.mock("next/link", () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock("@/shared/ui/animated-checkmark", () => ({
  AnimatedCheckmark: () => null,
}));

vi.mock("@/shared/ui/celebration", () => ({
  Celebration: () => null,
  preloadCelebration: () => undefined,
}));


const storeMe: Me = {
  id: "user-me",
  handle: "me",
  name: "Me User",
  avatarUrl: null,
  isBot: false,
  email: "me@example.com",
  onboarded: true,
  notificationPreferences: {},
};

/** Seeds the store group the fetch-variant modal reads its live amount from. */
function seedLiveGroup(
  netMe: number,
  netCounterparty: number,
  extraBalances: { participantId: string; netCents: number }[] = [],
) {
  useAppStore.setState({
    me: storeMe,
    groups: {
      "group-456": {
        group: {
          id: "group-456",
          kind: "group",
          name: "Grupo Teste",
          creatorId: storeMe.id,
          dmUserA: null,
          dmUserB: null,
          ledgerVersion: 1,
          createdAt: "2026-01-01T00:00:00Z",
        },
        dmState: "normal",
        dmCounterparty: null,
        members: [],
        balances: [
          { kind: "user", participantId: storeMe.id, netCents: netMe },
          { kind: "user", participantId: "user-123", netCents: netCounterparty },
          ...extraBalances.map((row) => ({ kind: "user" as const, ...row })),
        ],
        guests: [],
        settlements: [],
        recentExpenses: [],
        expenseCount: 0,
        lastEventId: 0,
        unreadCount: 0,
        lastMessage: null,
        lastActivityAt: "2026-01-02T00:00:00Z",
        pairwiseEdges: [],
        archivedAt: null,
        formerGuests: [],
        formerMembers: [],
        financialHistorySharedAt: null,
      },
    },
    groupOrder: ["group-456"],
  });
}

const defaultProps = {
  open: true,
  onClose: vi.fn(),
  recipientName: "Bob Santos",
  counterpartyId: "user-123",
  recipientUserId: "user-123",
  groupId: "group-456",
  onMarkPaid: vi.fn(),
  mode: "pay" as const,
};


beforeEach(() => {
  vi.clearAllMocks();
  mocks.generatePixCode.mockReset();
  mocks.generatePixCode.mockResolvedValue("pix-payload");
  useAppStore.getState().reset();
  seedLiveGroup(-10000, 10000);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function readyButton(name: RegExp) {
  return waitFor(() => {
    const button = screen.getByRole("button", { name });
    expect(button).toBeEnabled();
    return button;
  });
}

describe("PixQrModal", () => {

  it("shows the recipient missing-key card with an out-of-band register CTA", async () => {
    const onMarkPaid = vi.fn().mockResolvedValue(undefined);
    mocks.generatePixCode.mockRejectedValue(
      new PixRequestError(404, "Destinatário sem chave Pix configurada"),
    );

    render(<PixQrModal {...defaultProps} onMarkPaid={onMarkPaid} />);

    await waitFor(() => {
      expect(
        screen.getByText(/Bob Santos ainda não liberou a chave Pix neste grupo/),
      ).toBeInTheDocument();
    });
    expect(
      screen.queryByRole("button", { name: /Copiar código Pix/i }),
    ).not.toBeInTheDocument();

    const registerButton = screen.getByRole("button", {
      name: "Registrar pagamento",
    });
    expect(registerButton).toBeEnabled();
    fireEvent.click(registerButton);
    await waitFor(() => {
      expect(onMarkPaid).toHaveBeenCalledWith(10000, expect.any(String));
    });
  });

  it("shows the generation error card with retry on a transport failure", async () => {
    mocks.generatePixCode.mockRejectedValue(new RequestError("network"));

    render(<PixQrModal {...defaultProps} />);

    await waitFor(() => {
      expect(
        screen.getByText("Não foi possível gerar o QR code"),
      ).toBeInTheDocument();
    });
    expect(
      screen.getByText("Sem conexão? Confira a internet e tente de novo."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Tentar de novo/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Chave Pix não cadastrada/),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Copiar código Pix/i }),
    ).not.toBeInTheDocument();
  });

  it("retries the generation immediately with the same amount after a failure", async () => {
    mocks.generatePixCode.mockRejectedValueOnce(
      new PixRequestError(500, "Erro ao processar chave Pix do destinatário"),
    );
    mocks.generatePixCode.mockResolvedValue("fetched-br-code");

    render(<PixQrModal {...defaultProps} />);

    await waitFor(() => {
      expect(
        screen.getByText("Não foi possível gerar o QR code"),
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Tentar de novo/i }));

    // Pay mode keeps the canvas behind the disclosure, so readiness shows up
    // as an enabled copy button carrying the fresh code.
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /Copiar código Pix/i }),
      ).toBeEnabled();
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Mostrar QR code" }),
    );
    await waitFor(() => {
      expect(qrShape).toHaveBeenCalledWith("fetched-br-code");
    }, { timeout: 3000 });
    expect(mocks.generatePixCode).toHaveBeenCalledTimes(2);
    expect(mocks.generatePixCode).toHaveBeenNthCalledWith(2, {
      recipientUserId: "user-123",
      amountCents: 10000,
      groupId: "group-456",
      signal: expect.any(AbortSignal),
    });
  });

  it("shows the owner missing-key card with a profile link", async () => {
    mocks.generatePixCode.mockRejectedValue(
      new PixRequestError(404, "Voce nao tem chave Pix configurada"),
    );

    render(<PixQrModal {...defaultProps} />);

    await waitFor(() => {
      expect(screen.getByRole("link", { name: "Cadastrar chave Pix" })).toHaveAttribute("href", "/app/profile");
    });
  });

  it("reveals the selectable code when the clipboard rejects and recovers on retry", async () => {
    const writeText = vi
      .fn()
      .mockRejectedValueOnce(new Error("Clipboard blocked"))
      .mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    mocks.generatePixCode.mockResolvedValue("br-code-for-10000");

    render(<PixQrModal {...defaultProps} />);

    const copyButton = await waitFor(() => {
      const button = screen.getByRole("button", { name: /Copiar código Pix/i });
      expect(button).toBeEnabled();
      return button;
    });

    await act(async () => {
      copyButton.click();
    });

    await waitFor(() => {
      expect(toastError).toHaveBeenCalledWith(
        "Não foi possível copiar. Use o código abaixo para copiar manualmente.",
      );
    });
    expect(haptics.error).toHaveBeenCalledTimes(1);
    expect(screen.getByText("br-code-for-10000")).toBeInTheDocument();
    expect(copyButton).toBeEnabled();

    await act(async () => {
      copyButton.click();
    });

    await waitFor(() => {
      expect(writeText).toHaveBeenLastCalledWith("br-code-for-10000");
    });
    expect(haptics.success).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Copiado!")).toBeInTheDocument();
    expect(screen.queryByText("br-code-for-10000")).not.toBeInTheDocument();
  });

  it("records the full payment when Já paguei is pressed", async () => {
    const onMarkPaid = vi.fn().mockResolvedValue(undefined);
    render(<PixQrModal {...defaultProps} onMarkPaid={onMarkPaid} />);

    fireEvent.click(await readyButton(/Já paguei/i));

    await waitFor(() => {
      expect(onMarkPaid).toHaveBeenCalledWith(10000, expect.any(String));
    });
  });

  it("rotates the operation id only when the fold terminally rejected the payment", async () => {
    const onMarkPaid = vi.fn()
      .mockRejectedValueOnce(new RequestError("network"))
      .mockRejectedValueOnce(new RequestError("fact_rejected"))
      .mockResolvedValueOnce(undefined);
    render(<PixQrModal {...defaultProps} onMarkPaid={onMarkPaid} />);

    fireEvent.click(await readyButton(/Já paguei/i));
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    fireEvent.click(await readyButton(/Já paguei/i));
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(2));
    fireEvent.click(await readyButton(/Já paguei/i));
    await waitFor(() => expect(onMarkPaid).toHaveBeenCalledTimes(3));

    const [[, first], [, uncertainRetry], [, rejectedRetry]] = onMarkPaid.mock.calls;
    expect(uncertainRetry).toBe(first);
    expect(rejectedRetry).not.toBe(first);
  });

  it("pays a partial amount chosen through the half chip", async () => {
    const onMarkPaid = vi.fn().mockResolvedValue(undefined);
    render(
      <PixQrModal {...defaultProps} onMarkPaid={onMarkPaid} />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Metade/i }));
    expect(screen.getByRole("slider")).toHaveAttribute("aria-valuetext", formatBRL(5000));

    fireEvent.click(await readyButton(/Paguei/i));

    await waitFor(() => {
      expect(onMarkPaid).toHaveBeenCalledWith(5000, expect.any(String));
    });
  });

  it("shows the success state and completes the settlement on close", async () => {
    const onClose = vi.fn();
    const onSettlementComplete = vi.fn();
    const onMarkPaid = vi.fn().mockResolvedValue(undefined);
    render(
      <PixQrModal
        {...defaultProps}
        onClose={onClose}
        onSettlementComplete={onSettlementComplete}
        onMarkPaid={onMarkPaid}
      />,
    );

    fireEvent.click(await readyButton(/Já paguei/i));

    await waitFor(() => {
      expect(screen.getByRole("dialog", { name: "Pagamento registrado" })).toBeInTheDocument();
    });
    expect(screen.getByText("R$ 100,00")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Fechar/i }));

    expect(onSettlementComplete).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps the modal open with a toast when marking paid fails", async () => {
    const onMarkPaid = vi.fn().mockRejectedValue(new RequestError("network"));
    render(<PixQrModal {...defaultProps} onMarkPaid={onMarkPaid} />);

    fireEvent.click(await readyButton(/Já paguei/i));

    await waitFor(() => {
      expect(toastError).toHaveBeenCalledWith(expect.any(String));
    });
    expect(screen.queryByRole("dialog", { name: "Pagamento registrado" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Já paguei/i })).toBeEnabled();
  });

  it("asks for receipt confirmation in collect mode", async () => {
    seedLiveGroup(10000, -10000);
    render(<PixQrModal {...defaultProps} mode="collect" />);

    expect(await readyButton(/Já recebi/i)).toBeEnabled();
  });

  it("snaps slider to round amount and triggers haptic tick", () => {
    seedLiveGroup(-50000, 50000);
    render(<PixQrModal {...defaultProps} />);

    const slider = screen.getByRole("slider", { name: /Valor do pagamento/i }) as HTMLInputElement;

    fireEvent.change(slider, { target: { value: "5100" } });
    expect(screen.getByText("R$ 50,00")).toBeInTheDocument();
    expect(haptics.selectionChanged).toHaveBeenCalled();
  });

  it("handles exact 1-centavo slider values and keyboard navigation without snapback", () => {
    seedLiveGroup(-12154, 12154);
    render(<PixQrModal {...defaultProps} />);

    const slider = screen.getByRole("slider", { name: /Valor do pagamento/i }) as HTMLInputElement;
    expect(slider).toHaveAttribute("step", "1");
    expect(slider.value).toBe("12154");
    expect(slider).toHaveAttribute("aria-valuetext", formatBRL(12154));

    // ArrowLeft from max moves to 12153 without snapping
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    expect(slider.value).toBe("12153");
    expect(slider).toHaveAttribute("aria-valuetext", formatBRL(12153));
    expect(screen.getByRole("button", { name: `Editar valor, ${formatBRL(12153)}` })).toBeInTheDocument();

    // End returns to 12154
    fireEvent.keyDown(slider, { key: "End" });
    expect(slider.value).toBe("12154");
    expect(slider).toHaveAttribute("aria-valuetext", formatBRL(12154));
    expect(screen.getByRole("button", { name: `Editar valor, ${formatBRL(12154)}` })).toBeInTheDocument();

    // Home jumps to sliderMin (100)
    fireEvent.keyDown(slider, { key: "Home" });
    expect(slider.value).toBe("100");
    expect(slider).toHaveAttribute("aria-valuetext", formatBRL(100));

    // Page keys move a tenth of the range: (12154 - 100) / 10 = 1205
    fireEvent.keyDown(slider, { key: "PageUp" });
    expect(slider.value).toBe("1305");
    expect(slider).toHaveAttribute("aria-valuetext", formatBRL(1305));

    fireEvent.keyDown(slider, { key: "PageDown" });
    expect(slider.value).toBe("100");
    expect(slider).toHaveAttribute("aria-valuetext", formatBRL(100));
  });


  it("hides the Metade pill for totals under R$ 2,00", () => {
    seedLiveGroup(-150, 150);
    render(<PixQrModal {...defaultProps} />);

    expect(screen.queryByRole("button", { name: /Metade/ })).not.toBeInTheDocument();
  });

  it("triggers haptics.success on copy", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });

    render(<PixQrModal {...defaultProps} />);

    const copyButton = await waitFor(() => {
      const button = screen.getByRole("button", { name: /Copiar código Pix/i });
      expect(button).toBeEnabled();
      return button;
    });
    await act(async () => {
      copyButton.click();
    });

    await waitFor(() => {
      expect(haptics.success).toHaveBeenCalledTimes(1);
    });

  });
  it("Escape key calls onClose", () => {
    const onClose = vi.fn();
    render(<PixQrModal {...defaultProps} onClose={onClose} />);

    fireEvent.keyDown(document.body, { key: "Escape", code: "Escape" });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("has role=dialog", () => {
    render(<PixQrModal {...defaultProps} />);

    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeInTheDocument();
  });

  it("focus returns to trigger on close", async () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>Abrir</button>
          <PixQrModal
            {...defaultProps}
            open={open}
            onClose={() => setOpen(false)}
          />
        </>
      );
    }

    const { getByText } = render(<Harness />);
    const triggerButton = getByText("Abrir") as HTMLButtonElement;
    triggerButton.focus();
    act(() => { triggerButton.click(); });

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeInTheDocument();
    });

    fireEvent.keyDown(document.body, { key: "Escape", code: "Escape" });

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    expect(document.activeElement).toBe(triggerButton);
  });

  it("calls generatePixCode with the initial amount after the debounce elapses", async () => {
    mocks.generatePixCode.mockResolvedValue("fetched-br-code");

    render(<PixQrModal {...defaultProps} />);

    expect(mocks.generatePixCode).not.toHaveBeenCalled();

    await waitFor(
      () => {
        expect(mocks.generatePixCode).toHaveBeenCalledWith({
          recipientUserId: "user-123",
          amountCents: 10000,
          groupId: "group-456",
          signal: expect.any(AbortSignal),
        });
      },
      { timeout: 1000 },
    );
  });

  it("calls generatePixCode with the partial amount when the slider moves before the debounce completes", async () => {
    mocks.generatePixCode.mockResolvedValue("fetched-br-code");

    render(<PixQrModal {...defaultProps} />);

    const slider = screen.getByRole("slider", { name: /Valor do pagamento/i }) as HTMLInputElement;
    fireEvent.change(slider, { target: { value: "5000" } });

    expect(mocks.generatePixCode).not.toHaveBeenCalled();

    await waitFor(
      () => {
        expect(mocks.generatePixCode).toHaveBeenCalledWith({
          recipientUserId: "user-123",
          amountCents: 5000,
          groupId: "group-456",
          signal: expect.any(AbortSignal),
        });
        expect(mocks.generatePixCode).toHaveBeenCalledTimes(1);
      },
      { timeout: 1000 },
    );
  });

  it("never offers a payload generated for a different amount", async () => {
    const writeText = vi.fn();
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    mocks.generatePixCode.mockResolvedValue("br-code-for-10000");

    render(<PixQrModal {...defaultProps} />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Copiar código Pix/i })).toBeEnabled();
    });

    vi.mocked(qrShape).mockClear();
    fireEvent.click(screen.getByRole("button", { name: /Metade/i }));

    expect(screen.queryByRole("button", { name: /Copiar código Pix/i })).not.toBeInTheDocument();
    expect(qrShape).not.toHaveBeenCalledWith("br-code-for-10000");
  });

  it("keeps the payload after a failed settlement attempt", async () => {
    const onMarkPaid = vi.fn().mockRejectedValue(new RequestError("network"));
    mocks.generatePixCode.mockResolvedValue("br-code-for-10000");

    render(<PixQrModal {...defaultProps} onMarkPaid={onMarkPaid} />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Copiar código Pix/i })).toBeEnabled();
    });

    fireEvent.click(screen.getByRole("button", { name: /Já paguei/i }));

    await waitFor(() => {
      expect(onMarkPaid).toHaveBeenCalled();
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Copiar código Pix/i })).toBeEnabled();
    });
    expect(
      screen.queryByText(/Não foi possível gerar o QR code/),
    ).not.toBeInTheDocument();
  });

  it("refetches and repaints the QR when the amount changes", async () => {
    const codeFor = ({ amountCents }: { amountCents: number }) =>
      Promise.resolve(`br-code-${amountCents}`);
    mocks.generatePixCode.mockImplementation(codeFor);

    render(<PixQrModal {...defaultProps} />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Mostrar QR code" })).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: /Copiar código Pix/i }),
      ).toBeEnabled();
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Mostrar QR code" }),
    );
    await waitFor(() => {
      expect(qrShape).toHaveBeenCalledWith("br-code-10000");
    }, { timeout: 3000 });

    fireEvent.click(screen.getByRole("button", { name: /Metade/i }));
    await waitFor(() => {
      expect(qrShape).toHaveBeenCalledWith("br-code-5000");
    }, { timeout: 4000 });

    vi.mocked(qrShape).mockClear();
    fireEvent.click(screen.getByRole("button", { name: /Tudo/i }));

    await waitFor(() => {
      expect(qrShape).toHaveBeenCalledWith("br-code-10000");
    }, { timeout: 4000 });
  });
  it("renders a visible close button while idle and dismissible", () => {
    render(<PixQrModal {...defaultProps} />);

    expect(screen.getByRole("button", { name: /fechar|close/i })).toBeInTheDocument();
  });

  it("hides the close button and shows Registrando… while settling", async () => {
    const pending = Promise.withResolvers<void>();
    const onMarkPaid = vi.fn(() => pending.promise);
    render(<PixQrModal {...defaultProps} onMarkPaid={onMarkPaid} />);

    fireEvent.click(await readyButton(/Já paguei/i));

    await waitFor(() => {
      expect(screen.getByText("Registrando…")).toBeInTheDocument();
    });

    expect(screen.queryByRole("button", { name: /fechar|close/i })).not.toBeInTheDocument();
  });

  it("hides the modal close button in success state and fires onClose on Fechar", async () => {
    const onClose = vi.fn();
    const onMarkPaid = vi.fn().mockResolvedValue(undefined);
    render(
      <PixQrModal
        {...defaultProps}
        onClose={onClose}
        onMarkPaid={onMarkPaid}
      />,
    );

    fireEvent.click(await readyButton(/Já paguei/i));

    await waitFor(() => {
      expect(screen.getByRole("dialog", { name: "Pagamento registrado" })).toBeInTheDocument();
    });

    const fecharButton = screen.getByRole("button", { name: "Fechar" });
    expect(fecharButton).toBeInTheDocument();
    fireEvent.click(fecharButton);

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("renders amount chips enabled with aria-pressed reflecting selection", () => {
    seedLiveGroup(-10000, 10000);
    render(<PixQrModal {...defaultProps} />);

    const tudoBtn = screen.getByRole("button", { name: "Tudo" });
    const metadeBtn = screen.getByRole("button", { name: "Metade" });

    expect(tudoBtn).not.toBeDisabled();
    expect(tudoBtn).toHaveAttribute("aria-pressed", "true");
    expect(metadeBtn).not.toBeDisabled();
    expect(metadeBtn).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(metadeBtn);

    expect(tudoBtn).toHaveAttribute("aria-pressed", "false");
    expect(metadeBtn).toHaveAttribute("aria-pressed", "true");
    expect(tudoBtn).not.toBeDisabled();
    expect(metadeBtn).not.toBeDisabled();
  });

  it("collapses the pay QR behind a disclosure until it is expanded", async () => {
    render(<PixQrModal {...defaultProps} />);

    const disclosure = await waitFor(() => {
      const button = screen.getByRole("button", { name: "Mostrar QR code" });
      expect(button).toHaveAttribute("aria-expanded", "false");
      return button;
    });
    expect(disclosure).toHaveAttribute("aria-controls", "pix-qr-region");
    expect(qrShape).not.toHaveBeenCalled();
  });

  it("paints the QR on disclosure expand without generating a new code", async () => {
    mocks.generatePixCode.mockResolvedValue("br-code-10000");
    render(<PixQrModal {...defaultProps} />);

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Mostrar QR code" }),
      ).toBeInTheDocument();
    });
    expect(mocks.generatePixCode).toHaveBeenCalledTimes(1);

    mocks.generatePixCode.mockClear();
    vi.mocked(qrShape).mockClear();

    fireEvent.click(
      screen.getByRole("button", { name: "Mostrar QR code" }),
    );

    await waitFor(() => {
      expect(qrShape).toHaveBeenCalledTimes(1);
    });
    expect(mocks.generatePixCode).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: /Ocultar QR code/ }),
    ).toHaveAttribute("aria-expanded", "true");
  });

  it("shows a QR skeleton until the Pix QR is drawn", async () => {
    mocks.generatePixCode.mockResolvedValue("br-code-10000");
    vi.mocked(qrShape).mockReturnValueOnce(new Promise<never>(() => {}));
    render(<PixQrModal {...defaultProps} />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Mostrar QR code" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Copiar código Pix/i })).toBeEnabled();
    });
    fireEvent.click(screen.getByRole("button", { name: "Mostrar QR code" }));

    expect(await screen.findByRole("status", { name: "Gerando QR code" })).toBeInTheDocument();
  });

  it("renders the collect QR without a disclosure", async () => {
    seedLiveGroup(10000, -10000);
    render(<PixQrModal {...defaultProps} mode="collect" />);

    await waitFor(() => {
      expect(qrShape).toHaveBeenCalledTimes(1);
    });
    expect(
      screen.queryByRole("button", { name: /Mostrar QR code/ }),
    ).not.toBeInTheDocument();
  });

  it("switches to the settled state when the counterparty settles while the modal is open", async () => {
    render(<PixQrModal {...defaultProps} />);

    expect(
      screen.getByRole("slider", { name: /Valor do pagamento/i }),
    ).toBeInTheDocument();

    act(() => {
      seedLiveGroup(0, 0);
    });

    await waitFor(() => {
      expect(screen.getByText("Tudo certo!")).toBeInTheDocument();
    });
    expect(screen.getByText(/Não há nada pendente com/)).toBeInTheDocument();
    expect(screen.queryByText(/já registrou/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Agora é/)).not.toBeInTheDocument();
    expect(screen.queryByRole("slider")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Já paguei/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Fechar" })).toBeEnabled();
    expect(haptics.success).toHaveBeenCalledTimes(1);
  });

  it("shows the same neutral copy in collect mode once the debt clears", async () => {
    render(<PixQrModal {...defaultProps} mode="collect" />);

    act(() => {
      seedLiveGroup(0, 0);
    });

    await waitFor(() => {
      expect(
        screen.getByText(/Não há nada pendente com/),
      ).toBeInTheDocument();
    });
    expect(screen.queryByText(/Agora é/)).not.toBeInTheDocument();
  });

  it("names the flipped debt when the balance reverses while open", async () => {
    render(<PixQrModal {...defaultProps} />);

    act(() => {
      seedLiveGroup(5000, -5000);
    });

    await waitFor(() => {
      expect(screen.getByText("Tudo certo!")).toBeInTheDocument();
    });
    expect(screen.getByText(/Não há nada pendente com/)).toBeInTheDocument();
    expect(screen.getByText(/Agora é/)).toBeInTheDocument();
    expect(screen.getByText(/quem te/)).toBeInTheDocument();
    expect(screen.getByText("R$ 50,00")).toBeInTheDocument();
  });

  it("mirrors the flipped-debt copy in collect mode", async () => {
    render(<PixQrModal {...defaultProps} mode="collect" />);

    act(() => {
      seedLiveGroup(-5000, 5000);
    });

    await waitFor(() => {
      expect(screen.getByText("Tudo certo!")).toBeInTheDocument();
    });
    expect(screen.getByText(/Agora é você quem deve/)).toBeInTheDocument();
    expect(screen.getByText("R$ 50,00")).toBeInTheDocument();
  });

  it("clamps the displayed amount while the live outstanding is lower and restores the choice when it grows", () => {
    render(<PixQrModal {...defaultProps} />);

    const slider = screen.getByRole("slider", { name: /Valor do pagamento/i }) as HTMLInputElement;
    expect(slider).toHaveAttribute("max", "10000");
    expect(slider).toHaveValue("10000");

    fireEvent.change(slider, { target: { value: "5000" } });
    expect(slider).toHaveValue("5000");

    act(() => {
      seedLiveGroup(-4000, 4000);
    });
    expect(slider).toHaveAttribute("max", "4000");
    expect(slider).toHaveValue("4000");

    act(() => {
      seedLiveGroup(-9000, 9000);
    });
    expect(slider).toHaveAttribute("max", "9000");
    expect(slider).toHaveValue("5000");
  });

  it("stays payable at the net cap when a reroute dissolves the pair edge", () => {
    // Minimized graph pairs user-d→user-123 150 and me→user-c 50: no edge
    // towards user-123 remains, but the RPC still accepts me paying them up
    // to min(50, 150), so the modal must not read as settled.
    seedLiveGroup(-50, 150, [
      { participantId: "user-c", netCents: 50 },
      { participantId: "user-d", netCents: -150 },
    ]);

    render(<PixQrModal {...defaultProps} />);

    expect(screen.queryByText("Tudo certo!")).not.toBeInTheDocument();
    const slider = screen.getByRole("slider", { name: /Valor do pagamento/i }) as HTMLInputElement;
    expect(slider).toHaveAttribute("max", "50");
    expect(slider).toHaveValue("50");
    expect(slider).toHaveAttribute("aria-valuetext", formatBRL(50));
    expect(
      screen.getByRole("button", { name: /Já paguei|Registrar pagamento/i }),
    ).toBeEnabled();
  });

  it("keeps the paying state while the user's own settlement is in flight", async () => {
    const pending = Promise.withResolvers<void>();
    const onMarkPaid = vi.fn(() => {
      seedLiveGroup(0, 0);
      return pending.promise;
    });
    render(<PixQrModal {...defaultProps} onMarkPaid={onMarkPaid} />);

    fireEvent.click(
      screen.getByRole("button", { name: /Já paguei|Registrar pagamento/i }),
    );

    await waitFor(() => {
      expect(screen.getByText("Registrando…")).toBeInTheDocument();
    });
    expect(screen.queryByText("Tudo certo!")).not.toBeInTheDocument();
    expect(screen.queryByText(/Não há nada pendente/)).not.toBeInTheDocument();
    expect(haptics.success).not.toHaveBeenCalled();

    await act(async () => {
      pending.resolve();
    });
  });

  it("restores the requested amount after a failed payment rolls back", async () => {
    const onClose = vi.fn();
    const onMarkPaid = vi.fn().mockImplementation(async () => {
      seedLiveGroup(0, 0);
      seedLiveGroup(-10000, 10000);
      throw new RequestError("network");
    });
    render(
      <PixQrModal {...defaultProps} onClose={onClose} onMarkPaid={onMarkPaid} />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: /Já paguei|Registrar pagamento/i }),
    );

    await waitFor(() => {
      expect(toastError).toHaveBeenCalledWith(expect.any(String));
    });
    const slider = screen.getByRole("slider", { name: /Valor do pagamento/i }) as HTMLInputElement;
    expect(slider).toHaveValue("10000");
    expect(slider).toHaveAttribute("max", "10000");
    expect(
      screen.getByRole("button", { name: /Já paguei|Registrar pagamento/i }),
    ).toBeEnabled();

    fireEvent.keyDown(document.body, { key: "Escape", code: "Escape" });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("toasts a neutral nudge when the ledger rejects the amount", async () => {
    const onMarkPaid = vi.fn().mockRejectedValue(new RequestError("amount_exceeds_debt"));
    render(<PixQrModal {...defaultProps} onMarkPaid={onMarkPaid} />);

    fireEvent.click(await readyButton(/Já paguei/i));

    await waitFor(() => {
      expect(toastDefault).toHaveBeenCalledWith("O valor mudou. Confira e tente de novo.");
    });
    expect(toastError).not.toHaveBeenCalled();
    expect(haptics.error).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /Já paguei/i })).toBeEnabled();
  });

  it("does not send an over-max amount and never surfaces the overpay RPC error", async () => {
    const onMarkPaid = vi.fn().mockRejectedValue(
      new RequestError("amount_exceeds_debt"),
    );
    mocks.generatePixCode.mockResolvedValue("br-code-10000");

    render(<PixQrModal {...defaultProps} onMarkPaid={onMarkPaid} />);

    const slider = screen.getByRole("slider", { name: /Valor do pagamento/i }) as HTMLInputElement;
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /Já paguei|Registrar pagamento/ }),
      ).toBeEnabled();
    });

    act(() => {
      seedLiveGroup(-4000, 4000);
    });
    expect(slider).toHaveValue("4000");

    fireEvent.click(
      screen.getByRole("button", { name: /Já paguei|Registrar pagamento/ }),
    );

    await waitFor(() => {
      expect(onMarkPaid).toHaveBeenCalledWith(4000, expect.any(String));
    });
    await waitFor(() => {
      expect(toastError).not.toHaveBeenCalled();
    });
    expect(haptics.error).not.toHaveBeenCalled();
  });

});
