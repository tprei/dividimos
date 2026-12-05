import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GroupChatClient } from "./group-chat-client";
import { unarchiveGroup } from "@/lib/sync/mutations-group";
import { useAppStore } from "@/stores/app-store";
import type { ChatMessage, GroupSnapshot, Me } from "@/types/ledger";

const mutations = vi.hoisted(() => ({
  sendMessage: vi.fn().mockResolvedValue({ id: "message-ack" }),
  abandonChatDraft: vi.fn(),
  isChatDraftRevoked: vi.fn(() => false),
  markRead: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/sync/mutations", () => mutations);

const refresh = vi.hoisted(() => ({
  loadConversation: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/sync/refresh", () => refresh);

const realtime = vi.hoisted(() => ({
  subscribeChat: vi.fn(() => vi.fn()),
}));
vi.mock("@/lib/sync/realtime", () => realtime);

const mutationsGroup = vi.hoisted(() => ({
  unarchiveGroup: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/sync/mutations-group", () => mutationsGroup);

vi.mock("react-hot-toast", () => ({
  default: { error: vi.fn(), success: vi.fn() },
}));

const mockPush = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ back: vi.fn(), push: mockPush }),
  useParams: () => ({ id: "group-1" }),
}));

const mockAccept = vi.fn().mockResolvedValue(undefined);
vi.mock("@/hooks/use-invitation-actions", () => ({
  useInvitationActions: () => ({
    accept: mockAccept,
    decline: vi.fn(),
    pendingGroupId: null,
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
  pixKeyType: null,
  pixKeyHint: null,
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
): void {
  useAppStore.setState({
    hydrated: true,
    me,
    groups: { [snapshot.group.id]: snapshot },
    groupOrder: [snapshot.group.id],
    conversations: {
      [snapshot.group.id]: {
        messages,
        events: [],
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

describe("GroupChatClient", () => {
  beforeEach(() => {
    useAppStore.getState().reset();
    vi.clearAllMocks();
    Object.defineProperty(document, "visibilityState", {
      value: "visible",
      configurable: true,
    });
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

  it("shows the viewer's debt under the header and keeps payment in the composer", () => {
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
    const payment = screen.getByRole("button", { name: "Registrar pagamento" });
    fireEvent.change(screen.getByPlaceholderText("Mensagem..."), { target: { value: "oi" } });
    expect(payment).not.toBeInTheDocument();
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

    const input = screen.getByPlaceholderText("Mensagem...");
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
  it("renders pending membership gate and action buttons when user is not accepted", () => {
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
    expect(
      screen.getByText("Aceite o convite do grupo para participar da conversa."),
    ).toBeInTheDocument();

    const acceptBtn = screen.getByRole("button", { name: "Aceitar convite" });
    const backBtn = screen.getByRole("button", { name: "Voltar ao grupo" });
    expect(acceptBtn).toBeInTheDocument();
    expect(backBtn).toBeInTheDocument();

    fireEvent.click(acceptBtn);
    expect(mockAccept).toHaveBeenCalledWith("group-1");

    fireEvent.click(backBtn);
    expect(mockPush).toHaveBeenCalledWith("/app/groups/group-1");
  });
});
