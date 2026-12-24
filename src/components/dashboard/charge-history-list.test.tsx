import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ChargeHistoryList } from "./charge-history-list";
import { useAppStore } from "@/stores/app-store";
import { CHARGES_READ_KEY } from "@/store/read-keys";
import type { VendorCharge } from "@/settlements/domain/charge";

vi.mock("@/settlements/application/load-charges", () => ({
  loadVendorCharges: vi.fn(async () => {}),
}));

vi.mock("@/settlements/application/charge-someone", () => ({
  retryPendingVendorChargeCancellations: vi.fn(async () => {}),
}));
import { loadVendorCharges } from "@/settlements/application/load-charges";

describe("ChargeHistoryList", () => {
  beforeEach(() => {
    useAppStore.getState().reset();
    vi.clearAllMocks();
  });

  it("calls loadVendorCharges on mount", async () => {
    render(<ChargeHistoryList />);
    expect(screen.getByLabelText("Carregando cobranças")).toBeInTheDocument();
    expect(screen.queryByText("Total indisponível")).not.toBeInTheDocument();
    await waitFor(() => expect(loadVendorCharges).toHaveBeenCalledTimes(1));
  });


  it("renders charges from store with amount and status", () => {
    const charge1: VendorCharge = {
      id: "vc-1",
      userId: "u-1",
      locked: false,
      amountCents: 2500,
      description: "Almoço",
      status: "received",
      createdAt: new Date().toISOString(),
      confirmedAt: new Date().toISOString(),
    };
    const charge2: VendorCharge = {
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

    expect(screen.getByText("Cobranças recebidas")).toBeInTheDocument();
    expect(screen.getByText("Almoço")).toBeInTheDocument();
    expect(screen.getByText("Café")).toBeInTheDocument();
    expect(screen.getByText("Recebido")).toBeInTheDocument();
    expect(screen.getByText("Pendente")).toBeInTheDocument();
    expect(screen.getByText("Recebido hoje")).toBeInTheDocument();
    expect(screen.getByText(/1 recebida de 2 cobranças/i)).toBeInTheDocument();
  });

  it("shows a locked charge by its status, without its value", () => {
    const createdAt = new Date().toISOString();
    const charge: VendorCharge = {
      id: "vc-5",
      userId: "u-1",
      locked: true,
      status: "received",
      createdAt,
      confirmedAt: new Date().toISOString(),
    };

    useAppStore.getState().applyChargePage(
      { charges: [charge], nextCursor: null, complete: true, total: 1, receivedCount: 1 },
      true,
    );
    useAppStore.getState().setResourceRead(CHARGES_READ_KEY, { status: "ready" });
    render(<ChargeHistoryList />);

    expect(screen.getByText("Valor protegido")).toBeInTheDocument();
    expect(screen.getByText("Este aparelho não tem acesso ao valor.")).toBeInTheDocument();
    expect(screen.getByText("Recebido")).toBeInTheDocument();
    expect(screen.getByText("agora")).toHaveAttribute("datetime", createdAt);
    expect(screen.queryByText(/R\$/)).not.toBeInTheDocument();
  });

  it("counts received rows when no server page has landed, locked ones included", () => {
    const received: VendorCharge = {
      id: "vc-6",
      userId: "u-1",
      locked: false,
      amountCents: 700,
      description: "Lanche",
      status: "received",
      createdAt: new Date().toISOString(),
      confirmedAt: new Date().toISOString(),
    };
    const lockedReceived: VendorCharge = {
      id: "vc-7",
      userId: "u-1",
      locked: true,
      status: "received",
      createdAt: new Date().toISOString(),
      confirmedAt: new Date().toISOString(),
    };
    const pending: VendorCharge = {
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

  it("omits header and back link when embedded is true", () => {
    useAppStore.setState({ reads: { [CHARGES_READ_KEY]: { status: "ready" } } });
    render(<ChargeHistoryList embedded />);

    expect(screen.queryByText("Cobranças recebidas")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "" })).not.toBeInTheDocument();
    expect(screen.getByText("Nenhuma cobrança ainda")).toBeInTheDocument();
  });

  it("reports the server's counts rather than the loaded page", () => {
    const charge: VendorCharge = {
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
    const charge: VendorCharge = {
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
    await waitFor(() => expect(loadVendorCharges).toHaveBeenCalledTimes(1));

    const nextPage = Promise.withResolvers<void>();
    vi.mocked(loadVendorCharges).mockReturnValueOnce(nextPage.promise);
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
    const pending: VendorCharge = {
      id: "vc-5",
      userId: "u-1",
      locked: false,
      amountCents: 900,
      description: "Café",
      status: "pending",
      createdAt: "2026-01-01T10:00:00Z",
      confirmedAt: null,
    };
    useAppStore.getState().applyChargePage(
      { charges: [pending], nextCursor: null, complete: true, total: 1, receivedCount: 0 },
      true,
    );
    render(<ChargeHistoryList />);
    await waitFor(() => expect(loadVendorCharges).toHaveBeenCalledTimes(1));
    expect(screen.getByText(/0 recebidas de 1 cobrança/i)).toBeInTheDocument();

    act(() => {
      useAppStore.getState().upsertVendorCharge({ ...pending, id: "vc-6" });
    });
    expect(screen.getByText(/0 recebidas de 2 cobranças/i)).toBeInTheDocument();

    const confirmed: VendorCharge = { ...pending, status: "received", confirmedAt: "2026-01-01T10:05:00Z" };
    act(() => {
      useAppStore.getState().upsertVendorCharge(confirmed);
    });
    expect(screen.getByText(/1 recebida de 2 cobranças/i)).toBeInTheDocument();
    expect(loadVendorCharges).toHaveBeenCalledTimes(1);
  });

  it.each(["ready", "error"] as const)("shows an unavailable total, not zero, after a %s read", (status) => {
    const charge: VendorCharge = {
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
      useAppStore.getState().setResourceRead(
        CHARGES_READ_KEY,
        status === "ready" ? { status } : { status, code: "network" },
      );
    });

    expect(screen.getByRole("status")).toHaveTextContent("Recebido hoje");
    expect(screen.getByRole("status")).toHaveTextContent("Total indisponível");
    expect(screen.getByText("Doce")).toBeInTheDocument();
    expect(screen.queryByText(/R\$\s*0,00/)).not.toBeInTheDocument();
  });
});
