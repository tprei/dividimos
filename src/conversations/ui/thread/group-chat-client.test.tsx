import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GroupChatClient } from "./group-chat-client";
import { LOCKED_GROUP_TITLE } from "@/keys/ui/locked-group-notice";
import { MONEY_READ_LABEL } from "@/groups/ui/money-read-state";
import { emptyGroupLedgerState, type SettlementFoldEntry } from "@/ledger/domain/fold";
import { clearAttemptIds, forgetLandedAttemptIds } from "@/ledger/infrastructure/attempt-storage";
import { RequestError } from "@/shared/kernel/request-error";
import { unarchiveGroup } from "@/groups/application/archive-group";
import { useAppStore } from "@/store/app-store";
import { conversationReadKey } from "@/store/read-keys";
import { useKeyStore } from "@/keys/application/keys-store";
import type { GroupEvent } from "@/conversations/domain/message";
import type { ChatMessage } from "@/groups/domain/message";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { LedgerReadStatus } from "@/ledger/domain/read-status";
import type { Me } from "@/people/domain/person";

const mutations = vi.hoisted(() => ({
  sendMessage: vi.fn().mockResolvedValue({ id: "message-ack" }),
  markRead: vi.fn().mockResolvedValue(undefined),
  recordSettlement: vi.fn(),
  abandonChatDraft: vi.fn(),
  isChatDraftRevoked: vi.fn(() => false),
}));
vi.mock("@/groups/application/load-group", () => refresh);
vi.mock("@/conversations/application/send-message", () => mutations);
vi.mock("@/conversations/application/mark-read", () => mutations);
vi.mock("@/settlements/application/save-payment", () => mutations);

