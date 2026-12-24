import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ActivityContent } from "./activity-content";
import { voidSettlement } from "@/settlements/application/save-payment";
import { loadActivity } from "@/shell/application/load-activity";
import { useAppStore } from "@/store/app-store";
import type { GroupEvent } from "@/conversations/domain/message";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { Settlement } from "@/ledger/domain/settlement-record";
import type { Me } from "@/people/domain/person";
import type { UserProfile } from "@/people/domain/person";
import type * as LedgerWriteIntent from "@/ledger/application/write-intent";

vi.mock("@/shell/application/load-activity", () => ({
  loadActivity: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/settlements/application/load-payment", () => ({
  refreshSettlement: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/settlements/application/save-payment", () => ({
  voidSettlement: vi.fn().mockResolvedValue({
    groupId: "group-dm",
    ledgerVersion: 2,
    eventId: 99,
  }),
}));

vi.mock("@/ledger/application/write-intent", async (importOriginal) => ({
  ...(await importOriginal<typeof LedgerWriteIntent>()),
  newVoidIntent: ({ groupId, settlementId }: { groupId: string; settlementId: string }) => ({
    kind: "void_settlement",
    groupId,
    targetId: settlementId,
  }),
}));

const toastMocks = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}));
vi.mock("react-hot-toast", () => ({ default: toastMocks }));

vi.mock("next/link", () => ({
  default: (props: React.ComponentProps<"a">) => <a {...props} />,
}));


const me: Me = {
  id: "me-id",
  handle: "me",
  name: "Eu Mesmo",
  avatarUrl: null,
  isBot: false,
  email: "me@example.com",
  onboarded: true,
  notificationPreferences: {
    expenses: true,
    settlements: true,
    nudges: true,
  },
};

const alice: UserProfile = {
  id: "user-alice",
  handle: "alice",
  name: "Alice",
  avatarUrl: null,
  isBot: false,
};

const bob: UserProfile = {
  id: "user-bob",
  handle: "bob",
  name: "Bob",
  avatarUrl: null,
  isBot: false,
};

const groupNormal: GroupSnapshot = {
  group: {
    id: "group-1",
    name: "Amigos da Praia",
    kind: "group",
    ledgerVersion: 1,
    creatorId: "me-id",
    dmUserA: null,
    dmUserB: null,
    createdAt: "2026-09-01T00:00:00Z",
  },
  dmState: "normal",
  dmCounterparty: null,
  members: [
    {
      groupId: "group-1",
      userId: me.id,
      status: "accepted",
      invitedBy: null,
      acceptedAt: "2026-09-01T00:00:00Z",
      user: me,
    },
    {
      groupId: "group-1",
      userId: alice.id,
      status: "accepted",
      invitedBy: null,
      acceptedAt: "2026-09-01T00:00:00Z",
      user: alice,
    },
  ],
  balances: [],
  guests: [],
  settlements: [],
  recentExpenses: [],
  expenseCount: 0,
  lastEventId: 10,
  unreadCount: 0,
  lastMessage: null,
  lastActivityAt: "2026-09-06T12:00:00Z",
  pairwiseEdges: [],
  archivedAt: null,
  formerMembers: [],
  formerGuests: [],
  financialHistorySharedAt: null,
};

const groupDm: GroupSnapshot = {
  group: {
    id: "group-dm",
    name: "DM com Bob",
    kind: "dm",
    ledgerVersion: 1,
    creatorId: "me-id",
    dmUserA: me.id,
    dmUserB: bob.id,
    createdAt: "2026-09-01T00:00:00Z",
  },
  dmState: "normal",
  dmCounterparty: bob,
  members: [
    {
      groupId: "group-dm",
      userId: me.id,
      status: "accepted",
      invitedBy: null,
      acceptedAt: "2026-09-01T00:00:00Z",
      user: me,
    },
    {
      groupId: "group-dm",
      userId: bob.id,
      status: "accepted",
      invitedBy: null,
      acceptedAt: "2026-09-01T00:00:00Z",
      user: bob,
    },
  ],
  balances: [],
  guests: [],
  settlements: [],
  recentExpenses: [],
  expenseCount: 0,
  lastEventId: 11,
  unreadCount: 0,
  lastMessage: null,
  lastActivityAt: "2026-09-06T12:00:00Z",
  pairwiseEdges: [],
  archivedAt: null,
  formerMembers: [],
  formerGuests: [],
  financialHistorySharedAt: null,
};

