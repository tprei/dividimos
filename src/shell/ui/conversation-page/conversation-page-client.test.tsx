import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSyncExternalStore } from "react";
import { ConversationPageClient } from "./conversation-page-client";
import { chargeAttempts, draftAttempts, splitAttempts } from "@/conversations/application/quick-expense-attempts";
import { useAppStore } from "@/store/app-store";
import { conversationReadKey } from "@/store/read-keys";
import { LOCKED_GROUP_TITLE } from "@/keys/ui/locked-group-notice";
import { MONEY_READ_LABEL } from "@/groups/ui/money-read-state";
import { useKeyStore } from "@/keys/application/keys-store";
import { emptyGroupLedgerState } from "@/ledger/domain/fold";
import { clearAttemptIds, forgetLandedAttemptIds } from "@/ledger/infrastructure/attempt-storage";
import { RequestError } from "@/shared/kernel/request-error";
import type { TypedExpense } from "@/expenses/domain/parsed-expense";
import type { GroupEvent } from "@/conversations/domain/message";
import type { ChatMessage } from "@/groups/domain/message";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { LedgerReadStatus } from "@/ledger/domain/read-status";
import type { Me } from "@/people/domain/person";
import type * as StartDirectMessage from "@/groups/application/start-direct-message";
const mutations = vi.hoisted(() => ({
  sendMessage: vi.fn().mockResolvedValue({ id: "msg-ack" }),
  markRead: vi.fn().mockResolvedValue(undefined),
  createExpense: vi.fn().mockResolvedValue({ expenseId: "exp-ack" }),
  abandonChatDraft: vi.fn(),
  isChatDraftRevoked: vi.fn(() => false),
}));
vi.mock("@/groups/application/start-direct-message", async (importOriginal) => ({
  ...(await importOriginal<typeof StartDirectMessage>()),
  ...mutationsGroup,
}));
vi.mock("@/groups/application/load-group", () => refresh);
vi.mock("@/groups/application/load-shared-spending", () => refresh);
vi.mock("@/conversations/application/send-message", () => mutations);
vi.mock("@/conversations/application/mark-read", () => mutations);
vi.mock("@/expenses/application/save-expense", () => mutations);

