import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { recordSettlement, type SettlementMutationAck } from "@/settlements/application/save-payment";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { LedgerReadStatus } from "@/ledger/domain/read-status";
import { GuestSettlementSheet } from "./guest-settlement-sheet";

vi.mock("@/settlements/application/save-payment", () => ({
  recordSettlement: vi.fn(),
}));

const ACK: SettlementMutationAck = {
  groupId: "group-1",
  ledgerVersion: 1,
  eventId: 1,
  settlementId: "settlement-1",
};

function groupWithGuest(guestId: string, edgeCents: number, former = false, owedToBrunoCents = 0): GroupSnapshot {
  const guest = { id: guestId, displayName: "Ana Guest", expenseId: "e1", billCount: 1 };
  return {
    group: {
      id: "group-1",
      kind: "group",
      name: "Churrasco",
      creatorId: "user-alice",
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00Z",
    },
    dmState: "normal",
    dmCounterparty: null,
    members: [],
    balances: edgeCents === 0 ? [] : [
      { kind: "guest", participantId: guestId, netCents: -edgeCents - owedToBrunoCents },
      { kind: "user", participantId: "user-alice", netCents: edgeCents },
      ...(owedToBrunoCents === 0 ? [] : [{ kind: "user" as const, participantId: "user-bruno", netCents: owedToBrunoCents }]),
    ],
    guests: former ? [] : [guest],
    settlements: [],
    recentExpenses: [],
    expenseCount: 1,
    lastEventId: 0,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: "2026-01-02T00:00:00Z",
    pairwiseEdges: [],
    archivedAt: null,
    financialHistorySharedAt: null,
    formerGuests: former ? [guest] : [],
    formerMembers: [],
  };
}

// Held receipts live at module scope, so each test uses its own guest.
function openSheet(guestId: string, { edgeCents = 10000, former = false, owedToBrunoCents = 0 } = {}) {
  useAppStore.setState({
    ledgerRead: { "group-1": { kind: "ready", lastSeq: 1 } },
    groups: { "group-1": groupWithGuest(guestId, edgeCents, former, owedToBrunoCents) },
  });
  const onClose = vi.fn();
  const view = render(
    <GuestSettlementSheet
      groupId="group-1"
      creditorId="user-alice"
      guest={{ id: guestId, name: "Ana Guest" }}
      onClose={onClose}
    />,
  );
  return { ...view, onClose };
}

function chooseAmount(value: string) {
  const other = screen.queryByRole("button", { name: /^Outro valor/ });
  if (other) fireEvent.click(other);
  fireEvent.click(screen.getByRole("button", { name: /^Digitar outro valor/ }));
  fireEvent.change(screen.getByRole("textbox", { name: "Valor recebido" }), { target: { value } });
  fireEvent.click(screen.getByRole("button", { name: "OK" }));
}

function submit(value: string) {
  chooseAmount(value);
  fireEvent.click(screen.getByTestId("group-payment-confirm"));
}

function submitTyped(value: string) {
  fireEvent.change(screen.getByRole("textbox", { name: "Valor recebido" }), { target: { value } });
  fireEvent.click(screen.getByTestId("group-payment-confirm"));
}

