import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { useState } from "react";
import { RequestError } from "@/shared/kernel/request-error";
import type * as PixModule from "@/settlements/application/pix-keys";
import { endLandedMemberPayments, sendMemberPayment } from "@/settlements/application/landed-payments";
import { PixRequestError } from "@/settlements/application/pix-keys";
import { qrShape } from "@/shared/ui/qr-shape";
import { haptics } from "@/shared/device/haptics";
import { startNewSession } from "@/shared/backend/session";
import { PixQrModal } from "./pix-qr-modal";
import { formatBRL } from "@/shared/kernel/cents";
import { useAppStore } from "@/store/app-store";
import type { Me } from "@/people/domain/person";
import type * as QrModule from "@/shared/ui/qr-shape";
import { ledgerWithPayment } from "@/test/landed-ledger";

vi.mock("@/shared/ui/qr-shape", async (importOriginal) => ({
  ...(await importOriginal<typeof QrModule>()),
  qrShape: vi.fn(() => Promise.resolve({ size: 21, path: "M0 0h7v1H0z" })),
}));

const mocks = vi.hoisted(() => ({ openPixCode: vi.fn() }));

vi.mock("@/settlements/application/pix-keys", async (importOriginal) => ({
  ...(await importOriginal<typeof PixModule>()),
  openPixCode: mocks.openPixCode,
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
  default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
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
    ledgerRead: { "group-456": { kind: "ready", lastSeq: 1 } },
  });
}

const codeFor = (amountCents: number) => `br-code-${amountCents}`;

const oneBill = { expenseId: "exp-1", cents: 4200, counted: [] };

const sendPayment = (amountCents: number, operationId: string, answer: Promise<void>) =>
  sendMemberPayment(
    { operationId, groupId: "group-456", fromId: storeMe.id, toUserId: "user-123", amountCents, allowOverpay: false },
    () => answer,
  );

const lostIds = new Set<string>();

function losePayment(amountCents: number, operationId: string) {
  lostIds.add(operationId);
  return sendPayment(amountCents, operationId, Promise.reject(new RequestError("network")));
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
  mocks.openPixCode.mockReset();
  mocks.openPixCode.mockResolvedValue(codeFor);
  useAppStore.getState().reset();
  seedLiveGroup(-10000, 10000);
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  // Unanswered payments outlive the dialog, so an answer ends the ones a test lost.
  for (const operationId of lostIds) await sendPayment(1, operationId, Promise.resolve());
  lostIds.clear();
});

/** Copies the code and waits until the button that replaces it accepts a tap. */
async function copyThenPaid() {
  fireEvent.click(await readyButton(/Copiar Pix/));
  return readyButton(/^Já paguei$/);
}

async function readyButton(name: RegExp) {
  return waitFor(() => {
    const button = screen.getByRole("button", { name });
    expect(button).toBeEnabled();
    return button;
  });
}

const tudo = (cents: number) => screen.getByRole("button", { name: `Tudo ${formatBRL(cents)}` });
const metade = (cents: number) => screen.getByRole("button", { name: `Metade ${formatBRL(cents)}` });

function stubClipboard(writeText = vi.fn().mockResolvedValue(undefined)) {
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  return writeText;
}

