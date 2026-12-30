import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { processReceiptScanMock, voiceInputMock } = vi.hoisted(() => ({
  processReceiptScanMock: vi.fn(),
  voiceInputMock: {
    isListening: false,
    transcript: "",
    interimTranscript: "",
    error: null,
    startListening: vi.fn(),
    stopListening: vi.fn(),
    isSupported: true,
    engine: "web-speech",
    phase: "idle",
    level: 0,
  },
}));
vi.mock("@/expenses/application/scan-receipt", async (importOriginal) => ({
  ...(await importOriginal<typeof ScanReceiptModule>()),
  scanReceipt: processReceiptScanMock,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn() }) }));
vi.mock("@/expenses/ui/voice/use-voice-input", () => ({
  useVoiceInput: () => voiceInputMock,
}));

import { TypeStep, type TypeStepProps } from "./type-step";
import { __resetAiConsentForTests, grantAiConsent, hasAiConsent } from "@/expenses/infrastructure/ai-consent";
import { useAppStore } from "@/store/app-store";
import type { Me, Person } from "@/people/domain/person";
import type { SpokenExpense } from "@/expenses/domain/parsed-expense";
import type { ScannedReceipt } from "@/expenses/domain/receipt";
import type * as ScanReceiptModule from "@/expenses/application/scan-receipt";
import { RequestError } from "@/shared/kernel/request-error";

vi.mock("@/shared/device/haptics", () => ({
  haptics: {
    tap: vi.fn(),
    impact: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    selectionChanged: vi.fn(),
  },
}));

const stopTracks = vi.fn();
function stubCamera(): Mock<() => Promise<MediaStream>> {
  const getUserMedia = vi.fn(() => {
    const stream = new MediaStream();
    Object.defineProperty(stream, "getTracks", { value: () => [{ stop: stopTracks }] });
    Object.defineProperty(stream, "getVideoTracks", { value: () => [{ stop: stopTracks }] });
    Object.defineProperty(stream, "getAudioTracks", { value: () => [] });
    return Promise.resolve(stream);
  });
  Object.defineProperty(window.navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia },
  });
  return getUserMedia;
}

function makeMe(id: string): Me {
  return {
    id,
    email: `${id}@example.com`,
    handle: id,
    name: id,
    avatarUrl: null,
    isBot: false,
    onboarded: true,
    notificationPreferences: {},
  };
}

const onScanningChange = vi.fn();

function stepElement(accountId: string | null, overrides: Partial<TypeStepProps> = {}) {
  return (
    <TypeStep
      people={[]}
      me={null}
      occurredOn="2026-09-27"
      accountId={accountId}
      onReviewSubmit={vi.fn()}
      onScanShare={vi.fn()}
      onVoiceConfirm={vi.fn()}
      onScanningChange={onScanningChange}
      onTypeItems={vi.fn()}
      {...overrides}
    >
      {({ onScanReceipt, onVoiceExpense }) => (
        <>
          <button type="button" onClick={onScanReceipt}>
            Ler a nota
          </button>
          <button type="button" onClick={onVoiceExpense}>
            Falar
          </button>
        </>
      )}
    </TypeStep>
  );
}

function renderStep(overrides: Partial<TypeStepProps> = {}) {
  return render(stepElement("user-a", overrides));
}

beforeEach(() => {
  processReceiptScanMock.mockReset();
  useAppStore.setState({ me: makeMe("user-a") });
  stubCamera();
});

afterEach(() => {
  __resetAiConsentForTests();
  vi.restoreAllMocks();
  useAppStore.setState({ me: null });
});

