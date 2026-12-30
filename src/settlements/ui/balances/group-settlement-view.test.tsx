import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GroupSettlementView } from "./group-settlement-view";
import { RequestError } from "@/shared/kernel/request-error";
import { recordSettlement } from "@/settlements/application/save-payment";
import { useAppStore } from "@/store/app-store";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { Me } from "@/people/domain/person";

vi.mock("react-hot-toast", () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

const pixModalProps: Array<Record<string, unknown>> = [];

vi.mock("@/settlements/ui/pay/pix-qr-modal", () => ({
  PixQrModal: (props: Record<string, unknown>) => {
    pixModalProps.push(props);
    const onMarkPaid = props.onMarkPaid as (cents: number, operationId: string) => Promise<void>;
    return (
      <button
        type="button"
        data-testid="mock-mark-paid"
        onClick={() => void onMarkPaid(1234, "pix-operation")}
      >
        mock-pay
      </button>
    );
  },
}));

vi.mock("@/settlements/application/save-payment", () => ({
  recordSettlement: vi.fn(),
}));

vi.mock("@/shared/ui/celebration", () => ({
  Celebration: ({ still }: { still: boolean }) => <span>{still ? "caneca parada" : "brinde tocando"}</span>,
  preloadCelebration: vi.fn(),
}));

vi.mock("framer-motion", async (importOriginal) => ({
  ...(await importOriginal<typeof import("framer-motion")>()),
  useReducedMotion: () => true,
}));

const me: Me = {
  id: "user-1",
  handle: "tiago",
  name: "Tiago Silva",
  avatarUrl: null,
  isBot: false,
  email: "tiago@example.com",
  onboarded: true,
  notificationPreferences: {},
};

const groupId = "g1";
const NBSP = "\u00a0";

function member(
  userId: string,
  handle: string,
  name: string,
  status: "accepted" | "invited" = "accepted",
) {
  return {
    groupId,
    userId,
    status,
    invitedBy: null,
    acceptedAt: null,
    user: { id: userId, handle, name, avatarUrl: null, isBot: false },
  };
}

function snapshot(overrides: Partial<GroupSnapshot> = {}): GroupSnapshot {
  return {
    group: {
      id: groupId,
      kind: "group",
      name: "Churras do Ap 42",
      creatorId: "user-1",
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 7,
      createdAt: "2026-01-01T00:00:00Z",
    },
    dmState: "normal",
    dmCounterparty: null,
    members: [
      member("user-1", "tiago", "Tiago Silva"),
      member("user-2", "bia", "Bia Costa"),
      member("user-3", "carlos", "Carlos Souza"),
      member("user-4", "dan", "Dan Silva"),
    ],
    balances: [
      { kind: "user", participantId: "user-1", netCents: -8000 },
      { kind: "user", participantId: "user-2", netCents: 2100 },
      { kind: "user", participantId: "user-3", netCents: 14900 },
      { kind: "user", participantId: "user-4", netCents: -9000 },
    ],
    guests: [],
    settlements: [],
    recentExpenses: [],
    lastEventId: 3,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: "2026-01-02T00:00:00Z",
    expenseCount: 3,
    pairwiseEdges: [
      { fromKind: "user", fromId: "user-1", toId: "user-3", amountCents: 7000 },
      { fromKind: "user", fromId: "user-1", toId: "user-2", amountCents: 1000 },
      { fromKind: "user", fromId: "user-4", toId: "user-3", amountCents: 7900 },
      { fromKind: "user", fromId: "user-4", toId: "user-2", amountCents: 1100 },
    ],
    archivedAt: null,
    formerMembers: [],
    formerGuests: [],
    financialHistorySharedAt: null,
    ...overrides,
  };
}

const guest = { id: "guest-1", displayName: "Bruno", expenseId: "e1", billCount: 1 };

function guestDebt(overrides: Partial<GroupSnapshot> = {}) {
  return snapshot({
    balances: [
      { kind: "guest", participantId: guest.id, netCents: -4000 },
      { kind: "user", participantId: "user-3", netCents: 4000 },
    ],
    guests: [guest],
    pairwiseEdges: [
      { fromKind: "guest", fromId: guest.id, toId: "user-3", amountCents: 4000 },
    ],
    ...overrides,
  });
}

function seed(snapshotValue: GroupSnapshot, meId: string = me.id) {
  useAppStore.setState({
    hydrated: true,
    me: { ...me, id: meId },
    groups: { [groupId]: snapshotValue },
    ledgerRead: { [groupId]: { kind: "ready", lastSeq: 1 } },
    groupOrder: [groupId],
  });
}

beforeEach(() => {
  useAppStore.getState().reset();
  pixModalProps.length = 0;
  vi.clearAllMocks();
  vi.mocked(recordSettlement).mockResolvedValue({
    groupId,
    ledgerVersion: 8,
    eventId: 4,
    settlementId: "settlement-1",
  });
});

describe("GroupSettlementView", () => {
  it("shows every open balance once, credits first and the largest debt last", () => {
    const value = snapshot();
    seed(value);

    render(<GroupSettlementView unread={null} groupId={groupId} snapshot={value} meId={me.id} />);

    const balances = within(screen.getByRole("region", { name: "Saldo de cada um" }));
    expect(balances.getAllByText(/ (recebe|paga) R\$/).map((line) => line.textContent)).toEqual([
      `Carlos recebe R$${NBSP}149,00`,
      `Bia recebe R$${NBSP}21,00`,
      `Você paga R$${NBSP}80,00`,
      `Dan paga R$${NBSP}90,00`,
    ]);
  });

  it("lists my payments apart from the ones between other people", () => {
    const value = snapshot();
    seed(value);

    render(<GroupSettlementView unread={null} groupId={groupId} snapshot={value} meId={me.id} />);

    expect(screen.getByRole("region", { name: "Seu saldo" })).toHaveTextContent(/Você deve nesse grupo\s*R\$\s80,00/);
    expect(within(screen.getByRole("region", { name: "Seus acertos" })).getAllByRole("button")).toHaveLength(2);
    expect(within(screen.getByRole("region", { name: "Entre os outros" })).queryByRole("button")).not.toBeInTheDocument();
  });

  it("renders third-party transfers without payment actions", () => {
    const value = snapshot();
    seed(value);

    render(<GroupSettlementView unread={null} groupId={groupId} snapshot={value} meId={me.id} />);

    const danRow = document.getElementById("transfer-user-4-user-3")!;
    expect(within(danRow).getByTitle("Dan Silva")).toBeVisible();
    expect(within(danRow).getByTitle("Carlos Souza")).toBeVisible();
    expect(within(danRow).queryByRole("button")).not.toBeInTheDocument();
  });

  it("opens PixQrModal in pay mode only from my payable rows", async () => {
    const user = userEvent.setup();
    const value = snapshot();
    seed(value);

    render(<GroupSettlementView unread={null} groupId={groupId} snapshot={value} meId={me.id} />);

    const transfers = screen.getByRole("region", { name: "Seus acertos" });
    expect(within(transfers).getAllByRole("button", { name: /^Pagar/ })).toHaveLength(2);

    await user.click(
      within(transfers).getByRole("button", { name: /Pagar.*59,00/ }),
    );

    const modalProps = pixModalProps.at(-1)!;
    expect(modalProps.mode).toBe("pay");
    expect(modalProps.recipientName).toBe("Carlos Souza");
    expect(modalProps.recipientUserId).toBe("user-3");
    expect(modalProps.groupId).toBe(groupId);

    await user.click(screen.getByTestId("mock-mark-paid"));

    await waitFor(() => {
      expect(recordSettlement).toHaveBeenCalledWith({
        groupId,
        operationId: "pix-operation",
        from: { kind: "user", id: "user-1" },
        toUserId: "user-3",
        amountCents: 1234,
      });
    });
  });

  it("opens PixQrModal in collect mode from my receivable rows", async () => {
    const user = userEvent.setup();
    const value = snapshot();
    seed(value, "user-2");

    render(<GroupSettlementView unread={null} groupId={groupId} snapshot={value} meId="user-2" />);

    const balance = screen.getByRole("region", { name: "Seu saldo" });
    expect(balance).toHaveTextContent(/Você recebe de Tiago\s*R\$\s21,00/);
    expect(screen.queryByRole("region", { name: "Seus acertos" })).not.toBeInTheDocument();

    await user.click(within(balance).getByRole("button", { name: /Cobrar.*21,00/ }));

    const modalProps = pixModalProps.at(-1)!;
    expect(modalProps.mode).toBe("collect");
    expect(modalProps.recipientName).toBe("Tiago Silva");
    expect(modalProps.recipientUserId).toBe("user-2");

    await user.click(screen.getByTestId("mock-mark-paid"));

    await waitFor(() => {
      expect(recordSettlement).toHaveBeenCalledWith({
        groupId,
        operationId: "pix-operation",
        from: { kind: "user", id: "user-1" },
        toUserId: "user-2",
        amountCents: 1234,
      });
    });
  });

  it("keeps third-party rows read-only", () => {
    const value = snapshot();
    seed(value);

    render(<GroupSettlementView unread={null} groupId={groupId} snapshot={value} meId={me.id} />);

    const row = screen.getByLabelText(
      "Outro pagamento: Dan Silva paga R$ 90,00 para Carlos Souza",
    );
    expect(row).toBeInTheDocument();
    expect(within(row).queryByRole("button")).not.toBeInTheDocument();
  });

  it("lets the accepted creditor record a partial receipt from the pinned guest", async () => {
    const user = userEvent.setup();
    const value = guestDebt();
    seed(value, "user-3");
    render(<GroupSettlementView unread={null} groupId={groupId} snapshot={value} meId="user-3" />);

    await user.click(screen.getByRole("button", { name: /^Recebi do convidado: Bruno/ }));
    const sheet = screen.getByRole("dialog", { name: "Registrar recebimento" });
    expect(within(sheet).getByText("Bruno")).toBeVisible();
    expect(within(sheet).queryByRole("radiogroup")).not.toBeInTheDocument();

    await user.click(within(sheet).getByRole("button", { name: "Outro valor" }));
    await user.click(within(sheet).getByRole("button", { name: /^Digitar outro valor/ }));
    const amount = within(sheet).getByRole("textbox", { name: "Valor recebido" });
    fireEvent.change(amount, { target: { value: "40,01" } });
    expect(within(sheet).getByRole("button", { name: /^Registrar/ })).toBeDisabled();
    fireEvent.change(amount, { target: { value: "12,34" } });
    await user.click(within(sheet).getByRole("button", { name: /^Registrar/ }));

    expect(recordSettlement).toHaveBeenCalledExactlyOnceWith({
      groupId,
      operationId: expect.any(String),
      from: { kind: "guest", id: guest.id },
      toUserId: "user-3",
      amountCents: 1234,
      allowOverpay: false,
    });
  });

  it("withdraws the guest receipt action when the money read goes stale", () => {
    const value = guestDebt();
    seed(value, "user-3");
    const view = (unread: string | null) => (
      <GroupSettlementView unread={unread} groupId={groupId} snapshot={value} meId="user-3" />
    );
    const page = render(view(null));
    expect(screen.getByRole("button", { name: /^Recebi do convidado: Bruno/ })).toBeInTheDocument();

    page.rerender(view("Saldo desatualizado"));
    expect(screen.queryByRole("button", { name: /^Recebi do convidado/ })).not.toBeInTheDocument();
  });

  it.each(["user-4", guest.id])("hides guest receipt actions from %s", (viewerId) => {
    const value = guestDebt();
    seed(value, viewerId);
    render(<GroupSettlementView unread={null} groupId={groupId} snapshot={value} meId={viewerId} />);

    expect(screen.queryByRole("button", { name: /^Recebi do convidado/ })).not.toBeInTheDocument();
  });

  it("hides guest receipt actions from a creditor with a pending invitation", () => {
    const value = guestDebt({
      members: [member("user-3", "carlos", "Carlos Souza", "invited")],
    });
    seed(value, "user-3");
    render(<GroupSettlementView unread={null} groupId={groupId} snapshot={value} meId="user-3" />);

    expect(screen.queryByRole("button", { name: /^Recebi do convidado/ })).not.toBeInTheDocument();
  });

  it("shows a former guest's frozen transfer and balance without an action", () => {
    const value = guestDebt({ guests: [], formerGuests: [guest] });
    seed(value, "user-3");
    render(<GroupSettlementView unread={null} groupId={groupId} snapshot={value} meId="user-3" />);

    const row = document.getElementById("transfer-guest-1-user-3")!;
    expect(within(row).getByText("Bruno")).toBeVisible();
    expect(within(row).getByText("Saldo congelado")).toBeVisible();
    expect(within(row).queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByText(/^Bruno paga R\$\s40,00, Saldo congelado$/)).toBeInTheDocument();
  });

  it("surfaces the claim refusal without falling back to the claimant's user account", async () => {
    const user = userEvent.setup();
    const value = guestDebt();
    seed(value, "user-3");
    vi.mocked(recordSettlement).mockRejectedValueOnce(new RequestError("guest_claimed"));
    const { rerender } = render(<GroupSettlementView unread={null} groupId={groupId} snapshot={value} meId="user-3" />);
    await user.click(screen.getByRole("button", { name: /^Recebi do convidado/ }));
    await user.click(screen.getByRole("button", { name: /^Registrar/ }));

    const refusal = "Esse convidado já foi vinculado a alguém do grupo.";
    expect(await screen.findByRole("alert")).toHaveTextContent(refusal);

    const claimed = guestDebt({
      guests: [],
      formerGuests: [guest],
      balances: [
        { kind: "user", participantId: "user-4", netCents: -4000 },
        { kind: "user", participantId: "user-3", netCents: 4000 },
      ],
      pairwiseEdges: [{ fromKind: "user", fromId: "user-4", toId: "user-3", amountCents: 4000 }],
    });
    act(() => seed(claimed, "user-3"));
    rerender(<GroupSettlementView unread={null} groupId={groupId} snapshot={claimed} meId="user-3" />);

    expect(screen.getByRole("alert")).toHaveTextContent(refusal);
    expect(screen.getByRole("button", { name: /^Registrar/ })).toBeDisabled();
    expect(recordSettlement).toHaveBeenCalledExactlyOnceWith({
      groupId,
      operationId: expect.any(String),
      from: { kind: "guest", id: guest.id },
      toUserId: "user-3",
      amountCents: 4000,
      allowOverpay: false,
    });
  });

  it("renders guest creditor rows as non-clickable 'Combinar fora do app'", () => {
    const guestSnapshot = snapshot({
      members: [
        member("user-3", "carlos", "Carlos Souza"),
      ],
      balances: [
        { kind: "user", participantId: "user-3", netCents: -4000 },
        { kind: "guest", participantId: "guest-1", netCents: 4000 },
      ],
      guests: [{ id: "guest-1", displayName: "Bruno", expenseId: "e1", billCount: 1 }],
      pairwiseEdges: [
        { fromKind: "user", fromId: "user-3", toId: "guest-1", amountCents: 4000 },
      ],
    });
    seed(guestSnapshot, "user-3");

    render(
      <GroupSettlementView unread={null} groupId={groupId} snapshot={guestSnapshot} meId="user-3" />,
    );

    const guestRow = document.getElementById("transfer-user-3-guest-1")!;
    expect(within(guestRow).getByText("Bruno")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Pagar/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Recebi do convidado/ })).not.toBeInTheDocument();
    expect(screen.getByText("Combinar fora do app")).toBeInTheDocument();
  });

  it("selecting a graph edge highlights and announces the matching transfer row", async () => {
    const value = snapshot();
    seed(value);

    render(
      <GroupSettlementView unread={null} groupId={groupId} snapshot={value} meId={me.id} />,
    );
    await userEvent.click(screen.getByText("Como os pagamentos se simplificam"));

    fireEvent.click(
      screen.getByRole("button", {
        name: `Dan Silva paga R$${NBSP}90,00 para Carlos Souza`,
      }),
    );
    expect(
      screen.getByText(
        "Transferência selecionada: Dan Silva paga R$ 90,00 para Carlos Souza",
      ),
    ).toBeInTheDocument();
  });

  it("keeps a row inert while the counterparty has not accepted the invitation", () => {
    const pending = snapshot({
      members: [
        member("user-1", "tiago", "Tiago Silva"),
        member("user-2", "bia", "Bia Costa", "invited"),
      ],
      balances: [
        { kind: "user", participantId: "user-1", netCents: -3000 },
        { kind: "user", participantId: "user-2", netCents: 3000 },
      ],
      pairwiseEdges: [
        { fromKind: "user", fromId: "user-1", toId: "user-2", amountCents: 3000 },
      ],
    });
    seed(pending);

    render(<GroupSettlementView unread={null} groupId={groupId} snapshot={pending} meId="user-1" />);

    const row = screen.getByLabelText(
      "Aguardando o convite: Tiago Silva paga R$ 30,00 para Bia Costa",
    );
    expect(within(row).queryByRole("button")).not.toBeInTheDocument();
    expect(within(row).getByText("Aguardando o convite")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Pagar/ })).not.toBeInTheDocument();
  });

  it("keeps a collectable row inert while the debtor has not accepted", () => {
    const pending = snapshot({
      members: [
        member("user-1", "tiago", "Tiago Silva"),
        member("user-2", "bia", "Bia Costa", "invited"),
      ],
      balances: [
        { kind: "user", participantId: "user-1", netCents: 3000 },
        { kind: "user", participantId: "user-2", netCents: -3000 },
      ],
      pairwiseEdges: [
        { fromKind: "user", fromId: "user-2", toId: "user-1", amountCents: 3000 },
      ],
    });
    seed(pending);

    render(<GroupSettlementView unread={null} groupId={groupId} snapshot={pending} meId="user-1" />);

    expect(screen.queryByRole("button", { name: /^Cobrar/ })).not.toBeInTheDocument();
    expect(
      screen.getByLabelText("Aguardando o convite: Bia Costa paga R$ 30,00 para Tiago Silva"),
    ).toBeInTheDocument();
  });

  it("offers both directions once the counterparty has accepted", () => {
    const accepted = snapshot({
      members: [member("user-1", "tiago", "Tiago Silva"), member("user-2", "bia", "Bia Costa")],
      balances: [
        { kind: "user", participantId: "user-1", netCents: -3000 },
        { kind: "user", participantId: "user-2", netCents: 3000 },
      ],
      pairwiseEdges: [
        { fromKind: "user", fromId: "user-1", toId: "user-2", amountCents: 3000 },
      ],
    });
    seed(accepted);

    render(<GroupSettlementView unread={null} groupId={groupId} snapshot={accepted} meId="user-1" />);

    expect(within(screen.getByRole("region", { name: "Seu saldo" })).getByRole("button", { name: /^Pagar/ })).toBeInTheDocument();
    expect(screen.queryByText("Aguardando o convite")).not.toBeInTheDocument();
  });

  it("renders a transfer to a former member with their name and no payment actions", () => {
    const jennie = { id: "user-9", handle: "jennie", name: "Jennie Kim", avatarUrl: null, isBot: false };
    const value = snapshot({
      members: [
        member("user-1", "tiago", "Tiago Silva"),
        member("user-2", "bia", "Bia Costa"),
      ],
      balances: [
        { kind: "user", participantId: "user-1", netCents: -4143 },
        { kind: "user", participantId: "user-9", netCents: 4143 },
      ],
      guests: [],
      pairwiseEdges: [
        { fromKind: "user", fromId: "user-1", toId: "user-9", amountCents: 4143 },
      ],
      formerMembers: [jennie],
    });
    seed(value);

    render(<GroupSettlementView unread={null} groupId={groupId} snapshot={value} meId={me.id} />);

    const row = document.getElementById("transfer-user-1-user-9")!;
    expect(within(row).getByTitle("Jennie Kim")).toBeInTheDocument();
    expect(within(row).getByText("saiu do grupo")).toBeInTheDocument();
    expect(within(row).queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Pagar/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Cobrar/ })).not.toBeInTheDocument();
    expect(screen.queryByTestId("mock-mark-paid")).not.toBeInTheDocument();
  });

  it("keeps an open payment while the balances cannot be read", async () => {
    const user = userEvent.setup();
    const value = snapshot();
    seed(value);
    const view = (unread: string | null) => (
      <GroupSettlementView unread={unread} groupId={groupId} snapshot={value} meId={me.id} />
    );
    const page = render(view(null));
    await user.click(screen.getByRole("button", { name: /Pagar.*59,00/ }));
    const payment = await screen.findByTestId("mock-mark-paid");

    page.rerender(view("Não abriu"));
    expect(screen.getByText("Não abriu")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Seu saldo" })).not.toBeInTheDocument();
    expect(payment).toBeInTheDocument();

    page.rerender(view(null));
    expect(screen.getByRole("region", { name: "Seu saldo" })).toBeInTheDocument();
    expect(payment).toBeInTheDocument();
  });

  it("celebrates the last debt once, not again after a failed read", () => {
    const owing = snapshot();
    const settled = snapshot({ balances: [], pairwiseEdges: [] });
    const view = (value: GroupSnapshot, unread: string | null) => (
      <GroupSettlementView unread={unread} groupId={groupId} snapshot={value} meId={me.id} />
    );
    seed(owing);
    const page = render(view(owing, "Carregando"));
    page.rerender(view(owing, null));
    page.rerender(view(settled, null));
    expect(screen.getByText("brinde tocando")).toBeInTheDocument();

    page.rerender(view(settled, "Não abriu"));
    page.rerender(view(settled, null));
    expect(screen.getByText("caneca parada")).toBeInTheDocument();
  });

  it("shows only the settled state when every balance is zero", () => {
    const settled = snapshot({
      balances: [{ kind: "user", participantId: "user-1", netCents: 0 }],
      pairwiseEdges: [],
    });
    seed(settled);

    render(<GroupSettlementView unread={null} groupId={groupId} snapshot={settled} meId={me.id} />);

    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Saldo de cada um" })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("group", { name: "Grafo de dívidas" }),
    ).not.toBeInTheDocument();
  });
});