describe("PixQrModal", () => {
  it("copies the code first and only then asks whether it was paid", async () => {
    const writeText = stubClipboard();
    const onMarkPaid = vi.fn().mockResolvedValue(undefined);
    render(<PixQrModal {...defaultProps} onMarkPaid={onMarkPaid} />);

    expect(screen.queryByRole("button", { name: "Já paguei" })).not.toBeInTheDocument();
    fireEvent.click(await readyButton(/Copiar Pix/));

    expect(await screen.findByText(/Código copiado\. Pague no banco e volte aqui\./)).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith("br-code-10000");
    expect(useAppStore.getState().copiedPix).toEqual([
      { groupId: "group-456", counterpartyId: "user-123", cents: 10000, copiedAt: expect.any(String) },
    ]);
    // A double tap on copy lands where "Já paguei" just appeared.
    expect(screen.getByRole("button", { name: "Já paguei" })).toBeDisabled();

    fireEvent.click(await readyButton(/^Já paguei$/));
    await waitFor(() => expect(onMarkPaid).toHaveBeenCalledWith(10000, expect.any(String)));
  });

  it("goes back to copying when the amount changes after a copy", async () => {
    const writeText = stubClipboard();
    render(<PixQrModal {...defaultProps} />);
    await copyThenPaid();

    fireEvent.click(metade(5000));

    expect(screen.queryByText(/Código copiado/)).not.toBeInTheDocument();
    fireEvent.click(await readyButton(/Copiar Pix/));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith("br-code-5000"));
  });

  it("leaves no reminder when the payment is registered before the phone finishes copying", async () => {
    const copying = Promise.withResolvers<void>();
    const writeText = stubClipboard(vi.fn().mockReturnValue(copying.promise));
    const onMarkPaid = vi.fn().mockResolvedValue(undefined);
    render(<PixQrModal {...defaultProps} onMarkPaid={onMarkPaid} />);

    fireEvent.click(await readyButton(/Copiar Pix/));
    expect(writeText).toHaveBeenCalledTimes(1);
    fireEvent.click(await readyButton(/Já paguei de outro jeito/));
    expect(await screen.findByRole("button", { name: "Fechar" })).toBeInTheDocument();

    await act(async () => {
      copying.resolve();
    });
    expect(useAppStore.getState().copiedPix).toEqual([]);
  });

  it("registers a payment made some other way without any code", async () => {
    const onMarkPaid = vi.fn().mockResolvedValue(undefined);
    render(<PixQrModal {...defaultProps} onMarkPaid={onMarkPaid} />);

    fireEvent.click(metade(5000));
    fireEvent.click(await readyButton(/Já paguei de outro jeito/));

    await waitFor(() => expect(onMarkPaid).toHaveBeenCalledWith(5000, expect.any(String)));
  });

  it("swaps the choices for the QR code and reads the key once for every amount", async () => {
    render(<PixQrModal {...defaultProps} />);
    fireEvent.click(metade(5000));
    await readyButton(/Copiar Pix/);

    fireEvent.click(screen.getByRole("button", { name: "Mostrar QR code" }));
    await waitFor(() => expect(qrShape).toHaveBeenLastCalledWith("br-code-5000"));
    expect(screen.queryByRole("group", { name: "Valor do pagamento" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Mudar valor" }));
    fireEvent.click(tudo(10000));
    fireEvent.click(screen.getByRole("button", { name: "Mostrar QR code" }));
    await waitFor(() => expect(qrShape).toHaveBeenLastCalledWith("br-code-10000"));

    expect(mocks.openPixCode).toHaveBeenCalledTimes(1);
    expect(mocks.openPixCode).toHaveBeenCalledWith({
      recipientUserId: "user-123",
      groupId: "group-456",
      forBill: false,
      signal: expect.any(AbortSignal),
    });
  });

  it("opens a charge on the QR code of the person who charges", async () => {
    seedLiveGroup(10000, -10000);
    render(<PixQrModal {...defaultProps} mode="collect" recipientUserId="user-me" />);

    await waitFor(() => expect(qrShape).toHaveBeenCalledWith("br-code-10000"));
    expect(screen.getByRole("dialog", { name: "Cobrar Bob Santos" })).toHaveTextContent("Me User");
    expect(screen.getByRole("button", { name: "Mudar valor" })).toBeEnabled();
  });

  it("opens on the confirmation when the code was copied on an earlier visit", async () => {
    const onMarkPaid = vi.fn().mockResolvedValue(undefined);
    render(<PixQrModal {...defaultProps} resume={{ cents: 5000 }} onMarkPaid={onMarkPaid} />);

    expect(metade(5000)).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(await readyButton(/^Já paguei$/));
    await waitFor(() => expect(onMarkPaid).toHaveBeenCalledWith(5000, expect.any(String)));
  });

  describe("opening the bank", () => {
    const stayOnPage = (event: Event) => event.preventDefault();
    const browseFrom = (device: string) =>
      vi.stubGlobal("navigator", {
        ...navigator,
        userAgent: `Mozilla/5.0 (${device}) AppleWebKit/605.1.15`,
        clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
      });

    beforeEach(() => {
      localStorage.clear();
      browseFrom("iPhone; CPU iPhone OS 18_7 like Mac OS X");
      vi.stubGlobal(
        "IntersectionObserver",
        class {
          observe() {}
          disconnect() {}
        },
      );
      window.addEventListener("click", stayOnPage);
    });

    afterEach(() => {
      window.removeEventListener("click", stayOnPage);
      localStorage.clear();
    });

    async function copyAndPick(bank: string) {
      fireEvent.click(await readyButton(/Copiar Pix/));
      fireEvent.click(await readyButton(/^Abrir banco$/));
      fireEvent.click(await screen.findByRole("link", { name: bank }));
    }

    const comeBack = () =>
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });

    it("opens the bank only after copying and remembers it on this phone", async () => {
      const { unmount } = render(<PixQrModal {...defaultProps} />);
      fireEvent.click(await readyButton(/Copiar Pix/));
      // A double tap on copy must not leave for the bank.
      expect(await screen.findByRole("button", { name: "Abrir banco" })).toBeDisabled();
      fireEvent.click(await readyButton(/^Abrir banco$/));
      expect(await screen.findByRole("link", { name: "BTG" })).toHaveAttribute(
        "href",
        "https://banking.btgpactual.com/banking/deeplink/",
      );
      fireEvent.click(screen.getByRole("link", { name: "BTG" }));
      unmount();

      render(<PixQrModal {...defaultProps} />);
      await readyButton(/Copiar Pix/);
      expect(screen.queryByText("Abrir BTG")).not.toBeInTheDocument();
      fireEvent.click(await readyButton(/Copiar Pix/));
      expect(await screen.findByRole("link", { name: "Abrir BTG" })).toHaveAttribute(
        "href",
        "https://banking.btgpactual.com/banking/deeplink/",
      );
    });

    it("asks if it was paid once the person is back, until the code is copied again", async () => {
      render(<PixQrModal {...defaultProps} />);
      fireEvent.click(await readyButton(/Copiar Pix/));
      await readyButton(/^Abrir banco$/);
      comeBack();
      expect(screen.queryByText("Já pagou Bob?")).not.toBeInTheDocument();

      fireEvent.click(await readyButton(/^Abrir banco$/));
      fireEvent.click(await screen.findByRole("link", { name: "Nubank" }));
      expect(screen.queryByText("Já pagou Bob?")).not.toBeInTheDocument();
      comeBack();
      expect(await screen.findByText("Já pagou Bob?")).toBeInTheDocument();

      fireEvent.click(await readyButton(/^Copiar de novo$/));
      expect(await screen.findByText(/Código copiado/)).toBeInTheDocument();
      expect(screen.queryByText("Já pagou Bob?")).not.toBeInTheDocument();
    });

    it("asks to copy again when the debt shrinks after the copy", async () => {
      render(<PixQrModal {...defaultProps} />);
      await copyAndPick("BTG");
      expect(await screen.findByRole("link", { name: "Abrir BTG" })).toBeInTheDocument();

      act(() => seedLiveGroup(-4000, 4000));

      expect(await readyButton(/^Copiar Pix de R\$\s40,00$/)).toBeInTheDocument();
      expect(screen.queryByText("Abrir BTG")).not.toBeInTheDocument();
      expect(screen.queryByText(/Código copiado/)).not.toBeInTheDocument();
    });

    it("closes the list of banks while the group is still catching up", async () => {
      render(<PixQrModal {...defaultProps} />);
      fireEvent.click(await readyButton(/Copiar Pix/));
      fireEvent.click(await readyButton(/^Abrir banco$/));
      await screen.findByRole("link", { name: "BTG" });

      act(() => {
        useAppStore.setState({ ledgerRead: { "group-456": { kind: "ready", lastSeq: 1, pending: true } } });
      });

      await waitFor(() => expect(screen.queryByRole("link", { name: "BTG" })).not.toBeInTheDocument());
      expect(screen.getByRole("button", { name: "Abrir banco" })).toBeDisabled();
    });

    it("asks to copy again on a later visit when less is owed than was copied", async () => {
      seedLiveGroup(-4000, 4000);
      render(<PixQrModal {...defaultProps} resume={{ cents: 10000 }} />);
      expect(await readyButton(/^Copiar Pix de R\$\s40,00$/)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Já paguei" })).not.toBeInTheDocument();
    });

    it("offers the bank on a later visit only after a new copy", async () => {
      render(<PixQrModal {...defaultProps} resume={{ cents: 5000 }} />);
      await readyButton(/^Já paguei$/);
      expect(screen.getByText("Já pagou Bob?")).toBeInTheDocument();
      expect(screen.queryByText(/Código copiado/)).not.toBeInTheDocument();
      expect(screen.queryByText("Abrir banco")).not.toBeInTheDocument();

      fireEvent.click(await readyButton(/^Copiar de novo$/));
      expect(await readyButton(/^Abrir banco$/)).toBeInTheDocument();
      expect(screen.getByText(/Código copiado/)).toBeInTheDocument();
    });

    it("offers no bank on a computer, which has no bank app to open", async () => {
      browseFrom("Macintosh; Intel Mac OS X 10_15_7");
      render(<PixQrModal {...defaultProps} />);
      await copyThenPaid();
      expect(screen.getByText(/Código copiado/)).toBeInTheDocument();
      expect(screen.queryByText("Abrir banco")).not.toBeInTheDocument();
    });

    it("never offers a bank to the person who charges", async () => {
      seedLiveGroup(10000, -10000);
      render(<PixQrModal {...defaultProps} mode="collect" recipientUserId="user-me" />);
      fireEvent.click(await readyButton(/^Copiar código Pix$/));
      expect(await screen.findByText(/Código copiado\. Mande pra Bob\./)).toBeInTheDocument();
      await readyButton(/^Já recebi$/);
      expect(screen.queryByText("Abrir banco")).not.toBeInTheDocument();
    });
  });

  it("asks before dropping a chosen amount, but not once its code was copied", async () => {
    stubClipboard();
    const onClose = vi.fn();
    render(<PixQrModal {...defaultProps} onClose={onClose} />);
    fireEvent.click(metade(5000));

    fireEvent.keyDown(document.body, { key: "Escape", code: "Escape" });
    fireEvent.click(await screen.findByRole("button", { name: "Continuar editando" }));
    expect(onClose).not.toHaveBeenCalled();

    await copyThenPaid();
    fireEvent.keyDown(document.body, { key: "Escape", code: "Escape" });
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("retries at once after a failure", async () => {
    mocks.openPixCode.mockRejectedValueOnce(new PixRequestError(500, "Erro ao processar chave Pix do destinatário"));
    render(<PixQrModal {...defaultProps} />);

    fireEvent.click(await screen.findByRole("button", { name: /Tentar de novo/i }));

    expect(await readyButton(/Copiar Pix/)).toBeEnabled();
    expect(mocks.openPixCode).toHaveBeenCalledTimes(2);
  });

  it("doesn't record an amount that was being corrected when the code is tried again", async () => {
    const onMarkPaid = vi.fn().mockResolvedValue(undefined);
    const again = Promise.withResolvers<typeof codeFor>();
    mocks.openPixCode.mockRejectedValueOnce(new PixRequestError(500, "Erro ao processar chave Pix do destinatário"));
    mocks.openPixCode.mockReturnValueOnce(again.promise);
    seedLiveGroup(5000, -5000);
    render(<PixQrModal {...defaultProps} mode="collect" onMarkPaid={onMarkPaid} />);
    await screen.findByText("Não foi possível gerar o código Pix");
    fireEvent.click(screen.getByRole("button", { name: /^Outro valor/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Digitar outro valor/ }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "30,00" } });
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "30,001" } });

    fireEvent.click(screen.getByRole("button", { name: /Tentar de novo/i }));
    expect(await screen.findByRole("button", { name: "Já recebi" })).toBeDisabled();
    await act(async () => again.resolve(codeFor));
    expect(screen.getByRole("button", { name: "Já recebi" })).toBeDisabled();
    expect(screen.getByRole("textbox")).toHaveValue("30,001");

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "35,00" } });
    fireEvent.click(await readyButton(/^Já recebi$/));
    await waitFor(() => expect(onMarkPaid).toHaveBeenCalledExactlyOnceWith(3500, expect.any(String)));
  });

  it("waits for a group that is still catching up instead of calling it an error", async () => {
    act(() => {
      useAppStore.setState({ ledgerRead: { "group-456": { kind: "ready", lastSeq: 1, pending: true } } });
    });
    render(<PixQrModal {...defaultProps} />);

    expect(screen.getByRole("button", { name: /Copiar Pix/ })).toBeDisabled();
    expect(mocks.openPixCode).not.toHaveBeenCalled();

    act(() => {
      useAppStore.setState({ ledgerRead: { "group-456": { kind: "ready", lastSeq: 2 } } });
    });
    expect(await readyButton(/Copiar Pix/)).toBeEnabled();
  });

  it("reveals the selectable code when the clipboard rejects and recovers on retry", async () => {
    const writeText = stubClipboard(
      vi.fn().mockRejectedValueOnce(new Error("Clipboard blocked")).mockResolvedValue(undefined),
    );
    render(<PixQrModal {...defaultProps} />);

    fireEvent.click(await readyButton(/Copiar Pix/));
    expect(await screen.findByText("br-code-10000")).toBeInTheDocument();
    expect(toastError).toHaveBeenCalledWith("Não foi possível copiar. Use o código abaixo para copiar manualmente.");
    expect(haptics.error).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Copiar Pix/ }));
    expect(await screen.findByText(/Código copiado/)).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(haptics.success).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("br-code-10000")).not.toBeInTheDocument();
  });

  it("follows a debt that shrinks and restores the chosen amount when it grows back", () => {
    render(<PixQrModal {...defaultProps} />);
    fireEvent.click(metade(5000));

    act(() => seedLiveGroup(-4000, 4000));
    expect(tudo(4000)).toHaveAttribute("aria-pressed", "true");

    act(() => seedLiveGroup(-9000, 9000));
    expect(screen.getByRole("button", { name: `Outro valor, ${formatBRL(5000)}` })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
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
    expect(tudo(50)).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /Já paguei de outro jeito/ })).toBeEnabled();
  });

  it("shows the recipient missing-key card with an out-of-band register CTA", async () => {
    const onMarkPaid = vi.fn().mockResolvedValue(undefined);
    mocks.openPixCode.mockRejectedValue(new PixRequestError(404, "Destinatário sem chave Pix configurada"));

    render(<PixQrModal {...defaultProps} onMarkPaid={onMarkPaid} />);

    await waitFor(() => {
      expect(screen.getByText(/Bob Santos ainda não liberou a chave Pix neste grupo/)).toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: /Copiar Pix/i })).not.toBeInTheDocument();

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
    mocks.openPixCode.mockRejectedValue(new RequestError("network"));

    render(<PixQrModal {...defaultProps} />);

    await waitFor(() => {
      expect(screen.getByText("Não foi possível gerar o código Pix")).toBeInTheDocument();
    });
    expect(screen.getByText("Sem conexão? Confira a internet e tente de novo.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Tentar de novo/i })).toBeInTheDocument();
    expect(screen.queryByText(/Chave Pix não cadastrada/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Copiar Pix/i })).not.toBeInTheDocument();
  });

  it("registers the missing key right there", async () => {
    mocks.openPixCode.mockRejectedValue(new PixRequestError(404, "Voce nao tem chave Pix configurada"));

    render(<PixQrModal {...defaultProps} />);

    fireEvent.click(await screen.findByRole("button", { name: "Cadastrar chave Pix" }));
    expect(await screen.findByRole("dialog", { name: "Chave Pix" })).toBeInTheDocument();
  });

  it("rotates the operation id only when the fold terminally rejected the payment", async () => {
    const onMarkPaid = vi
      .fn()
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

  it("says nothing about a payment cut off by leaving the app's screens", async () => {
    const answer = Promise.withResolvers<void>();
    const view = render(<PixQrModal {...defaultProps} onMarkPaid={() => answer.promise} />);
    fireEvent.click(await readyButton(/Já paguei/i));
    view.unmount();
    startNewSession();
    await act(async () => {
      answer.reject(new RequestError("unauthenticated"));
      await answer.promise.catch(() => undefined);
    });
    expect(toastError).not.toHaveBeenCalled();
  });

  it("closes once the ledger shows the half whose answer was lost, before the other half can reuse it", async () => {
    const onClose = vi.fn();
    const onMarkPaid = vi.fn(losePayment);
    render(<PixQrModal {...defaultProps} onClose={onClose} onMarkPaid={onMarkPaid} />);
    fireEvent.click(metade(5000));
    fireEvent.click(await readyButton(/Já paguei/i));
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    const [[, operationId]] = onMarkPaid.mock.calls;
    const showLanded = (id: string) =>
      act(() =>
        endLandedMemberPayments(
          ledgerWithPayment("group-456", {
            operationId: id,
            authorId: storeMe.id,
            toUserId: "user-123",
            amountCents: 5000,
          }),
        ),
      );

    await onMarkPaid(5000, "another-payment").catch(() => undefined);
    showLanded("another-payment");
    expect(onClose).not.toHaveBeenCalled();
    showLanded(operationId);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps an unanswered payment the same one when the dialog is closed and opened again", async () => {
    const onMarkPaid = vi.fn(losePayment);
    const first = render(<PixQrModal {...defaultProps} onMarkPaid={onMarkPaid} />);
    fireEvent.click(metade(5000));
    fireEvent.click(await readyButton(/Já paguei/i));
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    first.unmount();

    const onClose = vi.fn();
    const second = render(<PixQrModal {...defaultProps} onClose={onClose} onMarkPaid={onMarkPaid} />);
    expect(metade(5000)).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(await readyButton(/Já paguei/i));
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(2));
    const [[, sent], sentAgain] = onMarkPaid.mock.calls;
    expect(sentAgain).toEqual([5000, sent]);
    second.unmount();

    render(<PixQrModal {...defaultProps} onClose={onClose} onMarkPaid={onMarkPaid} />);
    act(() =>
      endLandedMemberPayments(
        ledgerWithPayment("group-456", {
          operationId: sent,
          authorId: storeMe.id,
          toUserId: "user-123",
          amountCents: 5000,
        }),
      ),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("offers no more than what is open now when an unanswered payment was for more", async () => {
    const onMarkPaid = vi.fn(losePayment);
    const first = render(<PixQrModal {...defaultProps} onMarkPaid={onMarkPaid} />);
    fireEvent.click(await readyButton(/Já paguei/i));
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    first.unmount();

    act(() => seedLiveGroup(-3000, 3000));
    render(<PixQrModal {...defaultProps} onMarkPaid={onMarkPaid} />);
    expect(tudo(3000)).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(await readyButton(/Já paguei/i));
    const [[cents, sent], sentAgain] = onMarkPaid.mock.calls;
    expect(cents).toBe(10000);
    expect(sentAgain).toEqual([3000, sent]);
  });

  it("closes without a question when an unanswered payment was left as it was sent", async () => {
    const onClose = vi.fn();
    await losePayment(5000, "left-alone").catch(() => undefined);
    render(<PixQrModal {...defaultProps} onClose={onClose} />);
    expect(metade(5000)).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByRole("button", { name: "Fechar diálogo" }));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("Descartar este pagamento?")).not.toBeInTheDocument();
  });

  it("sends the other half as its own payment while the first one is still being sent", async () => {
    const answer = Promise.withResolvers<void>();
    const onMarkPaid = vi.fn((amountCents: number, operationId: string) =>
      sendPayment(amountCents, operationId, answer.promise),
    );
    const first = render(<PixQrModal {...defaultProps} onMarkPaid={onMarkPaid} />);
    fireEvent.click(metade(5000));
    fireEvent.click(await readyButton(/Já paguei/i));
    first.unmount();

    act(() => seedLiveGroup(-5000, 5000));
    render(<PixQrModal {...defaultProps} onMarkPaid={onMarkPaid} />);
    fireEvent.click(await readyButton(/Já paguei/i));
    const [[, firstHalf], [cents, secondHalf]] = onMarkPaid.mock.calls;
    expect(cents).toBe(5000);
    expect(secondHalf).not.toBe(firstHalf);
    await act(async () => {
      answer.resolve();
    });
  });

  it("starts a new payment when the one before it was undone by the other person", async () => {
    const onMarkPaid = vi
      .fn()
      .mockRejectedValueOnce(new RequestError("network"))
      .mockRejectedValueOnce(new RequestError("settlement_voided"))
      .mockResolvedValueOnce(undefined);
    render(<PixQrModal {...defaultProps} onMarkPaid={onMarkPaid} />);

    fireEvent.click(await readyButton(/Já paguei/i));
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    fireEvent.click(await readyButton(/Já paguei/i));
    await waitFor(() => expect(toastError).toHaveBeenLastCalledWith("Esse pagamento foi desfeito."));
    fireEvent.click(await readyButton(/Já paguei/i));
    expect(await screen.findByRole("dialog", { name: "Pagamento registrado" })).toBeInTheDocument();

    const [[, lost], [, undone], [, started]] = onMarkPaid.mock.calls;
    expect(undone).toBe(lost);
    expect(started).not.toBe(lost);
  });

  it("starts a new payment once the last one was answered", async () => {
    const onMarkPaid = vi.fn().mockResolvedValue(undefined);
    for (const opening of [1, 2]) {
      const view = render(<PixQrModal {...defaultProps} onMarkPaid={onMarkPaid} />);
      fireEvent.click(metade(5000));
      fireEvent.click(await readyButton(/Já paguei/i));
      expect(await screen.findByRole("dialog", { name: "Pagamento registrado" })).toBeInTheDocument();
      expect(onMarkPaid).toHaveBeenCalledTimes(opening);
      view.unmount();
    }
    const [[, firstHalf], [, secondHalf]] = onMarkPaid.mock.calls;
    expect(secondHalf).not.toBe(firstHalf);
  });

  it("offers and records no more than the bill limit when more is open", async () => {
    const onMarkPaid = vi.fn().mockResolvedValue(undefined);
    render(<PixQrModal {...defaultProps} bill={oneBill} onMarkPaid={onMarkPaid} />);

    expect(tudo(4200)).toHaveAttribute("aria-pressed", "true");
    expect(metade(2100)).toBeInTheDocument();
    fireEvent.click(await readyButton(/Já paguei de outro jeito/));
    await waitFor(() => expect(onMarkPaid).toHaveBeenCalledWith(4200, expect.any(String)));
  });

  it("offers the whole bill limit when the group's simplified debts say less", () => {
    seedLiveGroup(-10000, 5000, [
      { participantId: "user-789", netCents: 9000 },
      { participantId: "user-321", netCents: -4000 },
    ]);
    const { unmount } = render(<PixQrModal {...defaultProps} />);
    expect(tudo(1000)).toHaveAttribute("aria-pressed", "true");
    unmount();
    render(<PixQrModal {...defaultProps} bill={oneBill} />);

    expect(tudo(4200)).toHaveAttribute("aria-pressed", "true");
  });

  it("stops when part of the bill is paid elsewhere while it is open", async () => {
    const view = render(<PixQrModal {...defaultProps} bill={oneBill} />);
    await readyButton(/Copiar Pix/);

    view.rerender(<PixQrModal {...defaultProps} bill={{ ...oneBill, cents: 1200 }} />);

    expect(await screen.findByRole("dialog", { name: "Esta conta mudou" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Já paguei/ })).not.toBeInTheDocument();
  });

  it("asks for a code of the bill, not of the simplified debts, when it pays a bill", async () => {
    render(<PixQrModal {...defaultProps} bill={oneBill} />);
    await readyButton(/Copiar Pix/);

    expect(mocks.openPixCode).toHaveBeenCalledWith(expect.objectContaining({ forBill: true }));
  });

  it("remembers the bill a code was copied from", async () => {
    stubClipboard();
    render(<PixQrModal {...defaultProps} bill={oneBill} />);

    fireEvent.click(await readyButton(/Copiar Pix/));

    await waitFor(() =>
      expect(useAppStore.getState().copiedPix).toEqual([
        expect.objectContaining({ counterpartyId: "user-123", cents: 4200, billExpenseId: "exp-1" }),
      ]),
    );
  });

  it("offers only what is open when that is under the bill limit", () => {
    seedLiveGroup(-3000, 3000);
    render(<PixQrModal {...defaultProps} bill={oneBill} />);

    expect(tudo(3000)).toHaveAttribute("aria-pressed", "true");
  });

  it("drops the form once the bill has nothing left to pay", async () => {
    const view = render(<PixQrModal {...defaultProps} bill={oneBill} />);
    await readyButton(/Copiar Pix/);

    view.rerender(<PixQrModal {...defaultProps} bill={{ ...oneBill, cents: 0 }} />);

    expect(await screen.findByRole("dialog", { name: "Esta conta mudou" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Copiar Pix/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Já paguei/ })).not.toBeInTheDocument();
  });

  it("records a copied amount larger than what the simplified debts say", async () => {
    seedLiveGroup(-10000, 5000, [
      { participantId: "user-789", netCents: 9000 },
      { participantId: "user-321", netCents: -4000 },
    ]);
    const onMarkPaid = vi.fn().mockResolvedValue(undefined);
    render(<PixQrModal {...defaultProps} resume={{ cents: 4200 }} onMarkPaid={onMarkPaid} />);

    fireEvent.click(await readyButton(/^Já paguei$/));

    await waitFor(() => expect(onMarkPaid).toHaveBeenCalledWith(4200, expect.any(String)));
  });

  it("asks for receipt confirmation in collect mode", async () => {
    seedLiveGroup(10000, -10000);
    render(<PixQrModal {...defaultProps} mode="collect" />);

    expect(await readyButton(/Já recebi/i)).toBeEnabled();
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
          <PixQrModal {...defaultProps} open={open} onClose={() => setOpen(false)} />
        </>
      );
    }

    const { getByText } = render(<Harness />);
    const triggerButton = getByText("Abrir") as HTMLButtonElement;
    triggerButton.focus();
    act(() => {
      triggerButton.click();
    });

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeInTheDocument();
    });

    fireEvent.keyDown(document.body, { key: "Escape", code: "Escape" });

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    expect(document.activeElement).toBe(triggerButton);
  });

  it("shows a QR skeleton until the Pix QR is drawn", async () => {
    vi.mocked(qrShape).mockReturnValueOnce(new Promise<never>(() => {}));
    render(<PixQrModal {...defaultProps} />);
    await readyButton(/Copiar Pix/);

    fireEvent.click(screen.getByRole("button", { name: "Mostrar QR code" }));

    expect(await screen.findByRole("status", { name: "Gerando QR code" })).toBeInTheDocument();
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
    render(<PixQrModal {...defaultProps} onClose={onClose} onMarkPaid={onMarkPaid} />);

    fireEvent.click(await readyButton(/Já paguei/i));

    await waitFor(() => {
      expect(screen.getByRole("dialog", { name: "Pagamento registrado" })).toBeInTheDocument();
    });

    const fecharButton = screen.getByRole("button", { name: "Fechar" });
    expect(fecharButton).toBeInTheDocument();
    fireEvent.click(fecharButton);

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("switches to the settled state when the counterparty settles while the modal is open", async () => {
    render(<PixQrModal {...defaultProps} />);

    expect(tudo(10000)).toBeInTheDocument();

    act(() => {
      seedLiveGroup(0, 0);
    });

    await waitFor(() => {
      expect(screen.getByText("Tudo certo!")).toBeInTheDocument();
    });
    expect(screen.getByText(/Não há nada pendente com/)).toBeInTheDocument();
    expect(screen.queryByText(/já registrou/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Agora é/)).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Valor do pagamento" })).not.toBeInTheDocument();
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
      expect(screen.getByText(/Não há nada pendente com/)).toBeInTheDocument();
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

  it("keeps the paying state while the user's own settlement is in flight", async () => {
    const pending = Promise.withResolvers<void>();
    const onMarkPaid = vi.fn(() => {
      seedLiveGroup(0, 0);
      return pending.promise;
    });
    render(<PixQrModal {...defaultProps} onMarkPaid={onMarkPaid} />);

    fireEvent.click(screen.getByRole("button", { name: /Já paguei|Registrar pagamento/i }));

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
    render(<PixQrModal {...defaultProps} onClose={onClose} onMarkPaid={onMarkPaid} />);

    fireEvent.click(screen.getByRole("button", { name: /Já paguei|Registrar pagamento/i }));

    await waitFor(() => {
      expect(toastError).toHaveBeenCalledWith(expect.any(String));
    });
    expect(tudo(10000)).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /Já paguei|Registrar pagamento/i })).toBeEnabled();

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
    const onMarkPaid = vi.fn().mockRejectedValue(new RequestError("amount_exceeds_debt"));

    render(<PixQrModal {...defaultProps} onMarkPaid={onMarkPaid} />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Já paguei|Registrar pagamento/ })).toBeEnabled();
    });

    act(() => {
      seedLiveGroup(-4000, 4000);
    });
    expect(tudo(4000)).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByRole("button", { name: /Já paguei|Registrar pagamento/ }));

    await waitFor(() => {
      expect(onMarkPaid).toHaveBeenCalledWith(4000, expect.any(String));
    });
    await waitFor(() => {
      expect(toastError).not.toHaveBeenCalled();
    });
    expect(haptics.error).not.toHaveBeenCalled();
  });
});