const refresh = vi.hoisted(() => ({
  loadConversation: vi.fn().mockResolvedValue(undefined),
  loadGroup: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/conversations/application/load-conversation", () => refresh);

const realtime = vi.hoisted(() => ({
  subscribeChat: vi.fn(() => vi.fn()),
}));
vi.mock("@/conversations/application/live-chat", () => realtime);

const chatReconcile = vi.hoisted(() => ({ catchUpChat: vi.fn() }));
vi.mock("@/conversations/application/catch-up-chat", () => chatReconcile);

const mutationsGroup = vi.hoisted(() => ({
  unarchiveGroup: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/groups/application/archive-group", () => mutationsGroup);

vi.mock("react-hot-toast", () => ({
  default: { error: vi.fn(), success: vi.fn() },
}));

const mockPush = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ back: vi.fn(), push: mockPush }),
  useParams: () => ({ id: "group-1" }),
}));

const mockAccept = vi.fn().mockResolvedValue(undefined);
const mockDecline = vi.fn();
const invitations = vi.hoisted((): { pendingGroupId: string | null } => ({ pendingGroupId: null }));
vi.mock("@/groups/ui/list/use-invitation-actions", () => ({
  useInvitationActions: () => ({
    accept: mockAccept,
    decline: mockDecline,
    pendingGroupId: invitations.pendingGroupId,
  }),
}));

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: { children: React.ReactNode; href: string; [key: string]: unknown }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const me: Me = {
  id: "user-me",
  handle: "alice",
  name: "Alice Souza",
  avatarUrl: null,
  isBot: false,
  email: "alice@example.com",
  onboarded: true,
  notificationPreferences: {},
};

const carol = {
  id: "user-carol",
  handle: "carol",
  name: "Carol Souza",
  avatarUrl: null,
  isBot: false,
};

const READY: LedgerReadStatus = { kind: "ready", lastSeq: 1 };
const FAILED: LedgerReadStatus = { kind: "error", code: "network" };
const LOCKED: LedgerReadStatus = { kind: "locked", blockedAtSeq: 3 };

function makeSnapshot(overrides: Partial<GroupSnapshot> = {}): GroupSnapshot {
  return {
    group: {
      id: "group-1",
      kind: "group",
      name: "Churrasco",
      creatorId: me.id,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00Z",
    },
    dmState: "normal",
    dmCounterparty: null,
    members: [
      {
        groupId: "group-1",
        userId: me.id,
        status: "accepted",
        invitedBy: null,
        acceptedAt: null,
        user: me,
      },
      {
        groupId: "group-1",
        userId: carol.id,
        status: "accepted",
        invitedBy: null,
        acceptedAt: null,
        user: carol,
      },
    ],
    balances: [],
    guests: [],
    settlements: [],
    recentExpenses: [],
    lastEventId: 0,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: "2026-01-01T00:00:00Z",
    expenseCount: 0,
    pairwiseEdges: [],
    archivedAt: null,
    formerGuests: [],
    formerMembers: [],
    financialHistorySharedAt: null,
    ...overrides,
  };
}

function seed(
  snapshot: GroupSnapshot,
  messages: ChatMessage[] = [],
  readableThroughMessageId: string | null = null,
  events: GroupEvent[] = [],
): void {
  useAppStore.setState({
    hydrated: true,
    me,
    groups: { [snapshot.group.id]: snapshot },
    groupOrder: [snapshot.group.id],
    ledgerRead: { [snapshot.group.id]: READY },
    conversations: {
      [snapshot.group.id]: {
        messages,
        events,
        messageCursor: null,
        messagesComplete: true,
        eventCursor: null,
        eventsComplete: true,
        readWatermark: null,
        reconcile: { status: "ready", readableThroughMessageId },
      },
    },
  });
}

function settledPayment(operationId: string): SettlementFoldEntry {
  return {
    seq: 1,
    settlementId: operationId,
    operationId,
    fromKind: "user",
    fromId: me.id,
    toUserId: carol.id,
    authorId: me.id,
    amountCents: 1200,
    allowOverpay: false,
    createdAt: "2026-01-01T10:00:00Z",
    valid: true,
    reason: null,
    voided: false,
    voidSeq: null,
    voidedAt: null,
    voidedBy: null,
  };
}

const openMenu = () => fireEvent.click(screen.getByRole("button", { name: "Adicionar" }));

function openPayment() {
  openMenu();
  fireEvent.click(screen.getByRole("button", { name: "Registrar pagamento" }));
}

/** The dialog starts at the whole debt; the exact amount sits behind "Outro" and its number. */
function typePayment(value: string) {
  const other = screen.queryByRole("button", { name: /^Outro valor/ });
  if (other) fireEvent.click(other);
  const number = screen.queryByRole("button", { name: /^Digitar outro valor/ });
  if (number) fireEvent.click(number);
  fireEvent.change(screen.getByRole("textbox", { name: "Valor do pagamento" }), { target: { value } });
}

describe("GroupChatClient", () => {
  beforeEach(() => {
    useAppStore.getState().reset();
    useKeyStore.getState().reset();
    vi.clearAllMocks();
    invitations.pendingGroupId = null;
    clearAttemptIds();
    Object.defineProperty(document, "visibilityState", {
      value: "visible",
      configurable: true,
    });
  });

  it("shows the failure with a retry, not the empty state, when the first history read fails", () => {
    seed(makeSnapshot());
    useAppStore.setState({
      conversations: {},
      reads: { [conversationReadKey("group-1")]: { status: "error", code: "network" } },
    });
    render(<GroupChatClient groupId="group-1" />);
    expect(screen.queryByText("Nenhuma mensagem")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(chatReconcile.catchUpChat).toHaveBeenCalledWith("group-1");

    act(() => {
      useAppStore.setState({ reads: { [conversationReadKey("group-1")]: { status: "loading" } } });
    });
    expect(screen.getByRole("button", { name: "Tentando…" })).toBeDisabled();
  });

  it("shows a chat skeleton, not the empty state, before the history has loaded", () => {
    seed(makeSnapshot());
    useAppStore.setState({ conversations: {} });

    render(<GroupChatClient groupId="group-1" />);

    expect(screen.getByRole("status", { name: "Carregando mensagens" })).toBeInTheDocument();
    expect(screen.queryByText("Nenhuma mensagem")).not.toBeInTheDocument();
  });

  it("renders the group timeline and identity", () => {
    const message: ChatMessage = {
      id: "message-1",
      clientId: "client-1",
      groupId: "group-1",
      senderId: carol.id,
      content: "Levo o carvão",
      erased: false,
      createdAt: "2026-01-01T10:00:00Z",
      sender: carol,
    };
    seed(makeSnapshot(), [message]);

    render(<GroupChatClient groupId="group-1" />);

    expect(screen.getByText("Churrasco")).toBeDefined();
    expect(screen.getByText("Levo o carvão")).toBeDefined();
    expect(screen.getByRole("link", { name: "Ver grupo" }).getAttribute("href")).toBe(
      "/app/groups/group-1",
    );
  });

  it("shows the viewer's debt with Pagar beside it, and everything money behind the plus", () => {
    seed(
      makeSnapshot({
        balances: [
          { kind: "user", participantId: me.id, netCents: -2500 },
          { kind: "user", participantId: carol.id, netCents: 2500 },
        ],
      }),
    );

    render(<GroupChatClient groupId="group-1" />);

    expect(screen.getByText("Você deve").parentElement?.textContent).toMatch(/R\$\s25,00/);
    expect(screen.getByRole("button", { name: /^Pagar R\$\s25,00$/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Registrar pagamento" })).toBeNull();
    openMenu();
    const menu = within(screen.getByRole("dialog", { name: "Adicionar" }));
    expect(menu.getAllByRole("button").map((item) => item.textContent)).toEqual([
      "Dividir conta", "Nova cobrança", "Registrar pagamento",
    ]);
  });

  it("offers Cobrar when the group owes the viewer, and nothing when nobody owes", () => {
    seed(
      makeSnapshot({
        balances: [
          { kind: "user", participantId: me.id, netCents: 2500 },
          { kind: "user", participantId: carol.id, netCents: -2500 },
        ],
      }),
    );
    const page = render(<GroupChatClient groupId="group-1" />);
    expect(screen.getByRole("button", { name: /^Cobrar R\$\s25,00$/ })).toBeInTheDocument();
    page.unmount();

    seed(makeSnapshot());
    render(<GroupChatClient groupId="group-1" />);
    expect(screen.queryByRole("button", { name: /Cobrar|Pagar/ })).toBeNull();
  });

  it.each([["fact_rejected", true], ["network", false]] as const)(
    "retries a payment with the right operation id after %s",
    async (code, newOperation) => {
      seed(makeSnapshot({
        balances: [
          { kind: "user", participantId: me.id, netCents: -2500 },
          { kind: "user", participantId: carol.id, netCents: 2500 },
        ],
      }));
      mutations.recordSettlement.mockRejectedValueOnce(new RequestError(code)).mockResolvedValueOnce({});
      render(<GroupChatClient groupId="group-1" />);

      openPayment();
      typePayment("12,00");
      const confirm = screen.getByTestId("group-payment-confirm");
      fireEvent.click(confirm);
      await waitFor(() => expect(confirm).toBeEnabled());
      fireEvent.click(confirm);
      await waitFor(() => expect(mutations.recordSettlement).toHaveBeenCalledTimes(2));

      const [[first], [retry]] = mutations.recordSettlement.mock.calls;
      expect(retry.operationId !== first.operationId).toBe(newOperation);
    },
  );

  it("keeps a payment's operation id when the amount changes after a network error", async () => {
    seed(
      makeSnapshot({
        balances: [
          { kind: "user", participantId: me.id, netCents: -2500 },
          { kind: "user", participantId: carol.id, netCents: 2500 },
        ],
      }),
    );
    mutations.recordSettlement.mockRejectedValueOnce(new RequestError("network")).mockResolvedValueOnce({});
    render(<GroupChatClient groupId="group-1" />);

    openPayment();
    typePayment("12,00");
    const confirm = screen.getByTestId("group-payment-confirm");
    fireEvent.click(confirm);
    await waitFor(() => expect(confirm).toBeEnabled());
    typePayment("15,00");
    fireEvent.click(screen.getByTestId("group-payment-confirm"));
    await waitFor(() => expect(mutations.recordSettlement).toHaveBeenCalledTimes(2));

    const [[first], [retry]] = mutations.recordSettlement.mock.calls;
    expect(retry.amountCents).toBe(1500);
    expect(retry.operationId).toBe(first.operationId);
  });

  it("reuses the operation id of an unanswered payment after the page remounts", async () => {
    seed(
      makeSnapshot({
        balances: [
          { kind: "user", participantId: me.id, netCents: -2500 },
          { kind: "user", participantId: carol.id, netCents: 2500 },
        ],
      }),
    );
    mutations.recordSettlement.mockRejectedValueOnce(new RequestError("network")).mockResolvedValueOnce({});
    const page = render(<GroupChatClient groupId="group-1" />);

    openPayment();
    typePayment("12,00");
    const confirm = screen.getByTestId("group-payment-confirm");
    fireEvent.click(confirm);
    await waitFor(() => expect(confirm).toBeEnabled());
    page.unmount();

    render(<GroupChatClient groupId="group-1" />);
    openPayment();
    typePayment("12,00");
    fireEvent.click(screen.getByTestId("group-payment-confirm"));
    await waitFor(() => expect(mutations.recordSettlement).toHaveBeenCalledTimes(2));

    const [[first], [retry]] = mutations.recordSettlement.mock.calls;
    expect(retry.operationId).toBe(first.operationId);
  });

  it("starts a payment over with a new operation id once the ledger shows the first one landed", async () => {
    seed(
      makeSnapshot({
        balances: [
          { kind: "user", participantId: me.id, netCents: -2500 },
          { kind: "user", participantId: carol.id, netCents: 2500 },
        ],
      }),
    );
    mutations.recordSettlement.mockRejectedValueOnce(new RequestError("network")).mockResolvedValueOnce({});
    const page = render(<GroupChatClient groupId="group-1" />);

    openPayment();
    typePayment("12,00");
    const confirm = screen.getByTestId("group-payment-confirm");
    fireEvent.click(confirm);
    await waitFor(() => expect(confirm).toBeEnabled());
    page.unmount();

    const [[landed]] = mutations.recordSettlement.mock.calls;
    forgetLandedAttemptIds(me.id, "group-1", {
      ...emptyGroupLedgerState("group-1"),
      settlements: new Map([[landed.operationId, settledPayment(landed.operationId)]]),
    });

    render(<GroupChatClient groupId="group-1" />);
    openPayment();
    typePayment("12,00");
    fireEvent.click(screen.getByTestId("group-payment-confirm"));
    await waitFor(() => expect(mutations.recordSettlement).toHaveBeenCalledTimes(2));

    const [, [retry]] = mutations.recordSettlement.mock.calls;
    expect(retry.operationId).not.toBe(landed.operationId);
  });

  it.each([
    ["a new", "showed the first payment before it was reopened", "before", true],
    ["the same", "shows the first payment after it was reopened", "after", false],
    ["the same", "has not shown the first payment", "never", false],
  ] as const)(
    "sends %s operation id from a reopened sheet when the ledger %s",
    async (_id, _ledger, landedShown, newOperation) => {
      seed(
        makeSnapshot({
          balances: [
            { kind: "user", participantId: me.id, netCents: -2500 },
            { kind: "user", participantId: carol.id, netCents: 2500 },
          ],
        }),
      );
      mutations.recordSettlement.mockRejectedValueOnce(new RequestError("network")).mockResolvedValueOnce({});
      render(<GroupChatClient groupId="group-1" />);

      openPayment();
      typePayment("12,00");
      const confirm = screen.getByTestId("group-payment-confirm");
      fireEvent.click(confirm);
      await waitFor(() => expect(confirm).toBeEnabled());
      const [[first]] = mutations.recordSettlement.mock.calls;
      const showLanded = () =>
        forgetLandedAttemptIds(me.id, "group-1", {
          ...emptyGroupLedgerState("group-1"),
          settlements: new Map([[first.operationId, settledPayment(first.operationId)]]),
        });
      if (landedShown === "before") showLanded();

      fireEvent.click(screen.getByRole("button", { name: "Fechar diálogo" }));
      fireEvent.click(await screen.findByRole("button", { name: "Descartar" }));
      await waitFor(() => expect(screen.queryByTestId("group-payment-sheet")).not.toBeInTheDocument());

      openPayment();
      typePayment("12,00");
      if (landedShown === "after") showLanded();
      fireEvent.click(screen.getByTestId("group-payment-confirm"));
      await waitFor(() => expect(mutations.recordSettlement).toHaveBeenCalledTimes(2));

      const [, [next]] = mutations.recordSettlement.mock.calls;
      expect(next.operationId !== first.operationId).toBe(newOperation);
    },
  );

  it("hides balances, payment and financial events while the group is locked", () => {
    const dinner: GroupEvent = {
      id: 1,
      groupId: "group-1",
      actorId: me.id,
      kind: "expense_created",
      expenseId: "e-1",
      settlementId: null,
      subjectUserId: null,
      payload: { totalCents: 5000, title: "Jantar" },
      createdAt: "2026-01-01T11:00:00Z",
      actor: me,
      expenseTitle: "Jantar",
    };
    seed(
      makeSnapshot({
        balances: [
          { kind: "user", participantId: me.id, netCents: -2500 },
          { kind: "user", participantId: carol.id, netCents: 2500 },
        ],
      }),
      [],
      null,
      [dinner],
    );
    act(() => useKeyStore.setState({ lockedGroupIds: ["group-1"] }));

    render(<GroupChatClient groupId="group-1" />);

    expect(screen.getByRole("heading", { name: LOCKED_GROUP_TITLE })).toBeInTheDocument();
    expect(screen.queryByText("Você deve")).toBeNull();
    expect(screen.queryByText("Jantar")).toBeNull();
    expect(screen.queryByRole("button", { name: "Adicionar" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Pagar/ })).toBeNull();

    act(() => useKeyStore.setState({ lockedGroupIds: [] }));

    expect(screen.getByText("Você deve")).toBeInTheDocument();
    expect(screen.getByText("Jantar")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Adicionar" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Pagar/ })).toBeInTheDocument();
  });

  it("holds the balance strip and payment until the group's money is ready", () => {
    seed(
      makeSnapshot({
        balances: [
          { kind: "user", participantId: me.id, netCents: -2500 },
          { kind: "user", participantId: carol.id, netCents: 2500 },
        ],
      }),
    );
    useAppStore.setState({ ledgerRead: {} });

    render(<GroupChatClient groupId="group-1" />);

    expect(screen.getByText(MONEY_READ_LABEL.loading)).toBeInTheDocument();
    expect(screen.queryByText("Você deve")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Pagar/ })).toBeNull();
    openMenu();
    const menu = within(screen.getByRole("dialog", { name: "Adicionar" }));
    expect(menu.getByRole("button", { name: "Dividir conta" })).toBeInTheDocument();
    expect(menu.queryByRole("button", { name: "Registrar pagamento" })).toBeNull();

    act(() => {
      useAppStore.setState({ ledgerRead: { "group-1": READY } });
    });

    expect(screen.getByText("Você deve").parentElement?.textContent).toMatch(/R\$\s25,00/);
    expect(screen.getByRole("button", { name: "Registrar pagamento" })).toBeInTheDocument();
  });

  it("retries the group read from the strip when its money failed to open", () => {
    seed(
      makeSnapshot({
        balances: [
          { kind: "user", participantId: me.id, netCents: -2500 },
          { kind: "user", participantId: carol.id, netCents: 2500 },
        ],
      }),
    );
    useAppStore.setState({ ledgerRead: { "group-1": FAILED } });

    render(<GroupChatClient groupId="group-1" />);

    expect(screen.queryByRole("button", { name: /^Pagar/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(refresh.loadGroup).toHaveBeenCalledExactlyOnceWith("group-1");
  });

  it("keeps a payment being typed, amount and all, while the balances fail to open", async () => {
    seed(
      makeSnapshot({
        balances: [
          { kind: "user", participantId: me.id, netCents: -2500 },
          { kind: "user", participantId: carol.id, netCents: 2500 },
        ],
      }),
    );
    mutations.recordSettlement.mockImplementationOnce(async () => {
      useAppStore.setState({ ledgerRead: { "group-1": FAILED } });
      throw new RequestError("network");
    });
    render(<GroupChatClient groupId="group-1" />);
    openPayment();
    typePayment("12,00");
    fireEvent.click(screen.getByTestId("group-payment-confirm"));

    expect(await screen.findByText("Não deu para falar com o servidor. Tente de novo.")).toBeInTheDocument();
    expect(screen.getByText(MONEY_READ_LABEL.error)).toBeInTheDocument();
    expect(screen.getByTestId("group-payment-confirm")).toHaveTextContent(/^Registrar R\$\s12,00$/);

    act(() => {
      useAppStore.setState({ ledgerRead: { "group-1": READY } });
    });
    mutations.recordSettlement.mockResolvedValueOnce({});
    fireEvent.click(screen.getByTestId("group-payment-confirm"));
    await waitFor(() => expect(screen.queryByTestId("group-payment-sheet")).not.toBeInTheDocument());
    const [[first], [retry]] = mutations.recordSettlement.mock.calls;
    expect(retry).toMatchObject({ amountCents: 1200, operationId: first.operationId });
  });

  it("keeps the Pix dialog and the half chosen in it while the balances fail to open", async () => {
    seed(
      makeSnapshot({
        balances: [
          { kind: "user", participantId: me.id, netCents: -2500 },
          { kind: "user", participantId: carol.id, netCents: 2500 },
        ],
      }),
    );
    render(<GroupChatClient groupId="group-1" />);
    fireEvent.click(screen.getByRole("button", { name: /^Pagar/ }));
    fireEvent.click(await screen.findByRole("button", { name: /^Metade R\$\s12,50$/ }));

    act(() => {
      useAppStore.setState({ ledgerRead: { "group-1": FAILED } });
    });

    expect(screen.getByText(MONEY_READ_LABEL.error)).toBeInTheDocument();
    expect(screen.queryByText("Você deve")).toBeNull();
    expect(screen.getByRole("button", { name: /^Metade R\$\s12,50$/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("shows a locked group read in the strip without a balance or payment", () => {
    seed(
      makeSnapshot({
        balances: [
          { kind: "user", participantId: me.id, netCents: -2500 },
          { kind: "user", participantId: carol.id, netCents: 2500 },
        ],
      }),
    );
    useAppStore.setState({ ledgerRead: { "group-1": LOCKED } });

    render(<GroupChatClient groupId="group-1" />);

    expect(screen.getByText(LOCKED_GROUP_TITLE)).toBeInTheDocument();
    expect(screen.queryByText("Você deve")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Pagar/ })).toBeNull();
  });

  it("shows the archived banner and unarchives through the mutation", async () => {
    seed(makeSnapshot({ archivedAt: "2026-09-10T08:00:00.000Z" }));

    render(<GroupChatClient groupId="group-1" />);

    expect(screen.getByText("Grupo arquivado")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Desarquivar" }));

    await waitFor(() => {
      expect(unarchiveGroup).toHaveBeenCalledWith("group-1");
    });
  });

  it("sends a message through the group mutation", async () => {
    seed(makeSnapshot());

    render(<GroupChatClient groupId="group-1" />);

    const input = screen.getByPlaceholderText("Mensagem");
    fireEvent.change(input, { target: { value: "Olá grupo!" } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar mensagem" }));

    await waitFor(() => {
      expect(mutations.sendMessage).toHaveBeenCalledWith("group-1", "Olá grupo!", expect.any(String));
    });
  });

  it("acknowledges the newest incoming message when an unread group opens", async () => {
    const older: ChatMessage = {
      id: "message-1",
      clientId: "client-1",
      groupId: "group-1",
      senderId: carol.id,
      content: "Primeira",
      erased: false,
      createdAt: "2026-01-01T10:00:00Z",
      sender: carol,
    };
    const newest: ChatMessage = {
      ...older,
      id: "message-2",
      clientId: "client-2",
      content: "Segunda",
      createdAt: "2026-01-01T11:00:00Z",
    };
    seed(makeSnapshot({ unreadCount: 4 }), [older, newest], "message-2");

    render(<GroupChatClient groupId="group-1" />);

    await waitFor(() => {
      // A watermark, not a wall-clock read: the receipt names the message.
      expect(mutations.markRead).toHaveBeenCalledWith("group-1", "message-2");
    });
  });

  it("acknowledges nothing when the group holds no incoming message", async () => {
    seed(makeSnapshot({ unreadCount: 4 }));

    render(<GroupChatClient groupId="group-1" />);

    // Give the read effect a chance to run before asserting it did not.
    await waitFor(() => {
      expect(screen.getByRole("link", { name: "Ver grupo" })).toBeInTheDocument();
    });
    expect(mutations.markRead).not.toHaveBeenCalled();
  });

  it("acknowledges a boundary once across a refresh that leaves it unchanged", async () => {
    const older: ChatMessage = {
      id: "message-1",
      clientId: "client-1",
      groupId: "group-1",
      senderId: carol.id,
      content: "Primeira",
      erased: false,
      createdAt: "2026-01-01T10:00:00Z",
      sender: carol,
    };
    const newest: ChatMessage = {
      ...older,
      id: "message-2",
      clientId: "client-2",
      content: "Segunda",
      createdAt: "2026-01-01T11:00:00Z",
    };
    seed(makeSnapshot({ unreadCount: 4 }), [older, newest], "message-2");

    render(<GroupChatClient groupId="group-1" />);

    await waitFor(() => {
      expect(mutations.markRead).toHaveBeenCalledWith("group-1", "message-2");
    });
    act(() => {
      seed(makeSnapshot({ unreadCount: 4 }), [older, newest], "message-2");
    });

    expect(mutations.markRead).toHaveBeenCalledTimes(1);
  });
  it("holds both answers to the invitation while one is on its way", () => {
    invitations.pendingGroupId = "group-1";
    seed(
      makeSnapshot({
        members: [
          {
            groupId: "group-1",
            userId: me.id,
            status: "invited",
            invitedBy: null,
            acceptedAt: null,
            user: me,
          },
        ],
      }),
    );

    render(<GroupChatClient groupId="group-1" />);

    expect(screen.getByRole("button", { name: "Aceitar" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Recusar" })).toBeDisabled();
  });

  it("shows the invitation in place of the chat until it is answered", () => {
    const snapshot = makeSnapshot({
      members: [
        {
          groupId: "group-1",
          userId: me.id,
          status: "invited",
          invitedBy: null,
          acceptedAt: null,
          user: me,
        },
      ],
    });
    seed(snapshot);

    render(<GroupChatClient groupId="group-1" />);
    expect(screen.getByText("Te convidaram pro grupo.")).toBeInTheDocument();
    expect(screen.queryByPlaceholderText("Mensagem")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Aceitar" }));
    expect(mockAccept).toHaveBeenCalledWith("group-1");

    fireEvent.click(screen.getByRole("button", { name: "Recusar" }));
    expect(mockDecline).toHaveBeenCalledWith("group-1", expect.any(Function));
  });
});