const expenseCreatedEvent: GroupEvent = {
  id: 101,
  groupId: "group-1",
  actorId: "user-alice",
  kind: "expense_created",
  expenseId: "exp-123",
  settlementId: null,
  subjectUserId: null,
  payload: { totalCents: 5000 },
  createdAt: "2026-09-06T12:00:00Z",
  actor: alice,
  expenseTitle: "Almoço",
};

const dmEvent: GroupEvent = {
  id: 102,
  groupId: "group-dm",
  actorId: "user-bob",
  kind: "expense_created",
  expenseId: "exp-456",
  settlementId: null,
  subjectUserId: null,
  payload: { totalCents: 2000 },
  createdAt: "2026-09-06T12:30:00Z",
  actor: bob,
  expenseTitle: "Café",
};

const recordedSettlementEvent: GroupEvent = {
  id: 103,
  groupId: "group-dm",
  actorId: "me-id",
  kind: "settlement_recorded",
  expenseId: null,
  settlementId: "sett-789",
  subjectUserId: "user-bob",
  payload: {
    amountCents: 3500,
    fromKind: "user",
    fromId: "user-bob",
    toUserId: "me-id",
  },
  createdAt: "2026-09-06T13:00:00Z",
  actor: me,
  expenseTitle: null,
};

const activeSettlement: Settlement = {
  id: "sett-789",
  operationId: "op-789",
  groupId: "group-dm",
  fromKind: "user",
  fromId: bob.id,
  toUserId: me.id,
  amountCents: 3500,
  status: "confirmed",
  createdBy: me.id,
  createdAt: "2026-09-06T13:00:00Z",
  confirmedAt: "2026-09-06T13:00:00Z",
  voidedAt: null,
  voidedBy: null,
};