describe("GuestSettlementSheet", () => {
  beforeEach(() => {
    vi.mocked(recordSettlement).mockReset();
  });

  it("starts at everything the guest owes", async () => {
    vi.mocked(recordSettlement).mockResolvedValueOnce(ACK);
    openSheet("guest-everything");
    fireEvent.click(screen.getByRole("button", { name: "Registrar R$\u00a0100,00" }));
    await waitFor(() =>
      expect(recordSettlement).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ amountCents: 10000 })),
    );
  });

  it("offers to receive more only while the guest owes somebody else too, and never more than all of it", async () => {
    vi.mocked(recordSettlement).mockResolvedValueOnce(ACK);
    const only = openSheet("guest-owes-me-only");
    expect(screen.queryByRole("button", { name: "Recebi a mais" })).not.toBeInTheDocument();
    only.unmount();

    openSheet("guest-owes-two", { owedToBrunoCents: 5000 });
    fireEvent.click(screen.getByRole("button", { name: "Recebi a mais" }));
    expect(screen.getByRole("button", { name: "Registrar R$\u00a0150,00" })).toBeEnabled();
    chooseAmount("150,01");
    expect(screen.getByTestId("group-payment-confirm")).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Voltar pra dívida de R$\u00a0100,00" }));
    expect(screen.getByRole("button", { name: "Registrar R$\u00a0100,00" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Recebi a mais" }));
    submit("120,00");
    await waitFor(() =>
      expect(recordSettlement).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ amountCents: 12000, allowOverpay: true }),
      ),
    );
  });

  it("reopening after an unknown outcome resends the same operation", async () => {
    vi.mocked(recordSettlement).mockRejectedValueOnce(new RequestError("network"));
    const first = openSheet("guest-unknown");
    submit("20,00");
    expect(await screen.findByTestId("group-payment-error")).toBeInTheDocument();
    first.unmount();

    vi.mocked(recordSettlement).mockResolvedValueOnce(ACK);
    openSheet("guest-unknown");
    submit("20,00");
    await waitFor(() => expect(recordSettlement).toHaveBeenCalledTimes(2));
    const [firstId, secondId] = vi.mocked(recordSettlement).mock.calls.map(([input]) => input.operationId);
    expect(secondId).toBe(firstId);
  });

  it("a reopened sheet joins the receipt still in flight instead of sending it again", async () => {
    const held = Promise.withResolvers<SettlementMutationAck>();
    vi.mocked(recordSettlement).mockReturnValueOnce(held.promise);
    const first = openSheet("guest-in-flight");
    submit("20,00");
    first.unmount();

    const second = openSheet("guest-in-flight");
    submit("20,00");
    expect(recordSettlement).toHaveBeenCalledTimes(1);

    held.resolve(ACK);
    await waitFor(() => expect(second.onClose).toHaveBeenCalledTimes(1));
  });

  it("refuses a different amount while an earlier receipt is unresolved", async () => {
    vi.mocked(recordSettlement).mockRejectedValueOnce(new RequestError("network"));
    const first = openSheet("guest-other-amount");
    submit("20,00");
    await screen.findByTestId("group-payment-error");
    first.unmount();

    openSheet("guest-other-amount");
    submit("50,00");
    expect(recordSettlement).toHaveBeenCalledTimes(1);
    expect(await screen.findByTestId("group-payment-error")).toHaveTextContent("Registre o mesmo valor");
  });

  it("releases a refused receipt so a corrected amount is a new operation", async () => {
    vi.mocked(recordSettlement).mockRejectedValueOnce(new RequestError("fact_rejected"));
    vi.mocked(recordSettlement).mockResolvedValueOnce(ACK);
    openSheet("guest-corrected");
    submit("20,00");
    await screen.findByTestId("group-payment-error");
    submit("10,00");
    await waitFor(() => expect(recordSettlement).toHaveBeenCalledTimes(2));
    const [firstId, secondId] = vi.mocked(recordSettlement).mock.calls.map(([input]) => input.operationId);
    expect(secondId).not.toBe(firstId);
  });

  it("confirms against the live edge when it drops after the sheet opens", async () => {
    vi.mocked(recordSettlement).mockResolvedValueOnce(ACK);
    openSheet("guest-recapped");
    chooseAmount("50,00");
    act(() => {
      useAppStore.setState({ groups: { "group-1": groupWithGuest("guest-recapped", 2000) } });
    });
    fireEvent.click(screen.getByTestId("group-payment-confirm"));
    await waitFor(() =>
      expect(recordSettlement).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ amountCents: 2000 })),
    );
  });

  it("refuses to record a guest whose edge is gone", async () => {
    openSheet("guest-no-edge", { edgeCents: 0 });
    expect(await screen.findByTestId("group-payment-error")).toHaveTextContent(
      "Este convidado não tem valor a receber agora.",
    );
    expect(screen.getByTestId("group-payment-confirm")).toBeDisabled();
    expect(recordSettlement).not.toHaveBeenCalled();
  });

  it("refuses to record a former guest even while an edge is listed", async () => {
    openSheet("guest-former", { former: true });
    expect(await screen.findByTestId("group-payment-error")).toHaveTextContent(
      "Este convidado não tem valor a receber agora.",
    );
    expect(screen.getByTestId("group-payment-confirm")).toBeDisabled();
    expect(recordSettlement).not.toHaveBeenCalled();
  });

  it("refuses to record while the money read is not confirmed", async () => {
    openSheet("guest-unconfirmed");
    act(() => {
      useAppStore.setState({ ledgerRead: { "group-1": { kind: "stale", lastSeq: 1 } } });
    });
    expect(await screen.findByTestId("group-payment-error")).toHaveTextContent(
      "Não conseguimos confirmar o saldo deste convidado agora. Tente de novo em instantes.",
    );
    expect(screen.getByTestId("group-payment-confirm")).toBeDisabled();
    expect(recordSettlement).not.toHaveBeenCalled();
  });

  it("keeps the typed amount while the balance cannot be read, and asks before dropping it", async () => {
    vi.mocked(recordSettlement).mockResolvedValueOnce(ACK);
    const { onClose } = openSheet("guest-unread");
    chooseAmount("12,34");
    const readAs = (read: LedgerReadStatus) => act(() => {
      useAppStore.setState({ ledgerRead: { "group-1": read } });
    });

    readAs({ kind: "error", code: "network" });
    const register = screen.getByTestId("group-payment-confirm");
    expect(register).toHaveTextContent(/^Registrar R\$\s12,34$/);
    expect(register).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Fechar diálogo" }));
    expect(await screen.findByText("Descartar este pagamento?")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    readAs({ kind: "ready", lastSeq: 1 });
    fireEvent.click(register);
    await waitFor(() =>
      expect(recordSettlement).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ amountCents: 1234 })),
    );
  });

  it("can still record after the read fails over a half-typed amount", async () => {
    vi.mocked(recordSettlement).mockResolvedValueOnce(ACK);
    openSheet("guest-half-typed");
    fireEvent.click(screen.getByRole("button", { name: "Outro valor" }));
    fireEvent.click(screen.getByRole("button", { name: /^Digitar outro valor/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Valor recebido" }), { target: { value: "12,345" } });
    for (const read of [{ kind: "error", code: "network" }, { kind: "ready", lastSeq: 1 }] satisfies LedgerReadStatus[]) {
      act(() => {
        useAppStore.setState({ ledgerRead: { "group-1": read } });
      });
    }

    submitTyped("12,34");
    await waitFor(() =>
      expect(recordSettlement).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ amountCents: 1234 })),
    );
  });

  it.each<[string, RequestError]>([
    ["code", new RequestError("guest_not_receivable")],
    ["fact", new RequestError("fact_rejected", { cause: "settlement_guest_former" })],
  ])("stops a receipt the server refuses as not receivable (%s)", async (label, error) => {
    vi.mocked(recordSettlement).mockRejectedValueOnce(error);
    openSheet(`guest-refused-${label}`);
    submit("20,00");
    expect(await screen.findByTestId("group-payment-error")).toHaveTextContent(
      "Este convidado não tem valor a receber agora.",
    );
    expect(screen.getByTestId("group-payment-confirm")).toBeDisabled();
    expect(recordSettlement).toHaveBeenCalledTimes(1);
  });
});