describe("TypeStep scan consent gate", () => {
  it("runs the scan entry immediately when consent is already granted", async () => {
    grantAiConsent("user-a");
    const user = userEvent.setup();
    renderStep();

    await user.click(screen.getByRole("button", { name: "Ler a nota" }));

    expect(screen.getByTestId("receipt-camera-video")).toBeInTheDocument();
    expect(processReceiptScanMock).not.toHaveBeenCalled();
  });

  it("asks for consent before opening the scanner and calls no transport on decline", async () => {
    const user = userEvent.setup();
    renderStep();

    await user.click(screen.getByRole("button", { name: "Ler a nota" }));

    expect(screen.getByText("Usar IA no Dividimos?")).toBeInTheDocument();
    expect(screen.queryByTestId("receipt-camera-video")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Continuar sem IA" }));

    expect(screen.queryByText("Usar IA no Dividimos?")).not.toBeInTheDocument();
    expect(screen.queryByTestId("receipt-camera-video")).not.toBeInTheDocument();
    expect(processReceiptScanMock).not.toHaveBeenCalled();
  });

  it("opens the scanner after accepting the consent dialog", async () => {
    const user = userEvent.setup();
    renderStep();

    await user.click(screen.getByRole("button", { name: "Ler a nota" }));
    await user.click(screen.getByRole("button", { name: "Permitir uso de IA" }));

    expect(hasAiConsent("user-a")).toBe(true);
    expect(screen.getByTestId("receipt-camera-video")).toBeInTheDocument();
  });

  it("asks for consent before the camera when the visit starts on the scanner", async () => {
    const onScannerOpened = vi.fn();
    renderStep({ opensScanner: true, onScannerOpened });

    expect(await screen.findByText("Usar IA no Dividimos?")).toBeInTheDocument();
    expect(screen.queryByTestId("receipt-camera-video")).not.toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Permitir uso de IA" }));

    expect(hasAiConsent("user-a")).toBe(true);
    expect(screen.getByTestId("receipt-camera-video")).toBeInTheDocument();
    expect(onScannerOpened).toHaveBeenCalledTimes(1);
  });

  it("waits for the account before asking when the visit starts on the scanner", async () => {
    useAppStore.setState({ me: null });
    const view = render(stepElement(null, { opensScanner: true }));

    expect(screen.queryByText("Usar IA no Dividimos?")).not.toBeInTheDocument();

    useAppStore.setState({ me: makeMe("user-a") });
    view.rerender(stepElement("user-a", { opensScanner: true }));

    expect(await screen.findByText("Usar IA no Dividimos?")).toBeInTheDocument();
  });
});

describe("TypeStep reading a receipt", () => {
  const receipt: ScannedReceipt = {
    merchant: "Bar do Zé",
    items: [{ description: "Picanha", quantity: 1000, unitPriceCents: 4500, totalCents: 4500 }],
    printedSubtotalCents: 0,
    adjustments: [],
    totalCents: 4500,
  };

  async function processPhoto(overrides: Partial<TypeStepProps> = {}) {
    grantAiConsent("user-a");
    const user = userEvent.setup();
    const { container } = renderStep(overrides);
    await user.click(screen.getByRole("button", { name: "Ler a nota" }));
    await user.upload(
      container.querySelector<HTMLInputElement>('input[type="file"]')!,
      new File(["nota"], "nota.jpg", { type: "image/jpeg" }),
    );
    await user.click(await screen.findByRole("button", { name: "Processar" }));
    return user;
  }

  it("shows that the receipt is being read until its items arrive", async () => {
    const reading = Promise.withResolvers<ScannedReceipt>();
    processReceiptScanMock.mockReturnValueOnce(reading.promise);
    await processPhoto();

    expect(await screen.findByRole("status", { name: "Lendo a nota" })).toBeInTheDocument();
    reading.resolve(receipt);

    expect(await screen.findByRole("button", { name: "Editar Picanha" })).toBeInTheDocument();
  });

  it("stops the reading and keeps the photo when the person goes back", async () => {
    processReceiptScanMock.mockReturnValueOnce(new Promise(() => undefined));
    const user = await processPhoto();
    await screen.findByRole("status", { name: "Lendo a nota" });

    await user.click(screen.getByRole("button", { name: "Voltar" }));

    const signal: AbortSignal = processReceiptScanMock.mock.calls[0][1];
    expect(signal.aborted).toBe(true);
    expect(await screen.findByRole("button", { name: "Processar" })).toBeInTheDocument();
  });

  it("offers typing the items when the photo cannot be read", async () => {
    processReceiptScanMock.mockRejectedValueOnce(new RequestError("unknown"));
    const onTypeItems = vi.fn();
    const user = await processPhoto({ onTypeItems });

    expect(await screen.findByRole("heading", { name: "Não deu pra ler a nota" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Digitar os itens" }));

    expect(onTypeItems).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Ler a nota" })).toBeInTheDocument();
    expect(onScanningChange).toHaveBeenLastCalledWith(false);
  });
});

describe("TypeStep voice expense", () => {
  const bruno: Person = { id: "user-bruno", handle: "bruno", name: "Bruno Lopes", avatarUrl: null, isBot: false };
  const parsedExpense: SpokenExpense = {
    title: "Jantar",
    amountCents: 4000,
    expenseType: "single_amount",
    items: [],
    participants: [],
    merchantName: null,
  };

  beforeEach(() => {
    voiceInputMock.isListening = false;
    voiceInputMock.transcript = "";
    grantAiConsent("user-a");
  });

  function parsedResponse() {
    return new Response(JSON.stringify(parsedExpense), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  async function speakExpense(overrides: Partial<TypeStepProps>) {
    const user = userEvent.setup();
    const { rerender } = render(stepElement("user-a", overrides));
    await user.click(screen.getByRole("button", { name: "Falar" }));
    await user.click(screen.getByRole("button", { name: "Gravar conta" }));
    voiceInputMock.isListening = true;
    rerender(stepElement("user-a", overrides));
    voiceInputMock.isListening = false;
    voiceInputMock.transcript = "jantar 40 reais com Bruno";
    rerender(stepElement("user-a", overrides));
  }

  it("sends no known people to the voice parser when no group is selected", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(parsedResponse());

    await speakExpense({ people: [bruno], voiceInGroup: false });

    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    expect(JSON.parse(fetchSpy.mock.calls[0][1]!.body as string).members).toEqual([]);
  });

  it("sends the group members to the voice parser when a group is selected", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(parsedResponse());

    await speakExpense({ people: [bruno], voiceInGroup: true });

    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    expect(JSON.parse(fetchSpy.mock.calls[0][1]!.body as string).members).toEqual([
      { handle: "bruno", name: "Bruno Lopes" },
    ]);
  });
});