describe("ActivityContent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState({
      hydrated: true,
      me,
      groups: {
        "group-1": groupNormal,
        "group-dm": groupDm,
      },
      activity: {
        items: [recordedSettlementEvent, dmEvent, expenseCreatedEvent],
        oldestId: 101,
        complete: false,
        read: { status: "ready" },
        readIds: [],
        dismissedIds: [],
      },
    });
  });

  it("shows a retry instead of an empty history when the first read failed", () => {
    useAppStore.setState({
      activity: {
        items: [],
        oldestId: null,
        complete: false,
        read: { status: "error", code: "network" },
        readIds: [],
        dismissedIds: [],
      },
    });

    render(<ActivityContent />);

    expect(screen.queryByText("Nenhuma atividade ainda")).toBeNull();
    expect(screen.getByRole("button", { name: /Tentar novamente/ })).toBeInTheDocument();
  });

  it("does not record a view when the read failed", () => {
    useAppStore.setState({
      activityViewedAt: {},
      activity: {
        items: [],
        oldestId: null,
        complete: false,
        read: { status: "error", code: "network" },
        readIds: [],
        dismissedIds: [],
      },
    });

    render(<ActivityContent />);

    expect(useAppStore.getState().activityViewedAt[me.id]).toBeUndefined();
  });

  it("hides load-more once the server reported no older rows", () => {
    useAppStore.setState({
      activity: {
        items: [recordedSettlementEvent],
        oldestId: 101,
        complete: true,
        read: { status: "ready" },
        readIds: [],
        dismissedIds: [],
      },
    });

    render(<ActivityContent />);

    expect(screen.queryByRole("button", { name: "Carregar mais" })).toBeNull();
  });

  it("renders activity feed with sentences and group labels (DM displays counterparty name)", () => {
    render(<ActivityContent />);

    expect(
      screen.getByText(/Alice adicionou Almoço.*50,00/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Bob adicionou Café.*20,00/),
    ).toBeInTheDocument();
    expect(screen.getByText(/35,00/)).toBeInTheDocument();

    expect(screen.getByText("Amigos da Praia")).toBeInTheDocument();
    expect(screen.getAllByText("Bob").length).toBeGreaterThanOrEqual(1);
  });

  it("links expense rows to /app/bill/<expenseId>", () => {
    render(<ActivityContent />);

    const expense1Link = screen.getByRole("link", { name: /Alice adicionou Almoço/ });
    expect(expense1Link).toHaveAttribute("href", "/app/bill/exp-123");

    const expense2Link = screen.getByRole("link", { name: /Bob adicionou Café/ });
    expect(expense2Link).toHaveAttribute("href", "/app/bill/exp-456");
  });

  it("groups events across calendar boundaries and links non-expense activity to its group", () => {
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(today.getDate() - 1);
    useAppStore.setState((state) => ({
      activity: {
        ...state.activity,
        items: [
          { ...recordedSettlementEvent, kind: "member_joined", settlementId: null, payload: {}, createdAt: today.toISOString() },
          { ...expenseCreatedEvent, createdAt: yesterday.toISOString() },
        ],
      },
    }));
    render(<ActivityContent />);
    expect(within(screen.getByRole("region", { name: "Hoje" })).getByRole("link")).toHaveAttribute("href", "/app/groups/group-dm");
    expect(within(screen.getByRole("region", { name: "Ontem" })).getByRole("link")).toHaveAttribute("href", "/app/bill/exp-123");
  });

  it("loads activity on mount and records the view once the read succeeded", () => {
    render(<ActivityContent />);

    expect(loadActivity).toHaveBeenCalledWith();
    // The seeded slice is already "ready", so the newest snapshot activity is
    // recorded as seen for this account.
    expect(useAppStore.getState().activityViewedAt[me.id]).toBeDefined();
  });

  it("records the view at the newest activity the feed shows, not a displayed-archived group's", () => {
    const archived: GroupSnapshot = {
      ...groupNormal,
      group: { ...groupNormal.group, id: "group-archived", name: "Arquivado" },
      members: [{ ...groupNormal.members[0], groupId: "group-archived" }],
      archivedAt: "2026-09-05T00:00:00Z",
      lastActivityAt: "2026-09-08T12:00:00Z",
    };
    useAppStore.setState({
      activityViewedAt: {},
      groups: { "group-1": groupNormal, "group-dm": groupDm, "group-archived": archived },
      ledgerRead: { "group-archived": { kind: "ready", lastSeq: 1 } },
    });

    render(<ActivityContent />);

    expect(useAppStore.getState().activityViewedAt[me.id]).toBe("2026-09-06T12:00:00Z");
  });

  it("calls loadActivity(oldestId) when 'Carregar mais' is clicked", async () => {
    render(<ActivityContent />);
    const loadMoreButton = screen.getByRole("button", { name: "Carregar mais" });
    fireEvent.click(loadMoreButton);

    await waitFor(() => {
      expect(loadActivity).toHaveBeenCalledWith(101);
    });
  });

  it("shows 'Desfazer' on an active settlement and opens confirmation dialog without invoking voidSettlement", async () => {
    useAppStore.setState({
      groups: {
        "group-1": groupNormal,
        "group-dm": { ...groupDm, settlements: [activeSettlement] },
      },
    });
    render(<ActivityContent />);
    const undoButton = screen.getByTestId("activity-undo-settlement");
    expect(undoButton).toBeInTheDocument();

    fireEvent.click(undoButton);

    expect(voidSettlement).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText("Bob")).toBeInTheDocument();
    expect(dialog.getByText("você")).toBeInTheDocument();
  });

  it("dismisses confirmation with Escape without voiding the payment", async () => {
    useAppStore.setState({
      groups: {
        "group-1": groupNormal,
        "group-dm": { ...groupDm, settlements: [activeSettlement] },
      },
    });
    render(<ActivityContent />);
    fireEvent.click(screen.getByTestId("activity-undo-settlement"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    fireEvent.keyDown(document.body, { key: "Escape", code: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(voidSettlement).not.toHaveBeenCalled();
  });

  it("voids the payment after confirmation", async () => {
    useAppStore.setState({
      groups: {
        "group-1": groupNormal,
        "group-dm": { ...groupDm, settlements: [activeSettlement] },
      },
    });
    render(<ActivityContent />);
    fireEvent.click(screen.getByTestId("activity-undo-settlement"));

    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Desfazer" }));

    await waitFor(() => {
      expect(voidSettlement).toHaveBeenCalledWith({
        kind: "void_settlement",
        groupId: "group-dm",
        targetId: "sett-789",
      });
    });
    expect(toastMocks.success).toHaveBeenCalledWith("Pagamento desfeito");
  });

  it("handles error gracefully when voidSettlement fails from activity dialog", async () => {
    vi.mocked(voidSettlement).mockRejectedValueOnce(new Error("Erro de rede"));
    useAppStore.setState({
      groups: {
        "group-1": groupNormal,
        "group-dm": { ...groupDm, settlements: [activeSettlement] },
      },
    });
    render(<ActivityContent />);
    fireEvent.click(screen.getByTestId("activity-undo-settlement"));

    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Desfazer" }));

    await waitFor(() => {
      expect(voidSettlement).toHaveBeenCalledWith({
        kind: "void_settlement",
        groupId: "group-dm",
        targetId: "sett-789",
      });
    });
    await waitFor(() => {
      expect(toastMocks.error).toHaveBeenCalled();
    });
    expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Desfazer" })).toBeEnabled();
  });

  it("does not show 'Desfazer' once the settlement is voided and gone from the snapshot", () => {
    const voidedEvent: GroupEvent = {
      id: 104,
      groupId: "group-dm",
      actorId: "me-id",
      kind: "settlement_voided",
      expenseId: null,
      settlementId: "sett-789",
      subjectUserId: "user-bob",
      payload: { amountCents: 3500 },
      createdAt: "2026-09-06T14:00:00Z",
      actor: me,
      expenseTitle: null,
    };

    useAppStore.setState({
      activity: {
        items: [recordedSettlementEvent, voidedEvent],
        oldestId: 101,
        complete: false,
        read: { status: "ready" },
        readIds: [],
        dismissedIds: [],
      },
    });

    render(<ActivityContent />);

    expect(screen.queryByRole("button", { name: /Desfazer/i })).not.toBeInTheDocument();
  });

  it("offers Ver pagamento to a third member and keeps undo party-gated", () => {
    const thirdPartyEvent: GroupEvent = {
      ...recordedSettlementEvent,
      id: 105,
      settlementId: "sett-999",
      actor: bob,
      payload: { amountCents: 4200, fromKind: "user", fromId: bob.id, toUserId: alice.id },
    };
    useAppStore.setState({
      activity: {
        items: [thirdPartyEvent],
        oldestId: 105,
        complete: false,
        read: { status: "ready" },
        readIds: [],
        dismissedIds: [],
      },
    });

    render(<ActivityContent />);

    expect(screen.getByTestId("activity-view-settlement")).toBeInTheDocument();
    expect(screen.queryByTestId("activity-undo-settlement")).not.toBeInTheDocument();
  });

  it("opens the shared settlement popover from the activity row", async () => {
    const { refreshSettlement } = await import("@/settlements/application/load-payment");

    render(<ActivityContent />);
    fireEvent.click(screen.getByTestId("activity-view-settlement"));

    await waitFor(() => {
      expect(refreshSettlement).toHaveBeenCalledWith("sett-789", "group-dm");
    });
    expect(screen.getByTestId("settlement-detail-popover")).toBeInTheDocument();
  });

  it("renders empty state when items is empty", () => {
    useAppStore.setState({
      activity: {
        items: [],
        oldestId: null,
        complete: false,
        read: { status: "ready" },
        readIds: [],
        dismissedIds: [],
      },
    });

    render(<ActivityContent />);

    expect(screen.getByText("Nenhuma atividade ainda")).toBeInTheDocument();
    expect(
      screen.getByText("As atividades dos seus grupos aparecerão aqui."),
    ).toBeInTheDocument();
  });

  it("renders skeleton when not hydrated", () => {
    useAppStore.setState({
      hydrated: false,
    });

    const { container } = render(<ActivityContent />);

    expect(container.querySelectorAll(".animate-pulse, [class*='shimmer']").length).toBeGreaterThan(0);
    expect(screen.queryByText("Nenhuma atividade ainda")).not.toBeInTheDocument();
  });

  function seedGuestPayment(toUserId: string) {
    const settlement: Settlement = {
      ...activeSettlement,
      fromKind: "guest",
      fromId: "guest-ana",
      toUserId,
    };
    const event: GroupEvent = {
      ...recordedSettlementEvent,
      subjectUserId: null,
      payload: { amountCents: 3500, fromKind: "guest", fromId: "guest-ana", toUserId },
    };
    useAppStore.setState({
      groups: {
        "group-1": groupNormal,
        "group-dm": {
          ...groupDm,
          formerGuests: [{ id: "guest-ana", displayName: "Ana Convidada", expenseId: "exp-guest" }],
          settlements: [settlement],
        },
      },
      activity: { ...useAppStore.getState().activity, items: [event] },
    });
  }

  it("renders a guest payer's name in the activity sentence", () => {
    seedGuestPayment(me.id);

    render(<ActivityContent />);

    expect(screen.getByText(/Ana Convidada pagou.*35,00 pra você/)).toBeInTheDocument();
  });

  it("offers Desfazer on a guest-origin settlement only to its creditor", () => {
    seedGuestPayment(me.id);
    const { unmount } = render(<ActivityContent />);

    expect(screen.getByTestId("activity-undo-settlement")).toBeInTheDocument();
    unmount();

    seedGuestPayment(alice.id);
    render(<ActivityContent />);

    expect(screen.queryByTestId("activity-undo-settlement")).not.toBeInTheDocument();
    expect(screen.getByTestId("activity-view-settlement")).toBeInTheDocument();
  });
});
