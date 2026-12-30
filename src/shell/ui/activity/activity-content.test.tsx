import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ActivityContent } from "./activity-content";
import { voidSettlement } from "@/settlements/application/save-payment";
import { loadActivity } from "@/shell/application/load-activity";
import { useAppStore } from "@/store/app-store";
import type { GroupEvent } from "@/conversations/domain/message";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { Settlement } from "@/ledger/domain/settlement-record";
import type { Me, Person } from "@/people/domain/person";
import type * as LedgerWriteIntent from "@/ledger/application/write-intent";

vi.mock("@/shell/application/load-activity", () => ({
  loadActivity: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/settlements/application/load-payment", () => ({
  loadSettlement: vi.fn().mockResolvedValue(undefined),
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

const alice: Person = {
  id: "user-alice",
  handle: "alice",
  name: "Alice",
  avatarUrl: null,
  isBot: false,
};

const bob: Person = {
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
  payload: {},
  createdAt: "2026-09-06T12:00:00Z",
  actor: alice,
  expenseTitle: "Almoço",
  bill: {
    totalCents: 5000,
    previousTotalCents: null,
    myShareCents: 2500,
    myPaidCents: 0,
    payerIds: ["user-alice"],
    change: null,
  },
};

const editedEvent: GroupEvent = {
  ...expenseCreatedEvent,
  id: 106,
  kind: "expense_edited",
  bill: {
    totalCents: 7500,
    previousTotalCents: 5000,
    myShareCents: 3750,
    myPaidCents: 0,
    payerIds: ["user-alice"],
    change: "total",
  },
};

const dmEvent: GroupEvent = {
  id: 102,
  groupId: "group-dm",
  actorId: "user-bob",
  kind: "expense_created",
  expenseId: "exp-456",
  settlementId: null,
  subjectUserId: null,
  payload: {},
  createdAt: "2026-09-06T12:30:00Z",
  actor: bob,
  expenseTitle: "Café",
  bill: {
    totalCents: 2000,
    previousTotalCents: null,
    myShareCents: 1000,
    myPaidCents: 2000,
    payerIds: ["me-id"],
    change: null,
  },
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
        readIds: [],
        dismissedIds: [],
      },
      reads: { activity: { status: "ready" } },
    });
  });

  it("shows a retry instead of an empty history when the first read failed", () => {
    useAppStore.setState({
      activity: {
        items: [],
        oldestId: null,
        complete: false,
        readIds: [],
        dismissedIds: [],
      },
      reads: { activity: { status: "error", code: "network" } },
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
        readIds: [],
        dismissedIds: [],
      },
      reads: { activity: { status: "error", code: "network" } },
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
        readIds: [],
        dismissedIds: [],
      },
      reads: { activity: { status: "ready" } },
    });

    render(<ActivityContent />);

    expect(screen.queryByRole("button", { name: "Carregar mais" })).toBeNull();
  });

  function showOnly(...items: GroupEvent[]) {
    useAppStore.setState((state) => ({ activity: { ...state.activity, items } }));
  }

  it("shows what each bill was, its amount and the viewer's part, under its group", () => {
    render(<ActivityContent />);

    const lunch = screen.getByRole("link", { name: /^Almoço\s*R\$\s50,00\s*Alice pagou\s*sua parte R\$\s25,00$/ });
    expect(lunch).toHaveAttribute("href", "/app/bill/exp-123");
    const coffee = screen.getByRole("link", { name: /^Café\s*R\$\s20,00\s*Você pagou\s*você adiantou R\$\s10,00$/ });
    expect(coffee).toHaveAttribute("href", "/app/bill/exp-456");
    expect(screen.getByRole("button", { name: /^Bob pagou você\s*R\$\s35,00$/ })).toBeInTheDocument();

    expect(screen.getByRole("link", { name: "Amigos da Praia" })).toHaveAttribute("href", "/app/groups/group-1");
    expect(screen.getByRole("link", { name: "Bob" })).toHaveAttribute("href", "/app/conversations/user-bob");
  });

  it("strikes the old total of an edited bill", () => {
    showOnly(editedEvent);
    render(<ActivityContent />);

    expect(screen.getByRole("link", { name: /Alice mudou o valor/ })).toBeInTheDocument();
    expect(screen.getByText(/50,00/).closest("s")).not.toBeNull();
    expect(screen.getByText(/75,00/).closest("s")).toBeNull();
  });

  it("strikes a deleted bill", () => {
    showOnly({ ...expenseCreatedEvent, kind: "expense_deleted" });
    render(<ActivityContent />);

    expect(screen.getByText("Almoço")).toHaveClass("line-through");
    expect(screen.getByText("Alice apagou")).toBeInTheDocument();
    expect(screen.queryByText(/sua parte/)).toBeNull();
  });

  it("folds people who joined the same day into one line", () => {
    const joined = (id: number, person: Person): GroupEvent => ({
      ...expenseCreatedEvent,
      id,
      kind: "member_joined",
      expenseId: null,
      expenseTitle: null,
      bill: undefined,
      actorId: person.id,
      subjectUserId: person.id,
      actor: person,
    });
    showOnly(joined(108, me), joined(107, alice));
    render(<ActivityContent />);

    expect(screen.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      expect.stringMatching(/Você e Alice entraram no grupo$/),
    ]);
  });

  it("says a payment left two people even, or a whole group", () => {
    showOnly({ ...recordedSettlementEvent, clears: "group" });
    const { unmount } = render(<ActivityContent />);
    expect(screen.getByText("Vocês estão quites")).toBeInTheDocument();
    unmount();

    showOnly({ ...recordedSettlementEvent, groupId: "group-1", clears: "group" });
    render(<ActivityContent />);
    expect(screen.getByText("Tudo acertado")).toBeInTheDocument();
  });

  it("groups events across calendar boundaries", () => {
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(today.getDate() - 1);
    useAppStore.setState((state) => ({
      activity: {
        ...state.activity,
        items: [
          {
            ...recordedSettlementEvent,
            kind: "member_joined",
            settlementId: null,
            payload: {},
            createdAt: today.toISOString(),
          },
          { ...expenseCreatedEvent, createdAt: yesterday.toISOString() },
        ],
      },
    }));
    render(<ActivityContent />);
    const links = (day: string) =>
      within(screen.getByRole("region", { name: day }))
        .getAllByRole("link")
        .map((link) => link.getAttribute("href"));
    expect(links("Hoje")).toEqual(["/app/conversations/user-bob"]);
    expect(links("Ontem")).toEqual(["/app/groups/group-1", "/app/bill/exp-123"]);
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

  function openUndo() {
    fireEvent.click(screen.getByTestId("activity-view-settlement"));
    fireEvent.click(screen.getByRole("button", { name: "Desfazer pagamento" }));
    return screen.getByRole("alertdialog", { name: /Desfazer/ });
  }

  it("asks before undoing a payment, naming both people", () => {
    useAppStore.setState({
      groups: {
        "group-1": groupNormal,
        "group-dm": { ...groupDm, settlements: [activeSettlement] },
      },
      settlementDetails: { "sett-789": activeSettlement },
    });
    render(<ActivityContent />);
    const dialog = within(openUndo());

    expect(voidSettlement).not.toHaveBeenCalled();
    expect(dialog.getByText("Bob")).toBeInTheDocument();
    expect(dialog.getByText("Você")).toBeInTheDocument();
  });

  it("dismisses confirmation with Escape without voiding the payment", async () => {
    useAppStore.setState({
      groups: {
        "group-1": groupNormal,
        "group-dm": { ...groupDm, settlements: [activeSettlement] },
      },
      settlementDetails: { "sett-789": activeSettlement },
    });
    render(<ActivityContent />);
    openUndo();

    fireEvent.keyDown(document.body, { key: "Escape", code: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog", { name: /Desfazer/ })).not.toBeInTheDocument();
    });
    expect(voidSettlement).not.toHaveBeenCalled();
  });

  it("voids the payment after confirmation", async () => {
    useAppStore.setState({
      groups: {
        "group-1": groupNormal,
        "group-dm": { ...groupDm, settlements: [activeSettlement] },
      },
      settlementDetails: { "sett-789": activeSettlement },
    });
    render(<ActivityContent />);
    fireEvent.click(within(openUndo()).getByRole("button", { name: "Desfazer" }));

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
      settlementDetails: { "sett-789": activeSettlement },
    });
    render(<ActivityContent />);
    fireEvent.click(within(openUndo()).getByRole("button", { name: "Desfazer" }));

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
    expect(
      within(screen.getByRole("alertdialog", { name: /Desfazer/ })).getByRole("button", { name: "Desfazer" }),
    ).toBeEnabled();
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
        readIds: [],
        dismissedIds: [],
      },
      reads: { activity: { status: "ready" } },
    });

    useAppStore.setState({
      settlementDetails: { "sett-789": { ...activeSettlement, status: "voided", voidedAt: "2026-09-06T14:00:00Z" } },
    });
    render(<ActivityContent />);

    expect(screen.getByText("Desfeito")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("activity-view-settlement"));
    expect(screen.getByTestId("settlement-detail-popover")).toBeInTheDocument();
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
        readIds: [],
        dismissedIds: [],
      },
      reads: { activity: { status: "ready" } },
      groups: {
        "group-1": groupNormal,
        "group-dm": { ...groupDm, settlements: [{ ...activeSettlement, id: "sett-999", toUserId: alice.id }] },
      },
      settlementDetails: { "sett-999": { ...activeSettlement, id: "sett-999", toUserId: alice.id } },
    });

    render(<ActivityContent />);
    fireEvent.click(screen.getByTestId("activity-view-settlement"));

    expect(screen.getByTestId("settlement-detail-amount")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Desfazer pagamento" })).not.toBeInTheDocument();
  });

  it("opens the shared settlement popover from the activity row", async () => {
    const { loadSettlement } = await import("@/settlements/application/load-payment");

    render(<ActivityContent />);
    fireEvent.click(screen.getByTestId("activity-view-settlement"));

    await waitFor(() => {
      expect(loadSettlement).toHaveBeenCalledWith("sett-789", "group-dm");
    });
    expect(screen.getByTestId("settlement-detail-popover")).toBeInTheDocument();
  });

  it("renders empty state when items is empty", () => {
    useAppStore.setState({
      activity: {
        items: [],
        oldestId: null,
        complete: false,
        readIds: [],
        dismissedIds: [],
      },
      reads: { activity: { status: "ready" } },
    });

    render(<ActivityContent />);

    expect(screen.getByText("Nenhuma atividade ainda")).toBeInTheDocument();
    expect(screen.getByText("Contas e pagamentos dos seus grupos aparecem aqui.")).toBeInTheDocument();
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
      settlementDetails: { "sett-789": settlement },
    });
  }

  it("renders a guest payer's name in the activity sentence", () => {
    seedGuestPayment(me.id);

    render(<ActivityContent />);

    expect(screen.getByRole("button", { name: /^Ana pagou você\s*R\$\s35,00$/ })).toBeInTheDocument();
  });

  it("offers Desfazer on a guest-origin settlement only to its creditor", () => {
    seedGuestPayment(me.id);
    const { unmount } = render(<ActivityContent />);

    fireEvent.click(screen.getByTestId("activity-view-settlement"));
    expect(screen.getByRole("button", { name: "Desfazer pagamento" })).toBeInTheDocument();
    unmount();

    seedGuestPayment(alice.id);
    render(<ActivityContent />);

    fireEvent.click(screen.getByTestId("activity-view-settlement"));
    expect(screen.getByTestId("settlement-detail-amount")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Desfazer pagamento" })).not.toBeInTheDocument();
  });

  it("drops the quites line as soon as the ledger shows the payment undone", async () => {
    vi.mocked(voidSettlement).mockImplementationOnce(async () => {
      useAppStore.setState((state) => ({
        groups: { ...state.groups, "group-dm": { ...groupDm, settlements: [], voidedSettlementIds: ["sett-789"] } },
      }));
      return { groupId: "group-dm", ledgerVersion: 2, eventId: 99, settlementId: "sett-789" };
    });
    useAppStore.setState((state) => ({
      groups: { ...state.groups, "group-dm": { ...groupDm, settlements: [activeSettlement] } },
      activity: { ...state.activity, items: [{ ...recordedSettlementEvent, clears: "pair" }] },
      settlementDetails: { "sett-789": activeSettlement },
    }));
    render(<ActivityContent />);
    expect(screen.getByText("Vocês estão quites")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("activity-view-settlement"));
    fireEvent.click(screen.getByRole("button", { name: "Desfazer pagamento" }));
    fireEvent.click(await screen.findByRole("button", { name: "Desfazer" }));

    await waitFor(() => expect(screen.queryByText("Vocês estão quites")).not.toBeInTheDocument());
    expect(screen.getByText("Desfeito")).toBeInTheDocument();
    await waitFor(() => expect(loadActivity).toHaveBeenCalledTimes(2));
  });
});
