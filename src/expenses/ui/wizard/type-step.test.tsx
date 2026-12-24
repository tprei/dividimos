import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Mock } from "vitest";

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
vi.mock("@/expenses/application/scan-receipt", () => ({
  processReceiptScan: processReceiptScanMock,
}));
vi.mock("@/expenses/ui/voice/use-voice-input", () => ({
  useVoiceInput: () => voiceInputMock,
}));

let searchParams = new URLSearchParams();
vi.mock("next/navigation", () => ({
  useSearchParams: () => searchParams,
}));

import { TypeStep, type TypeStepProps } from "./type-step";
import { __resetAiConsentForTests, grantAiConsent, hasAiConsent } from "@/expenses/infrastructure/ai-consent";
import { useAppStore } from "@/store/app-store";
import type { Me } from "@/people/domain/person";
import type { VoiceExpenseResult } from "@/expenses/server/parse-spoken-expense";
import type { Person } from "@/people/domain/person";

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

function stepElement(accountId: string | null, overrides: Partial<TypeStepProps> = {}) {
  return (
    <TypeStep
      people={[]}
      me={null}
      participants={[]}
      occurredOn="2026-09-27"
      accountId={accountId}
      onTypeSelect={vi.fn()}
      onReviewSubmit={vi.fn()}
      onScanShare={vi.fn()}
      onVoiceConfirm={vi.fn()}
      onReviewingChange={vi.fn()}
      onManageParticipants={vi.fn()}
      {...overrides}
    />
  );
}

function renderStep(accountId: string | null = "user-a") {
  return render(stepElement(accountId));
}

beforeEach(() => {
  searchParams = new URLSearchParams();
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

    await user.click(screen.getByText("Escanear nota").closest("button")!);

    expect(screen.getByTestId("receipt-camera-video")).toBeInTheDocument();
    expect(processReceiptScanMock).not.toHaveBeenCalled();
  });

  it("asks for consent before opening the scanner and calls no transport on decline", async () => {
    const user = userEvent.setup();
    renderStep();

    await user.click(screen.getByText("Escanear nota").closest("button")!);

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

    await user.click(screen.getByText("Escanear nota").closest("button")!);
    await user.click(screen.getByRole("button", { name: "Permitir uso de IA" }));

    expect(hasAiConsent("user-a")).toBe(true);
    expect(screen.getByTestId("receipt-camera-video")).toBeInTheDocument();
  });

  it("asks for consent on the ?scan=true deep link before opening the scanner", async () => {
    searchParams = new URLSearchParams([["scan", "true"]]);
    renderStep();

    expect(await screen.findByText("Usar IA no Dividimos?")).toBeInTheDocument();
    expect(screen.queryByTestId("receipt-camera-video")).not.toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Permitir uso de IA" }));

    expect(hasAiConsent("user-a")).toBe(true);
    expect(screen.getByTestId("receipt-camera-video")).toBeInTheDocument();
  });

  it("waits for the account before asking on the deep link", async () => {
    useAppStore.setState({ me: null });
    searchParams = new URLSearchParams([["scan", "true"]]);
    const view = renderStep(null);

    expect(screen.queryByText("Usar IA no Dividimos?")).not.toBeInTheDocument();

    useAppStore.setState({ me: makeMe("user-a") });
    view.rerender(stepElement("user-a"));

    expect(await screen.findByText("Usar IA no Dividimos?")).toBeInTheDocument();
  });
});

describe("TypeStep voice expense", () => {
  const bruno: Person = { id: "user-bruno", handle: "bruno", name: "Bruno Lopes", avatarUrl: null };
  const parsedExpense: VoiceExpenseResult = {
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
    await user.click(screen.getByText("Falar conta").closest("button")!);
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
