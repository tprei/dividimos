import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConversationsListContent, swipeTarget } from "./conversations-list-content";
import { useAppStore } from "@/store/app-store";
import { LOCKED_GROUP_TITLE } from "@/keys/ui/locked-group-notice";
import { MONEY_READ_LABEL, type PendingMoneyRead } from "@/groups/ui/money-read-state";
import { useKeyStore } from "@/keys/application/keys-store";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { LedgerReadStatus } from "@/ledger/domain/read-status";
import type { Me, Person } from "@/people/domain/person";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: React.ReactNode;
    href: string;
    [k: string]: unknown;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("@/conversations/ui/list/new-conversation-button", () => ({
  NewConversationButton: () => <div data-testid="new-conv-button" />,
}));

vi.mock("@/conversations/ui/list/conversation-share-modal", () => ({
  ConversationShareModal: () => null,
}));
const realtime = vi.hoisted(() => ({
  watchConversationList: vi.fn(() => vi.fn()),
}));
vi.mock("@/conversations/application/live-chat", () => realtime);

const mutationsGroup = vi.hoisted(() => ({
  archiveGroup: vi.fn().mockResolvedValue(undefined),
  unarchiveGroup: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/groups/application/archive-group", () => mutationsGroup);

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

const carol: Person = {
  id: "user-carol",
  handle: "carol",
  name: "Carol Souza",
  avatarUrl: null,
  isBot: false,
};

const bob: Person = {
  id: "user-bob",
  handle: "bob",
  name: "Bob Silva",
  avatarUrl: null,
  isBot: false,
};

const READY: LedgerReadStatus = { kind: "ready", lastSeq: 1 };
const FAILED: LedgerReadStatus = { kind: "error", code: "network" };
const LOCKED: LedgerReadStatus = { kind: "locked", blockedAtSeq: 3 };

function makeDmSnapshot(
  counterparty: Person = carol,
  overrides: Partial<GroupSnapshot> = {},
): GroupSnapshot {
  return {
    group: {
      id: "dm-1",
      kind: "dm",
      name: counterparty.name,
      creatorId: me.id,
      dmUserA: me.id,
      dmUserB: counterparty.id,
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00Z",
    },
    dmState: "normal",
    dmCounterparty: counterparty,
    members: [
      {
        groupId: "dm-1",
        userId: me.id,
        status: "accepted",
        invitedBy: null,
        acceptedAt: null,
        user: me,
      },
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
    lastEventId: 0,
    unreadCount: 2,
    lastMessage: {
      content: "Tudo certo?",
      erased: false,
      senderId: counterparty.id,
      createdAt: "2026-01-01T10:00:00Z",
      sender: counterparty,
    },
    lastActivityAt: "2026-01-01T10:00:00Z",
    pairwiseEdges: [],
    archivedAt: null,
    formerGuests: [],
    formerMembers: [],
    financialHistorySharedAt: null,
    ...overrides,
  };
}

function makeGroupSnapshot(overrides: Partial<GroupSnapshot> = {}): GroupSnapshot {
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
    ],
    balances: [],
    guests: [],
    settlements: [],
    recentExpenses: [],
    expenseCount: 0,
    lastEventId: 0,
    unreadCount: 0,
    lastMessage: {
      content: "Comprei o carvão",
      erased: false,
      senderId: me.id,
      createdAt: "2026-01-01T09:00:00Z",
      sender: me,
    },
    lastActivityAt: "2026-01-01T09:00:00Z",
    pairwiseEdges: [],
    archivedAt: null,
    formerGuests: [],
    formerMembers: [],
    financialHistorySharedAt: null,
    ...overrides,
  };
}

function invitedDm(): GroupSnapshot {
  return makeDmSnapshot(carol, {
    members: [
      {
        groupId: "dm-1",
        userId: me.id,
        status: "invited",
        invitedBy: carol.id,
        acceptedAt: null,
        user: me,
      },
      {
        groupId: "dm-1",
        userId: carol.id,
        status: "accepted",
        invitedBy: null,
        acceptedAt: null,
        user: carol,
      },
    ],
  });
}

function seedGroups(snapshots: GroupSnapshot[]) {
  useAppStore.setState({
    hydrated: true,
    me,
    groups: Object.fromEntries(snapshots.map((snapshot) => [snapshot.group.id, snapshot])),
    groupOrder: snapshots.map((snapshot) => snapshot.group.id),
    ledgerRead: Object.fromEntries(snapshots.map((snapshot) => [snapshot.group.id, READY])),
  });
}

function panHandlersOf(root: HTMLElement) {
  const candidates = [root, ...root.querySelectorAll<HTMLElement>("*")];
  for (const element of candidates) {
    const propsKey = Object.keys(element).find((key) => key.startsWith("__reactProps$"));
    if (!propsKey) continue;
    const props = (element as unknown as Record<string, unknown>)[propsKey] as {
      onPanStart?: (event: { target: Element }) => void;
      onPanEnd?: (
        event: unknown,
        info: { offset: { x: number; y: number }; velocity: { x: number; y: number } },
      ) => void;
    };
    if (props.onPanStart && props.onPanEnd) {
      return {
        container: element,
        start: (target: Element) => props.onPanStart!({ target }),
        end: (offset: { x: number; y: number }) =>
          props.onPanEnd!({ target: element }, { offset, velocity: { x: 0, y: 0 } }),
      };
    }
  }
  throw new Error("No element carries the list pan handlers");
}

describe("ConversationsListContent", () => {
  beforeEach(() => {
    useAppStore.getState().reset();
    useKeyStore.getState().reset();
    vi.clearAllMocks();
  });

  it("watches accepted chats and skips a DM still awaiting the viewer's answer", () => {
    seedGroups([makeGroupSnapshot(), invitedDm()]);

    render(<ConversationsListContent />);

    expect(realtime.watchConversationList).toHaveBeenCalledExactlyOnceWith(["group-1"]);
  });

  it("watches a DM once the viewer accepts it", () => {
    seedGroups([invitedDm()]);

    render(<ConversationsListContent />);
    expect(realtime.watchConversationList).not.toHaveBeenCalled();

    act(() => {
      useAppStore.setState({ groups: { "dm-1": makeDmSnapshot(carol) } });
    });

    expect(realtime.watchConversationList).toHaveBeenCalledExactlyOnceWith(["dm-1"]);
  });

  it("keeps one watcher for sorted accepted chats when the list gets fresh copies", () => {
    seedGroups([makeGroupSnapshot(), makeDmSnapshot(carol)]);

    render(<ConversationsListContent />);
    expect(realtime.watchConversationList).toHaveBeenCalledExactlyOnceWith(["dm-1", "group-1"]);

    act(() => {
      useAppStore.setState({
        groups: { "group-1": makeGroupSnapshot(), "dm-1": makeDmSnapshot(carol) },
      });
    });

    expect(realtime.watchConversationList).toHaveBeenCalledTimes(1);
  });

  it("renders DM rows with counterparty info, unread badge, and balance", () => {
    const dm = makeDmSnapshot(carol, {
      unreadCount: 5,
      balances: [
        { kind: "user", participantId: me.id, netCents: -1200 },
        { kind: "user", participantId: carol.id, netCents: 1200 },
      ],
    });
    seedGroups([dm]);

    render(<ConversationsListContent />);

    expect(screen.getByText("Carol Souza")).toBeDefined();
    expect(screen.getByText("Tudo certo?")).toBeDefined();
    expect(screen.getByLabelText("5 mensagens não lidas")).toBeDefined();

    const rowLink = screen.getByTestId("conversation-row-dm");
    expect(rowLink.textContent).toContain("−R$ 12,00");
    expect(rowLink.getAttribute("href")).toBe(`/app/conversations/${carol.id}`);
  });

  it("links a closed copy and the active pair of one counterpart without writes", () => {
    const closedCopy = makeDmSnapshot(carol, {
      group: {
        id: "dm-closed",
        kind: "dm",
        name: carol.name,
        creatorId: me.id,
        dmUserA: me.id,
        dmUserB: carol.id,
        ledgerVersion: 1,
        createdAt: "2026-01-01T00:00:00Z",
      },
      dmState: "declined",
      unreadCount: 0,
      lastMessage: {
        content: "Encerrei essa conversa",
        erased: false,
        senderId: carol.id,
        createdAt: "2026-01-01T10:00:00Z",
        sender: carol,
      },
    });
    const activeCopy = makeDmSnapshot(carol, {
      group: {
        id: "dm-live",
        kind: "dm",
        name: carol.name,
        creatorId: me.id,
        dmUserA: me.id,
        dmUserB: carol.id,
        ledgerVersion: 1,
        createdAt: "2026-01-02T00:00:00Z",
      },
    });
    seedGroups([closedCopy, activeCopy]);

    render(<ConversationsListContent />);

    const rows = screen.getAllByTestId("conversation-row-dm");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveAttribute("href", `/app/conversations/${carol.id}?groupId=dm-closed`);
    expect(rows[1]).toHaveAttribute("href", `/app/conversations/${carol.id}`);

    fireEvent.click(rows[0]);
    expect(screen.getAllByTestId("conversation-row-dm")).toHaveLength(2);
    fireEvent.click(rows[1]);
    expect(screen.getAllByTestId("conversation-row-dm")).toHaveLength(2);

    expect(mutationsGroup.archiveGroup).not.toHaveBeenCalled();
    expect(mutationsGroup.unarchiveGroup).not.toHaveBeenCalled();
  });

  it("hides a locked conversation's balance and keeps it out of the settled filter", () => {
    act(() => useKeyStore.setState({ lockedGroupIds: ["dm-1"] }));
    seedGroups([makeDmSnapshot(carol)]);

    render(<ConversationsListContent />);

    const row = screen.getByRole("link", { name: new RegExp(LOCKED_GROUP_TITLE) });
    expect(row.textContent).not.toContain("R$");

    fireEvent.click(screen.getByRole("radio", { name: "Em dia" }));
    expect(screen.queryByTestId("conversation-row-dm")).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: "Todas" }));
    act(() => {
      useKeyStore.setState({ lockedGroupIds: [] });
      seedGroups([
        makeDmSnapshot(carol, {
          balances: [
            { kind: "user", participantId: me.id, netCents: -1200 },
            { kind: "user", participantId: carol.id, netCents: 1200 },
          ],
        }),
      ]);
    });

    expect(screen.getByTestId("conversation-row-dm").textContent).toMatch(/−R\$\s12,00/);
  });

  it.each<[PendingMoneyRead, Record<string, LedgerReadStatus>]>([
    ["loading", {}],
    ["error", { "dm-1": FAILED }],
    ["locked", { "dm-1": LOCKED }],
  ])("keeps a %s balance out of the row and out of every balance filter", (kind, ledgerRead) => {
    seedGroups([
      makeDmSnapshot(carol, {
        balances: [
          { kind: "user", participantId: me.id, netCents: -1200 },
          { kind: "user", participantId: carol.id, netCents: 1200 },
        ],
      }),
    ]);
    useAppStore.setState({ ledgerRead });

    render(<ConversationsListContent />);

    const row = screen.getByRole("link", { name: new RegExp(`^Carol Souza, ${MONEY_READ_LABEL[kind]}`) });
    expect(row.textContent).not.toContain("R$");
    expect(within(row).queryByRole("button")).toBeNull();

    for (const tab of ["A pagar", "A receber", "Em dia"]) {
      fireEvent.click(screen.getByRole("radio", { name: tab }));
      expect(screen.queryByTestId("conversation-row-dm")).toBeNull();
    }
    fireEvent.click(screen.getByRole("radio", { name: "Todas" }));
    expect(screen.getByTestId("conversation-row-dm")).toBeInTheDocument();
  });

  it("shows the balance in place once the conversation's money is ready", () => {
    seedGroups([
      makeDmSnapshot(carol, {
        balances: [
          { kind: "user", participantId: me.id, netCents: -1200 },
          { kind: "user", participantId: carol.id, netCents: 1200 },
        ],
      }),
    ]);
    useAppStore.setState({ ledgerRead: {} });
    render(<ConversationsListContent />);
    expect(screen.getByTestId("conversation-row-dm").textContent).not.toContain("R$");

    act(() => {
      useAppStore.setState({ ledgerRead: { "dm-1": READY } });
    });

    expect(screen.getByTestId("conversation-row-dm").textContent).toMatch(/−R\$\s12,00/);
  });

  it("prefixes only an own DM preview with Você", () => {
    const dm = makeDmSnapshot(carol, {
      lastMessage: {
        content: "Eu pago hoje",
        erased: false,
        senderId: me.id,
        createdAt: "2026-01-01T10:00:00Z",
        sender: me,
      },
    });
    seedGroups([dm]);

    render(<ConversationsListContent />);

    expect(screen.getByText("Você: Eu pago hoje")).toBeDefined();
  });

  it("renders invitation rows without preview or unread state", () => {
    const dm = makeDmSnapshot(carol, {
      group: {
        id: "dm-1",
        kind: "dm",
        name: "Carol Souza",
        creatorId: carol.id,
        dmUserA: carol.id,
        dmUserB: me.id,
        ledgerVersion: 1,
        createdAt: "2026-01-01T00:00:00Z",
      },
      members: [
        {
          groupId: "dm-1",
          userId: me.id,
          status: "invited",
          invitedBy: carol.id,
          acceptedAt: null,
          user: me,
        },
        {
          groupId: "dm-1",
          userId: carol.id,
          status: "accepted",
          invitedBy: null,
          acceptedAt: "2026-01-01T00:00:00Z",
          user: carol,
        },
      ],
      unreadCount: 3,
      lastMessage: null,
    });
    seedGroups([dm]);

    render(<ConversationsListContent />);

    expect(screen.getByText("Carol Souza")).toBeDefined();
    expect(screen.getByText("Convite para conversar")).toBeDefined();
    expect(screen.queryByText("Sem mensagens")).toBeNull();
    expect(screen.queryByLabelText("3 mensagens não lidas")).toBeNull();
  });

  it("renders an awaiting label for a pending counterparty", () => {
    const dm = makeDmSnapshot(carol, {
      members: [
        {
          groupId: "dm-1",
          userId: me.id,
          status: "accepted",
          invitedBy: null,
          acceptedAt: "2026-01-01T00:00:00Z",
          user: me,
        },
        {
          groupId: "dm-1",
          userId: carol.id,
          status: "invited",
          invitedBy: me.id,
          acceptedAt: null,
          user: carol,
        },
      ],
      unreadCount: 3,
      lastMessage: null,
    });
    seedGroups([dm]);

    render(<ConversationsListContent />);

    expect(screen.getByText("Aguardando aceitar o convite")).toBeDefined();
    expect(screen.queryByText("Sem mensagens")).toBeNull();
    expect(screen.queryByLabelText("3 mensagens não lidas")).toBeNull();
  });

  it("keeps group identity and includes groups without messages", () => {
    const group = makeGroupSnapshot({
      group: {
        id: "group-empty",
        kind: "group",
        name: "Viagem",
        creatorId: me.id,
        dmUserA: null,
        dmUserB: null,
        ledgerVersion: 1,
        createdAt: "2026-01-01T00:00:00Z",
      },
      lastMessage: null,
    });
    seedGroups([group]);

    render(<ConversationsListContent />);

    expect(screen.getByText("Viagem")).toBeDefined();
    expect(screen.getByText("Sem mensagens")).toBeDefined();
    expect(screen.getByTestId("conversation-row-group").getAttribute("href")).toBe(
      "/app/groups/group-empty/chat",
    );
  });

  it("composes search and balance filters", () => {
    const carolDm = makeDmSnapshot(carol, {
      group: {
        id: "dm-carol",
        kind: "dm",
        name: carol.name,
        creatorId: me.id,
        dmUserA: me.id,
        dmUserB: carol.id,
        ledgerVersion: 1,
        createdAt: "2026-01-01T00:00:00Z",
      },
      balances: [
        { kind: "user", participantId: me.id, netCents: -1000 },
        { kind: "user", participantId: carol.id, netCents: 1000 },
      ],
    });
    const bobDm = makeDmSnapshot(bob, {
      group: {
        id: "dm-bob",
        kind: "dm",
        name: bob.name,
        creatorId: me.id,
        dmUserA: me.id,
        dmUserB: bob.id,
        ledgerVersion: 1,
        createdAt: "2026-01-01T00:00:00Z",
      },
      balances: [
        { kind: "user", participantId: me.id, netCents: 1000 },
        { kind: "user", participantId: bob.id, netCents: -1000 },
      ],
    });
    seedGroups([carolDm, bobDm]);

    render(<ConversationsListContent />);

    fireEvent.change(screen.getByLabelText("Buscar por nome"), {
      target: { value: "car" },
    });
    fireEvent.click(screen.getByRole("radio", { name: "A pagar" }));

    expect(screen.getByText("Carol Souza")).toBeDefined();
    expect(screen.queryByText("Bob Silva")).toBeNull();
  });

  it("finds a conversation by a name typed without its accents", () => {
    const ines: Person = { ...carol, id: "user-ines", handle: "ifalcao", name: "Inês Falcão" };
    seedGroups([
      makeDmSnapshot(ines),
      makeGroupSnapshot({ group: { ...makeGroupSnapshot().group, name: "Sítio São João" } }),
    ]);

    render(<ConversationsListContent />);
    const search = screen.getByLabelText("Buscar por nome");

    fireEvent.change(search, { target: { value: "ines" } });
    expect(screen.getByText("Inês Falcão")).toBeInTheDocument();
    expect(screen.queryByText("Sítio São João")).not.toBeInTheDocument();

    fireEvent.change(search, { target: { value: "sitio" } });
    expect(screen.getByText("Sítio São João")).toBeInTheDocument();
    expect(screen.queryByText("Inês Falcão")).not.toBeInTheDocument();
  });

  it("shows filtered empty state and clears filters", () => {
    const dm = makeDmSnapshot(carol, {
      balances: [
        { kind: "user", participantId: me.id, netCents: -1000 },
        { kind: "user", participantId: carol.id, netCents: 1000 },
      ],
    });
    seedGroups([dm]);

    render(<ConversationsListContent />);

    fireEvent.click(screen.getByRole("radio", { name: "A receber" }));

    expect(screen.getByText("Nenhuma conversa encontrada")).toBeDefined();
    const clearButton = screen.getByRole("button", { name: "Limpar filtros" });
    expect(clearButton).toBeDefined();

    fireEvent.click(clearButton);

    expect(screen.getByText("Carol Souza")).toBeDefined();
    expect(screen.queryByText("Nenhuma conversa encontrada")).toBeNull();
  });

  it("shows the row as busy while its archive runs", async () => {
    const archive = Promise.withResolvers<void>();
    mutationsGroup.archiveGroup.mockReturnValueOnce(archive.promise);
    seedGroups([makeGroupSnapshot()]);
    render(<ConversationsListContent />);

    fireEvent.click(screen.getByRole("button", { name: "Mostrar ações" }));
    fireEvent.click(screen.getByRole("button", { name: "Arquivar" }));

    expect(screen.getByTestId("conversation-row-group")).toHaveAttribute("aria-busy", "true");

    archive.resolve();
    await waitFor(() => {
      expect(screen.getByTestId("conversation-row-group")).toHaveAttribute("aria-busy", "false");
    });
  });

  it("ignores a filter pan that starts inside a swipeable row", () => {
    seedGroups([makeDmSnapshot(carol)]);

    const { container } = render(<ConversationsListContent />);

    const pan = panHandlersOf(container.firstElementChild as HTMLElement);
    const row = document.querySelector("[data-swipe-row]") as HTMLElement;
    expect(row).not.toBeNull();

    act(() => {
      pan.start(row);
      pan.end({ x: -80, y: 4 });
    });

    expect(screen.getByRole("radio", { name: "Todas" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: "A pagar" })).toHaveAttribute("aria-checked", "false");
  });

  it("switches the balance filter for a pan starting inside the list container outside any swipe row", () => {
    seedGroups([makeDmSnapshot(carol)]);

    const { container } = render(<ConversationsListContent />);

    const pan = panHandlersOf(container.firstElementChild as HTMLElement);
    const list = screen.getByRole("list");
    expect(list.contains(document.querySelector("[data-swipe-row]"))).toBe(true);

    act(() => {
      pan.start(list);
      pan.end({ x: -80, y: 4 });
    });

    expect(screen.getByRole("radio", { name: "A pagar" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: "Todas" })).toHaveAttribute("aria-checked", "false");
  });

  it("switches the balance filter for a pan on a pending invitation row", () => {
    seedGroups([
      makeDmSnapshot(carol, {
        members: [
          {
            groupId: "dm-1",
            userId: me.id,
            status: "invited",
            invitedBy: carol.id,
            acceptedAt: null,
            user: me,
          },
          {
            groupId: "dm-1",
            userId: carol.id,
            status: "accepted",
            invitedBy: null,
            acceptedAt: "2026-01-01T00:00:00Z",
            user: carol,
          },
        ],
      }),
    ]);

    const { container } = render(<ConversationsListContent />);

    const pan = panHandlersOf(container.firstElementChild as HTMLElement);
    expect(document.querySelector("[data-swipe-row]")).toBeNull();
    const inviteRow = screen.getByText("Convite para conversar").closest("li") as HTMLElement;

    act(() => {
      pan.start(inviteRow);
      pan.end({ x: -80, y: 4 });
    });

    expect(screen.getByRole("radio", { name: "A pagar" })).toHaveAttribute("aria-checked", "true");
  });
});

describe("swipeTarget", () => {
  const still = { x: 0, y: 0 };

  it("moves to the neighbouring filter in the swipe direction", () => {
    expect(swipeTarget("all", { offset: { x: -80, y: 4 }, velocity: still })).toBe("owes");
    expect(swipeTarget("owed", { offset: { x: 80, y: 4 }, velocity: still })).toBe("owes");
  });

  it("accepts a short fast flick", () => {
    expect(swipeTarget("owes", { offset: { x: -24, y: 0 }, velocity: { x: -900, y: 0 } })).toBe("owed");
  });

  it("ignores vertical scrolls, short drags and swipes past either end", () => {
    expect(swipeTarget("all", { offset: { x: -80, y: 120 }, velocity: still })).toBeNull();
    expect(swipeTarget("all", { offset: { x: -30, y: 0 }, velocity: still })).toBeNull();
    expect(swipeTarget("all", { offset: { x: 80, y: 0 }, velocity: still })).toBeNull();
    expect(swipeTarget("none", { offset: { x: -80, y: 0 }, velocity: still })).toBeNull();
  });
});