const mutationsGroup = vi.hoisted(() => ({
  startDirectMessage: vi.fn().mockResolvedValue({ groupId: "dm-1", created: false }),
  acceptInvitation: vi.fn().mockResolvedValue({ eventId: 1 }),
  declineInvitation: vi.fn().mockResolvedValue({ eventId: 2 }),
  unarchiveGroup: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/groups/application/archive-group", () => mutationsGroup);
vi.mock("@/groups/application/answer-invitation", () => mutationsGroup);

const refresh = vi.hoisted(() => ({
  loadConversation: vi.fn().mockResolvedValue(undefined),
  loadGroup: vi.fn().mockResolvedValue(undefined),
  loadSharedSpending: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/conversations/application/load-conversation", () => refresh);

const realtime = vi.hoisted(() => ({
  subscribeChat: vi.fn(() => vi.fn()),
  catchUpChat: vi.fn(),
}));
vi.mock("@/conversations/application/live-chat", () => realtime);

const aiParse = vi.hoisted(() => ({
  result: null as TypedExpense | null,
  parse: vi.fn(),
  reset: vi.fn(),
}));
vi.mock("@/expenses/ui/use-ai-expense-parse", () => ({
  useAiExpenseParse: () => ({
    result: aiParse.result,
    parse: aiParse.parse,
    reset: aiParse.reset,
    isParsing: false,
    error: null,
  }),
}));

const URL_CHANGE = "test:urlchange";

function subscribeToUrl(notify: () => void) {
  window.addEventListener("popstate", notify);
  window.addEventListener(URL_CHANGE, notify);
  return () => {
    window.removeEventListener("popstate", notify);
    window.removeEventListener(URL_CHANGE, notify);
  };
}

function useLocationSearchParams() {
  return new URLSearchParams(useSyncExternalStore(subscribeToUrl, () => window.location.search));
}

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  useSearchParams: () => useLocationSearchParams(),
}));

/** Next syncs history.pushState/replaceState into useSearchParams; so does this. */
function syncHistoryWithSearchParams() {
  for (const method of ["pushState", "replaceState"] as const) {
    if (vi.isMockFunction(window.history[method])) continue;
    const original = window.history[method].bind(window.history);
    vi.spyOn(window.history, method).mockImplementation((data, unused, url) => {
      original(data, unused, url);
      window.dispatchEvent(new Event(URL_CHANGE));
    });
  }
}

vi.mock("next/link", () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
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

const counterparty = {
  id: "user-other",
  handle: "bob",
  name: "Bob Silva",
  avatarUrl: null,
  isBot: false,
};
const incomingMessage: ChatMessage = {
  id: "msg-incoming",
  clientId: "client-incoming",
  groupId: "dm-1",
  senderId: counterparty.id,
  content: "Oi, Alice!",
  erased: false,
  createdAt: "2026-01-01T00:01:00Z",
  sender: counterparty,
};

const READY: LedgerReadStatus = { kind: "ready", lastSeq: 1 };
const FAILED: LedgerReadStatus = { kind: "error", code: "network" };
const LOCKED: LedgerReadStatus = { kind: "locked", blockedAtSeq: 3 };

function makeDmSnapshot(overrides: Partial<GroupSnapshot> = {}): GroupSnapshot {
  return {
    group: {
      id: "dm-1",
      kind: "dm",
      name: "Bob Silva",
      creatorId: me.id,
      dmUserA: me.id,
      dmUserB: counterparty.id,
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00Z",
    },
    dmCounterparty: counterparty,
    dmState: "normal",
    members: [
      { groupId: "dm-1", userId: me.id, status: "accepted", invitedBy: null, acceptedAt: null, user: me },
      {
        groupId: "dm-1",
        userId: counterparty.id,
        status: "accepted",
        invitedBy: null,
        acceptedAt: null,
        user: counterparty,
      },
    ],
    balances: [],
    guests: [],
    settlements: [],
    recentExpenses: [],
    expenseCount: 0,
    lastEventId: 1,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: "2026-01-01T00:00:00Z",
    pairwiseEdges: [],
    archivedAt: null,
    formerGuests: [],
    formerMembers: [],
    financialHistorySharedAt: null,
    ...overrides,
  };
}

function seedDm(snapshot: GroupSnapshot, conversation: { messages: ChatMessage[]; events: GroupEvent[] }) {
  useAppStore.setState({
    hydrated: true,
    me,
    groups: { [snapshot.group.id]: snapshot },
    groupOrder: [snapshot.group.id],
    ledgerRead: { [snapshot.group.id]: READY },
    conversations: {
      [snapshot.group.id]: {
        messages: conversation.messages,
        events: conversation.events,
        messageCursor: null,
        messagesComplete: true,
        eventCursor: null,
        eventsComplete: true,
        readWatermark: null,
        reconcile: {
          status: "ready",
          // Mirrors the store reducer: with a complete history, the newest
          // incoming message is the acknowledgeable boundary.
          readableThroughMessageId: conversation.messages.filter((m) => m.senderId !== me.id).at(-1)?.id ?? null,
        },
      },
    },
  });
}
function aiDraft(overrides: Partial<TypedExpense> = {}): TypedExpense {
  return {
    title: "Jantar",
    amountCents: 10000,
    expenseType: "single_amount",
    splitType: "equal",
    allocations: [],
    items: [],
    participants: [],
    payerHandle: null,
    merchantName: null,
    confidence: "high",
    ...overrides,
  };
}

function openCharge() {
  fireEvent.click(screen.getByRole("button", { name: "Adicionar" }));
  fireEvent.click(screen.getByRole("button", { name: "Nova cobrança" }));
}

describe("ConversationPageClient", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useKeyStore.getState().reset();
    aiParse.result = null;
    clearAttemptIds();
    chargeAttempts.setState({ entries: {} });
    splitAttempts.setState({ entries: {} });
    draftAttempts.setState({ entries: {} });
    Object.defineProperty(document, "visibilityState", {
      value: "visible",
      configurable: true,
    });
  });

  it("shows a chat skeleton, not the empty state, before the history has ever loaded", () => {
    seedDm(makeDmSnapshot(), { messages: [], events: [] });
    useAppStore.setState({ conversations: {} });

    render(<ConversationPageClient counterpartyId={counterparty.id} />);

    expect(screen.getByRole("status", { name: "Carregando mensagens" })).toBeInTheDocument();
    expect(screen.queryByText("Nenhuma mensagem")).not.toBeInTheDocument();
  });

  it("shows the history retry instead of the skeleton when the first read failed", () => {
    seedDm(makeDmSnapshot(), { messages: [], events: [] });
    useAppStore.setState({
      conversations: {},
      reads: { [conversationReadKey("dm-1")]: { status: "error", code: "network" } },
    });

    render(<ConversationPageClient counterpartyId={counterparty.id} />);

    expect(screen.getByRole("button", { name: "Tentar novamente" })).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Carregando mensagens" })).not.toBeInTheDocument();
  });

  it("keeps Carregar anteriores pending until the older page settles", async () => {
    seedDm(makeDmSnapshot(), { messages: [incomingMessage], events: [] });
    useAppStore.setState((state) => ({
      conversations: {
        ...state.conversations,
        "dm-1": {
          ...state.conversations["dm-1"],
          messageCursor: { createdAt: "2026-01-01T00:00:00Z", id: "msg-older" },
        },
      },
    }));
    const older = Promise.withResolvers<void>();
    refresh.loadConversation.mockReturnValueOnce(older.promise);

    render(<ConversationPageClient counterpartyId={counterparty.id} />);
    fireEvent.click(screen.getByRole("button", { name: "Carregar anteriores" }));

    expect(screen.getByRole("button", { name: "Carregar anteriores" })).toBeDisabled();
    older.resolve();
    await waitFor(() => expect(screen.getByRole("button", { name: "Carregar anteriores" })).toBeEnabled());
  });

  it("keeps the resolve retry pending while the DM is requested again", async () => {
    const retry = Promise.withResolvers<{ groupId: string; created: boolean }>();
    mutationsGroup.startDirectMessage.mockRejectedValueOnce(new RequestError("network"));
    mutationsGroup.startDirectMessage.mockReturnValueOnce(retry.promise);
    seedDm(makeDmSnapshot(), { messages: [], events: [] });
    useAppStore.setState({ groups: {}, groupOrder: [] });

    render(<ConversationPageClient counterpartyId={counterparty.id} />);
    fireEvent.click(await screen.findByRole("button", { name: "Tentar novamente" }));

    expect(screen.getByRole("button", { name: "Tentando…" })).toBeDisabled();
    await act(async () => {
      retry.resolve({ groupId: "dm-1", created: false });
    });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Tentando…" })).not.toBeInTheDocument());
  });

  it("timeline merges messages and events by createdAt", () => {
    const message1: ChatMessage = {
      id: "m-1",
      clientId: "c-1",
      groupId: "dm-1",
      senderId: counterparty.id,
      content: "Primeira mensagem",
      erased: false,
      createdAt: "2026-01-01T10:00:00Z",
      sender: counterparty,
    };
    const event1: GroupEvent = {
      id: 1,
      groupId: "dm-1",
      actorId: me.id,
      kind: "expense_created",
      expenseId: "e-1",
      settlementId: null,
      subjectUserId: null,
      payload: { totalCents: 2000, title: "Café" },
      createdAt: "2026-01-01T11:00:00Z",
      actor: me,
      expenseTitle: "Café",
    };
    const message2: ChatMessage = {
      id: "m-2",
      clientId: "c-2",
      groupId: "dm-1",
      senderId: me.id,
      content: "Segunda mensagem",
      erased: false,
      createdAt: "2026-01-01T12:00:00Z",
      sender: me,
    };

    seedDm(makeDmSnapshot(), {
      messages: [message2, message1],
      events: [event1],
    });

    render(<ConversationPageClient counterpartyId={counterparty.id} />);

    expect(screen.getByText("Primeira mensagem")).toBeDefined();
    expect(screen.getByText("Café")).toBeDefined();
    expect(screen.getByText("Segunda mensagem")).toBeDefined();

    const text1 = screen.getByText("Primeira mensagem");
    const text2 = screen.getByText("Segunda mensagem");
    expect(text1.compareDocumentPosition(text2) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("says the chat is empty only after its first read finishes", () => {
    seedDm(makeDmSnapshot(), { messages: [], events: [] });
    const finishRead = (status: "loading" | "ready", messagesComplete: boolean) =>
      act(() => {
        useAppStore.setState(({ conversations }) => ({
          conversations: {
            ...conversations,
            "dm-1": {
              ...conversations["dm-1"],
              messagesComplete,
              reconcile: { status, readableThroughMessageId: null },
            },
          },
        }));
      });
    finishRead("loading", false);

    render(<ConversationPageClient counterpartyId={counterparty.id} />);
    expect(screen.queryByText("Nenhuma mensagem")).toBeNull();

    finishRead("ready", true);
    expect(screen.getByText("Nenhuma mensagem")).toBeInTheDocument();

    finishRead("loading", true);
    expect(screen.getByText("Nenhuma mensagem")).toBeInTheDocument();
  });

  it("shows the locked notice instead of balances and events until the keys open", () => {
    const dinner: GroupEvent = {
      id: 2,
      groupId: "dm-1",
      actorId: me.id,
      kind: "expense_created",
      expenseId: "e-2",
      settlementId: null,
      subjectUserId: null,
      payload: { totalCents: 5000, title: "Jantar" },
      createdAt: "2026-01-01T11:00:00Z",
      actor: me,
      expenseTitle: "Jantar",
    };
    act(() => useKeyStore.setState({ lockedGroupIds: ["dm-1"] }));
    seedDm(
      makeDmSnapshot({
        balances: [
          { kind: "user", participantId: me.id, netCents: -1200 },
          { kind: "user", participantId: counterparty.id, netCents: 1200 },
        ],
      }),
      { messages: [incomingMessage], events: [dinner] },
    );

    render(<ConversationPageClient counterpartyId={counterparty.id} />);

    expect(screen.getByRole("heading", { name: LOCKED_GROUP_TITLE })).toBeInTheDocument();
    expect(screen.getByText("Oi, Alice!")).toBeInTheDocument();
    expect(screen.queryByText("Jantar")).toBeNull();
    expect(screen.queryByText("Você deve")).toBeNull();
    expect(screen.getByPlaceholderText("Mensagem")).toBeInTheDocument();

    act(() => useKeyStore.setState({ lockedGroupIds: [] }));

    expect(screen.getByText("Você deve")).toBeInTheDocument();
    expect(screen.getByText("Jantar")).toBeInTheDocument();
  });

  it("keeps the thread when a locked chat with only money events fails to refresh", () => {
    act(() => useKeyStore.setState({ lockedGroupIds: ["dm-1"] }));
    seedDm(makeDmSnapshot(), {
      messages: [],
      events: [
        {
          id: 2,
          groupId: "dm-1",
          actorId: me.id,
          kind: "expense_created",
          expenseId: "e-2",
          settlementId: null,
          subjectUserId: null,
          payload: { totalCents: 5000, title: "Jantar" },
          createdAt: "2026-01-01T11:00:00Z",
          actor: me,
          expenseTitle: "Jantar",
        },
      ],
    });
    act(() => {
      useAppStore.setState({ reads: { [conversationReadKey("dm-1")]: { status: "error", code: "network" } } });
    });

    render(<ConversationPageClient counterpartyId={counterparty.id} />);

    expect(screen.getByText("Nenhuma mensagem")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tentar de novo" })).toBeNull();
  });

  it("holds the balance strip and pay button until the DM's money is ready", () => {
    seedDm(
      makeDmSnapshot({
        balances: [
          { kind: "user", participantId: me.id, netCents: -1200 },
          { kind: "user", participantId: counterparty.id, netCents: 1200 },
        ],
      }),
      { messages: [], events: [] },
    );
    useAppStore.setState({ ledgerRead: {} });

    render(<ConversationPageClient counterpartyId={counterparty.id} />);

    expect(screen.getByText(MONEY_READ_LABEL.loading)).toBeInTheDocument();
    expect(screen.queryByText("Você deve")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Pagar/ })).toBeNull();

    act(() => {
      useAppStore.setState({ ledgerRead: { "dm-1": READY } });
    });

    expect(screen.getByText("Você deve").parentElement?.textContent).toMatch(/R\$\s12,00/);
    expect(screen.getByRole("button", { name: /^Pagar/ })).toBeInTheDocument();
  });

  it("retries the DM read from the strip when its money failed to open", () => {
    seedDm(
      makeDmSnapshot({
        balances: [
          { kind: "user", participantId: me.id, netCents: -1200 },
          { kind: "user", participantId: counterparty.id, netCents: 1200 },
        ],
      }),
      { messages: [], events: [] },
    );
    useAppStore.setState({ ledgerRead: { "dm-1": FAILED } });

    render(<ConversationPageClient counterpartyId={counterparty.id} />);

    expect(screen.queryByText("Você deve")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(refresh.loadGroup).toHaveBeenCalledExactlyOnceWith("dm-1");
  });

  it("keeps the Pix dialog and the half chosen in it while the balance fails to open", async () => {
    seedDm(
      makeDmSnapshot({
        balances: [
          { kind: "user", participantId: me.id, netCents: -1200 },
          { kind: "user", participantId: counterparty.id, netCents: 1200 },
        ],
      }),
      { messages: [], events: [] },
    );
    render(<ConversationPageClient counterpartyId={counterparty.id} />);
    fireEvent.click(screen.getByRole("button", { name: /^Pagar/ }));
    fireEvent.click(await screen.findByRole("button", { name: /^Metade R\$\s6,00$/ }));

    act(() => {
      useAppStore.setState({ ledgerRead: { "dm-1": FAILED } });
    });

    expect(screen.getByText(MONEY_READ_LABEL.error)).toBeInTheDocument();
    expect(screen.queryByText("Você deve")).toBeNull();
    expect(screen.getByRole("button", { name: /^Metade R\$\s6,00$/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("shows a locked DM read in the strip without a balance or pay button", () => {
    seedDm(
      makeDmSnapshot({
        balances: [
          { kind: "user", participantId: me.id, netCents: -1200 },
          { kind: "user", participantId: counterparty.id, netCents: 1200 },
        ],
      }),
      { messages: [], events: [] },
    );
    useAppStore.setState({ ledgerRead: { "dm-1": LOCKED } });

    render(<ConversationPageClient counterpartyId={counterparty.id} />);

    expect(screen.getByText(LOCKED_GROUP_TITLE)).toBeInTheDocument();
    expect(screen.queryByText("Você deve")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Pagar/ })).toBeNull();
  });

  it("shows the archived banner and unarchives through the mutation", async () => {
    seedDm(makeDmSnapshot({ archivedAt: "2026-09-10T08:00:00.000Z" }), {
      messages: [],
      events: [],
    });

    render(<ConversationPageClient counterpartyId={counterparty.id} />);

    expect(screen.getByText("Conversa arquivada")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Desarquivar" }));

    await waitFor(() => {
      expect(mutationsGroup.unarchiveGroup).toHaveBeenCalledWith("dm-1");
    });
  });

  it("renders a deleted counterpart as read-only retained history", () => {
    vi.mocked(mutationsGroup.startDirectMessage).mockClear();
    const scrubbed = { ...counterparty, name: "Conta excluída", avatarUrl: null };
    const snapshot = makeDmSnapshot({
      dmCounterparty: scrubbed,
      members: [makeDmSnapshot().members[0]!],
      lastMessage: {
        content: null,
        erased: true,
        senderId: counterparty.id,
        createdAt: "2026-01-01T10:00:00Z",
        sender: scrubbed,
      },
    });
    seedDm(snapshot, { messages: [], events: [] });

    render(<ConversationPageClient counterpartyId={counterparty.id} />);

    expect(screen.getByText("Conta excluída")).toBeDefined();
    expect(screen.getByText("Essa pessoa não participa mais desta conversa. O histórico foi mantido.")).toBeDefined();
    expect(screen.queryByText("@bob")).toBeNull();
    expect(screen.queryByRole("button", { name: "Adicionar" })).toBeNull();
    expect(screen.queryByPlaceholderText("Mensagem")).toBeNull();
    expect(mutationsGroup.startDirectMessage).not.toHaveBeenCalled();
  });

  it("does not render chat actions when the account is absent from the DM", () => {
    const snapshot = makeDmSnapshot({
      members: [makeDmSnapshot().members[1]!],
    });
    seedDm(snapshot, { messages: [], events: [] });

    render(<ConversationPageClient counterpartyId={counterparty.id} />);

    expect(screen.getByRole("heading", { name: "Essa conversa não está disponível" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ver suas conversas" })).toBeEnabled();
    expect(screen.queryByTestId("chat-input")).toBeNull();
    expect(screen.queryByRole("button", { name: "Adicionar" })).toBeNull();
  });

  it("sending a message calls sendMessage", async () => {
    seedDm(makeDmSnapshot(), { messages: [], events: [] });

    render(<ConversationPageClient counterpartyId={counterparty.id} />);

    const input = screen.getByTestId("chat-input");
    fireEvent.change(input, { target: { value: "Olá Bob!" } });

    const sendBtn = screen.getByTestId("send-button");
    fireEvent.click(sendBtn);

    await waitFor(() => {
      expect(mutations.sendMessage).toHaveBeenCalledWith("dm-1", "Olá Bob!", expect.any(String));
    });
  });
  it("opening with unread calls markRead at the latest incoming message", async () => {
    seedDm(makeDmSnapshot({ unreadCount: 3 }), { messages: [incomingMessage], events: [] });

    render(<ConversationPageClient counterpartyId={counterparty.id} />);

    await waitFor(() => {
      expect(mutations.markRead).toHaveBeenCalledWith("dm-1", "msg-incoming");
    });
  });

  it("acknowledges a DM boundary once across a refresh that leaves it unchanged", async () => {
    seedDm(makeDmSnapshot({ unreadCount: 3 }), { messages: [incomingMessage], events: [] });

    render(<ConversationPageClient counterpartyId={counterparty.id} />);

    await waitFor(() => {
      expect(mutations.markRead).toHaveBeenCalledWith("dm-1", "msg-incoming");
    });
    act(() => {
      seedDm(makeDmSnapshot({ unreadCount: 3 }), { messages: [incomingMessage], events: [] });
    });

    expect(mutations.markRead).toHaveBeenCalledTimes(1);
  });
  it("rejects an unresolved chat actor before the confirmation write", async () => {
    aiParse.result = aiDraft({
      participants: [{ spokenName: "Carol", matchedHandle: null, confidence: "low" }],
      payerHandle: "carol",
    });
    seedDm(makeDmSnapshot(), { messages: [], events: [] });

    render(<ConversationPageClient counterpartyId={counterparty.id} />);
    fireEvent.click(screen.getByTestId("draft-confirm-button"));

    await waitFor(() => {
      expect(screen.getByTestId("draft-error")).toHaveTextContent("identificar");
    });
    expect(mutations.createExpense).not.toHaveBeenCalled();
  });

  it("writes a valid chat actor set through the direct confirmation handler", async () => {
    aiParse.result = aiDraft({ payerHandle: "SELF" });
    seedDm(makeDmSnapshot(), { messages: [], events: [] });

    render(<ConversationPageClient counterpartyId={counterparty.id} />);
    fireEvent.click(screen.getByTestId("draft-confirm-button"));

    await waitFor(() => {
      expect(mutations.createExpense).toHaveBeenCalledWith(
        expect.objectContaining({
          groupId: "dm-1",
          payload: expect.objectContaining({
            participants: [
              { kind: "user", userId: me.id },
              { kind: "user", userId: counterparty.id },
            ],
            payers: [{ participantIndex: 0, amountCents: 10000 }],
          }),
        }),
      );
    });
  });
  it("rejects a quick-charge payer when the displayed handles conflict", async () => {
    const conflictingCounterparty = { ...counterparty, handle: me.handle };
    seedDm(
      makeDmSnapshot({
        dmCounterparty: conflictingCounterparty,
        members: [
          makeDmSnapshot().members[0],
          {
            ...makeDmSnapshot().members[1],
            user: conflictingCounterparty,
          },
        ],
      }),
      { messages: [], events: [] },
    );

    render(<ConversationPageClient counterpartyId={counterparty.id} />);
    openCharge();
    fireEvent.change(screen.getByTestId("quick-charge-amount"), {
      target: { value: "100,00" },
    });
    fireEvent.click(screen.getByTestId("quick-charge-confirm"));

    await waitFor(() => {
      expect(screen.getByTestId("quick-charge-error")).toHaveTextContent("handles");
    });
    expect(mutations.createExpense).not.toHaveBeenCalled();
  });

  it("keeps a charge unknown after a lost response and retries the same request", async () => {
    vi.mocked(mutations.createExpense).mockRejectedValueOnce(new RequestError("network"));
    seedDm(makeDmSnapshot(), { messages: [], events: [] });

    render(<ConversationPageClient counterpartyId={counterparty.id} />);
    openCharge();
    fireEvent.change(screen.getByTestId("quick-charge-amount"), { target: { value: "100,00" } });
    fireEvent.click(screen.getByTestId("quick-charge-confirm"));

    await waitFor(() => expect(screen.getByTestId("quick-charge-unknown")).toBeInTheDocument());
    fireEvent.click(screen.getByTestId("quick-charge-confirm"));

    await waitFor(() => expect(mutations.createExpense).toHaveBeenCalledTimes(2));
    const calls = vi.mocked(mutations.createExpense).mock.calls;
    expect(calls[1]).toEqual(calls[0]);
  });

  it("sends an identical charge as a new request once the ledger showed the lost one", async () => {
    vi.mocked(mutations.createExpense).mockRejectedValueOnce(new RequestError("network"));
    seedDm(makeDmSnapshot(), { messages: [], events: [] });

    render(<ConversationPageClient counterpartyId={counterparty.id} />);
    openCharge();
    fireEvent.change(screen.getByTestId("quick-charge-amount"), { target: { value: "100,00" } });
    fireEvent.click(screen.getByTestId("quick-charge-confirm"));
    await waitFor(() => expect(screen.getByTestId("quick-charge-unknown")).toBeInTheDocument());

    const [[lost]] = vi.mocked(mutations.createExpense).mock.calls;
    act(() => chargeAttempts.setState({ entries: {} }));
    forgetLandedAttemptIds(me.id, "dm-1", {
      ...emptyGroupLedgerState("dm-1"),
      expenses: new Map([
        [
          lost.clientId,
          {
            creatorId: me.id,
            createdAt: "2026-01-01T10:00:00Z",
            v1AssignmentRoomId: null,
            lastVersionNo: 1,
            versions: [],
            current: null,
            invalidLatest: false,
            unsupported: false,
          },
        ],
      ]),
    });
    fireEvent.keyDown(document.body, { key: "Escape", code: "Escape" });
    fireEvent.click(await screen.findByRole("button", { name: "Descartar" }));
    await waitFor(() => expect(screen.queryByTestId("quick-charge-confirm")).not.toBeInTheDocument());

    openCharge();
    fireEvent.change(screen.getByTestId("quick-charge-amount"), { target: { value: "100,00" } });
    fireEvent.click(screen.getByTestId("quick-charge-confirm"));

    await waitFor(() => expect(mutations.createExpense).toHaveBeenCalledTimes(2));
    const calls = vi.mocked(mutations.createExpense).mock.calls;
    expect(calls[1][0].clientId).not.toBe(lost.clientId);
  });

  it("starts a refused charge over with a new request once the amount changes", async () => {
    vi.mocked(mutations.createExpense).mockRejectedValueOnce(new RequestError("invalid_payload"));
    seedDm(makeDmSnapshot(), { messages: [], events: [] });

    render(<ConversationPageClient counterpartyId={counterparty.id} />);
    openCharge();
    fireEvent.change(screen.getByTestId("quick-charge-amount"), { target: { value: "100,00" } });
    fireEvent.click(screen.getByTestId("quick-charge-confirm"));

    await waitFor(() => expect(screen.getByTestId("quick-charge-error")).toBeInTheDocument());
    fireEvent.change(screen.getByTestId("quick-charge-amount"), { target: { value: "120,00" } });
    fireEvent.click(screen.getByTestId("quick-charge-confirm"));

    await waitFor(() => expect(mutations.createExpense).toHaveBeenCalledTimes(2));
    const calls = vi.mocked(mutations.createExpense).mock.calls;
    expect(calls[1][0].clientId).not.toBe(calls[0][0].clientId);
    expect(calls[1][0].header).toEqual(expect.objectContaining({ totalCents: 12000 }));
  });

  it("keeps the composer draft across a profile round trip", async () => {
    syncHistoryWithSearchParams();
    seedDm(makeDmSnapshot(), { messages: [], events: [] });

    render(<ConversationPageClient counterpartyId={counterparty.id} />);

    const input = screen.getByTestId("chat-input");
    fireEvent.change(input, { target: { value: "lembrete pro Bob" } });

    fireEvent.click(screen.getAllByRole("button", { name: `Ver perfil de ${counterparty.name}` })[0]);

    const hero = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[data-slot="person-hero"]');
      if (el === null) throw new Error("profile hero did not mount");
      return el;
    });
    fireEvent.click(within(hero).getByRole("button", { name: "Voltar" }));

    await waitFor(() => {
      expect(document.querySelector('[data-slot="person-hero"]')).toBeNull();
    });
    expect(screen.getByTestId("chat-input")).toHaveValue("lembrete pro Bob");
  });

  it("shows the declined pair as read-only history with a backup link", () => {
    seedDm(makeDmSnapshot({ dmState: "declined" }), { messages: [incomingMessage], events: [] });

    render(<ConversationPageClient counterpartyId={counterparty.id} />);

    expect(screen.getByText("Convite recusado")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Fazer backup" })).toHaveAttribute("href", "/app/settings");
    expect(screen.getByText("Oi, Alice!")).toBeInTheDocument();
    expect(screen.queryByTestId("chat-input")).toBeNull();
    expect(screen.queryByRole("button", { name: "Adicionar" })).toBeNull();
    expect(screen.queryByText("Você deve")).toBeNull();
    expect(refresh.loadGroup).toHaveBeenCalledWith("dm-1");
    expect(refresh.loadConversation).toHaveBeenCalledWith("dm-1");
  });

  it("honors a linked ?groupId for the declined copy and falls back to the active pair", () => {
    syncHistoryWithSearchParams();
    const closedCopy = makeDmSnapshot({
      dmState: "declined",
      group: { ...makeDmSnapshot().group, id: "dm-closed" },
    });
    const active = makeDmSnapshot({ group: { ...makeDmSnapshot().group, id: "dm-live" } });
    useAppStore.setState({
      hydrated: true,
      me,
      groups: { "dm-closed": closedCopy, "dm-live": active },
      groupOrder: ["dm-closed", "dm-live"],
      conversations: {},
    });

    act(() => {
      window.history.replaceState(null, "", "/app/conversations/user-other?groupId=dm-closed");
    });
    render(<ConversationPageClient counterpartyId={counterparty.id} />);
    expect(screen.getByText("Convite recusado")).toBeInTheDocument();
    expect(screen.queryByTestId("chat-input")).toBeNull();

    act(() => {
      window.history.replaceState(null, "", "/app/conversations/user-other");
    });
    expect(screen.getByTestId("chat-input")).toBeInTheDocument();

    act(() => {
      window.history.replaceState(null, "", "/app/conversations/user-other?groupId=not-a-group");
    });
    expect(screen.getByTestId("chat-input")).toBeInTheDocument();
  });
});
