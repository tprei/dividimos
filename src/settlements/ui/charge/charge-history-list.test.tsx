import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor, fireEvent } from "@testing-library/react";
import { ChargeHistoryList } from "./charge-history-list";
import { useAppStore } from "@/store/app-store";
import { CHARGES_READ_KEY } from "@/store/read-keys";
import type { Me } from "@/people/domain/person";
import type { Charge } from "@/settlements/domain/charge";
import { loadCharges } from "@/settlements/application/load-charges";

vi.mock("@/settlements/application/load-charges", () => ({
  loadCharges: vi.fn(async () => {}),
}));

vi.mock("@/settlements/application/charge-someone", () => ({
  retryPendingChargeCancellations: vi.fn(async () => {}),
}));

const me: Me = {
  id: "u-1",
  handle: "ana",
  name: "Ana Costa",
  avatarUrl: null,
  isBot: false,
  email: "ana@example.com",
  onboarded: true,
  notificationPreferences: {},
};

describe("ChargeHistoryList", () => {
  beforeEach(() => {
    useAppStore.getState().reset();
    vi.clearAllMocks();
  });

  it("calls loadCharges on mount", async () => {
    render(<ChargeHistoryList />);
    expect(screen.getByLabelText("Carregando cobranças")).toBeInTheDocument();
    expect(screen.queryByText("Total indisponível")).not.toBeInTheDocument();
    await waitFor(() => expect(loadCharges).toHaveBeenCalledTimes(1));
  });

  it("renders charges from store with amount and status", () => {
    const charge1: Charge = {
      id: "vc-1",
      userId: "u-1",
      locked: false,
      amountCents: 2500,
      description: "Almoço",
      status: "received",
      createdAt: new Date().toISOString(),
      confirmedAt: new Date().toISOString(),
    };
    const charge2: Charge = {
      id: "vc-2",
      userId: "u-1",
      locked: false,
      amountCents: 1500,
      description: "Café",
      status: "pending",
      createdAt: new Date().toISOString(),
      confirmedAt: null,
    };

    useAppStore.getState().applyChargePage(
      {
        charges: [charge1, charge2],
        nextCursor: null,
        complete: true,
        total: 2,
        receivedCount: 1,
      },
      true,
    );
    useAppStore.getState().setReceivedTodayCents(charge1.amountCents);
    render(<ChargeHistoryList />);

    expect(screen.getByText("Almoço")).toBeInTheDocument();
    expect(screen.getByText("Café")).toBeInTheDocument();
    expect(screen.getByText("Recebido")).toBeInTheDocument();
    expect(screen.getByText("Pendente")).toBeInTheDocument();
    expect(screen.getByText("Recebido hoje")).toBeInTheDocument();
    expect(screen.getByText(/1 recebida de 2 cobranças/i)).toBeInTheDocument();
  });

  it("shows a locked charge by its status, without its value", () => {
    const createdAt = new Date().toISOString();
    const charge: Charge = {
      id: "vc-5",
      userId: "u-1",
      locked: true,
      status: "received",
      createdAt,
      confirmedAt: new Date().toISOString(),
    };

    useAppStore
      .getState()
      .applyChargePage({ charges: [charge], nextCursor: null, complete: true, total: 1, receivedCount: 1 }, true);
    useAppStore.getState().setResourceRead(CHARGES_READ_KEY, { status: "ready" });
    render(<ChargeHistoryList />);

    expect(screen.getByText("Valor protegido")).toBeInTheDocument();
    expect(screen.getByText("Este aparelho não tem acesso ao valor.")).toBeInTheDocument();
    expect(screen.getByText("Recebido")).toBeInTheDocument();
    expect(screen.getByText("agora")).toHaveAttribute("datetime", createdAt);
    expect(screen.queryByText(/R\$/)).not.toBeInTheDocument();
  });

  it("counts received rows when no server page has landed, locked ones included", () => {
    const received: Charge = {
      id: "vc-6",
      userId: "u-1",
      locked: false,
      amountCents: 700,
      description: "Lanche",
      status: "received",
      createdAt: new Date().toISOString(),
      confirmedAt: new Date().toISOString(),
    };
    const lockedReceived: Charge = {
      id: "vc-7",
      userId: "u-1",
      locked: true,
      status: "received",
      createdAt: new Date().toISOString(),
      confirmedAt: new Date().toISOString(),
    };
    const pending: Charge = {
      id: "vc-8",
      userId: "u-1",
      locked: false,
      amountCents: 500,
      description: "Água",
      status: "pending",
      createdAt: new Date().toISOString(),
      confirmedAt: null,
    };
    for (const charge of [received, lockedReceived, pending]) {
      useAppStore.getState().upsertVendorCharge(charge);
    }
    useAppStore.getState().setResourceRead(CHARGES_READ_KEY, { status: "error", code: "network" });
    render(<ChargeHistoryList />);

    expect(screen.getByText("Total indisponível")).toBeInTheDocument();
    expect(screen.getByText(/2 recebidas de 3 cobranças/i)).toBeInTheDocument();
  });

  it("asks for the Pix key a first charge needs, without leaving the empty list", async () => {
    useAppStore.setState({
      hydrated: true,
      me,
      ownPix: { kind: "missing" },
      reads: { [CHARGES_READ_KEY]: { status: "ready" } },
    });
    render(<ChargeHistoryList />);
    expect(screen.getByText("Nenhuma cobrança ainda")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Cobrar rápido" }));

    expect(await screen.findByRole("dialog", { name: "Chave Pix" })).toHaveAccessibleDescription(
      "Pra receber, você precisa de uma chave Pix.",
    );
  });

  it("reports the server's counts rather than the loaded page", () => {
    const charge: Charge = {
      id: "vc-3",
      userId: "u-1",
      locked: false,
      amountCents: 5000,
      description: "Jantar",
      status: "received",
      createdAt: new Date().toISOString(),
      confirmedAt: new Date().toISOString(),
    };

    useAppStore.getState().applyChargePage(
      {
        charges: [charge],
        nextCursor: { createdAt: charge.createdAt, id: charge.id },
        complete: false,
        total: 64,
        receivedCount: 31,
      },
      true,
    );
    useAppStore.getState().setReceivedTodayCents(12_345);
    render(<ChargeHistoryList />);

    expect(screen.getByText("Jantar")).toBeInTheDocument();
    expect(screen.getByText(/31 recebidas de 64 cobranças/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Carregar mais" })).toBeInTheDocument();
  });

  it("shows Carregando… on Carregar mais while the next page loads", async () => {
    const charge: Charge = {
      id: "vc-1",
      userId: "u-1",
      locked: false,
      amountCents: 5000,
      description: "Jantar",
      status: "received",
      createdAt: "2026-01-01T10:00:00Z",
      confirmedAt: "2026-01-01T10:00:00Z",
    };
    useAppStore.getState().applyChargePage(
      {
        charges: [charge],
        nextCursor: { createdAt: charge.createdAt, id: charge.id },
        complete: false,
        total: 2,
        receivedCount: 1,
      },
      true,
    );
    render(<ChargeHistoryList />);
    await waitFor(() => expect(loadCharges).toHaveBeenCalledTimes(1));

    const nextPage = Promise.withResolvers<void>();
    vi.mocked(loadCharges).mockReturnValueOnce(nextPage.promise);
    fireEvent.click(screen.getByRole("button", { name: "Carregar mais" }));

    const loading = screen.getByRole("button", { name: "Carregando…" });
    expect(loading).toBeDisabled();
    expect(loading).toHaveAttribute("aria-busy", "true");

    nextPage.resolve();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Carregar mais" })).toBeEnabled();
    });
  });

  it("moves the header counts as charges are recorded and confirmed here, without a reload", async () => {
    const pending: Charge = {
      id: "vc-5",
      userId: "u-1",
      locked: false,
      amountCents: 900,
      description: "Café",
      status: "pending",
      createdAt: "2026-01-01T10:00:00Z",
      confirmedAt: null,
    };
    useAppStore
      .getState()
      .applyChargePage({ charges: [pending], nextCursor: null, complete: true, total: 1, receivedCount: 0 }, true);
    render(<ChargeHistoryList />);
    await waitFor(() => expect(loadCharges).toHaveBeenCalledTimes(1));
    expect(screen.getByText(/0 recebidas de 1 cobrança/i)).toBeInTheDocument();

    act(() => {
      useAppStore.getState().upsertVendorCharge({ ...pending, id: "vc-6" });
    });
    expect(screen.getByText(/0 recebidas de 2 cobranças/i)).toBeInTheDocument();

    const confirmed: Charge = { ...pending, status: "received", confirmedAt: "2026-01-01T10:05:00Z" };
    act(() => {
      useAppStore.getState().upsertVendorCharge(confirmed);
    });
    expect(screen.getByText(/1 recebida de 2 cobranças/i)).toBeInTheDocument();
    expect(loadCharges).toHaveBeenCalledTimes(1);
  });

  it.each(["ready", "error"] as const)("shows an unavailable total, not zero, after a %s read", (status) => {
    const charge: Charge = {
      id: "vc-4",
      userId: "u-1",
      locked: false,
      amountCents: 1000,
      description: "Doce",
      status: "received",
      createdAt: new Date().toISOString(),
      confirmedAt: new Date().toISOString(),
    };

    useAppStore.getState().applyChargePage(
      {
        charges: [charge],
        nextCursor: null,
        complete: true,
        total: 1,
        receivedCount: 1,
      },
      true,
    );
    useAppStore.getState().setResourceRead(CHARGES_READ_KEY, { status: "loading" });
    render(<ChargeHistoryList />);

    expect(screen.getByText("Recebido hoje")).toBeInTheDocument();
    expect(screen.queryByText("Total indisponível")).not.toBeInTheDocument();

    act(() => {
      useAppStore
        .getState()
        .setResourceRead(CHARGES_READ_KEY, status === "ready" ? { status } : { status, code: "network" });
    });

    expect(screen.getByRole("status")).toHaveTextContent("Recebido hoje");
    expect(screen.getByRole("status")).toHaveTextContent("Total indisponível");
    expect(screen.getByText("Doce")).toBeInTheDocument();
    expect(screen.queryByText(/R\$\s*0,00/)).not.toBeInTheDocument();
  });
});
