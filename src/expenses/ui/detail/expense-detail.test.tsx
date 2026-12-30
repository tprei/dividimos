import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ExpenseDetail } from "./expense-detail";
import { RequestError } from "@/shared/kernel/request-error";
import { deleteExpense } from "@/expenses/application/save-expense";
import { createGuestClaimToken } from "@/groups/application/claim-guest";
import { loadExpense } from "@/expenses/application/load-expenses";
import { useAppStore } from "@/store/app-store";
import { expenseReadKey } from "@/store/read-keys";
import { useKeyStore } from "@/keys/application/keys-store";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { ExpenseDetail as ExpenseDetailType } from "@/ledger/domain/expense-record";
import type { Me, Person } from "@/people/domain/person";
import type * as LedgerWriteIntent from "@/ledger/application/write-intent";
import { restoreExpense } from "@/expenses/application/save-expense";

const routerMock = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  back: vi.fn(),
  prefetch: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => routerMock,
}));

const toastMock = vi.hoisted(() =>
  Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
);

vi.mock("react-hot-toast", () => ({ default: toastMock }));

vi.mock("@/expenses/application/load-expenses", () => ({
  loadExpense: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/expenses/application/save-expense", () => ({
  deleteExpense: vi.fn().mockResolvedValue({
    groupId: "g1",
    ledgerVersion: 2,
    eventId: 1,
  }),
  restoreExpense: vi.fn().mockResolvedValue({
    groupId: "g1",
    ledgerVersion: 2,
    eventId: 1,
  }),
  expenseGroupId: vi.fn(async () => "g1"),
}));

vi.mock("@/ledger/application/write-intent", async (importOriginal) => ({
  ...(await importOriginal<typeof LedgerWriteIntent>()),
  newDeleteIntent: ({ groupId, expenseId }: { groupId: string; expenseId: string }) => ({
    kind: "delete_expense",
    groupId,
    targetId: expenseId,
  }),
  newRestoreIntent: ({ groupId, expenseId }: { groupId: string; expenseId: string }) => ({
    kind: "restore_expense",
    groupId,
    targetId: expenseId,
  }),
}));

vi.mock("@/groups/application/claim-guest", () => ({
  createGuestClaimToken: vi.fn().mockResolvedValue({ token: "gst1_token", linkKey: null, expiresAt: "2099-01-01T00:00:00.000Z" }),
}));

const me: Me = {
  id: "user-1",
  handle: "alice",
  name: "Alice",
  avatarUrl: null,
  isBot: false,
  email: "alice@example.com",
  onboarded: true,
  notificationPreferences: {},
};

function snapshot(): GroupSnapshot {
  return {
    group: {
      id: "g1",
      kind: "group",
      name: "Viagem",
      creatorId: "user-1",
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00Z",
    },
    dmState: "normal",
    dmCounterparty: null,
    members: [
      {
        groupId: "g1",
        userId: "user-1",
        status: "accepted",
        invitedBy: null,
        acceptedAt: null,
        user: { id: "user-1", handle: "alice", name: "Alice", avatarUrl: null, isBot: false },
      },
      {
        groupId: "g1",
        userId: "user-2",
        status: "accepted",
        invitedBy: null,
        acceptedAt: null,
        user: { id: "user-2", handle: "carol", name: "Carol Souza", avatarUrl: null, isBot: false },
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
    lastActivityAt: "2026-01-02T00:00:00Z",
    pairwiseEdges: [],
    archivedAt: null,
    formerGuests: [],
    formerMembers: [],
    financialHistorySharedAt: null,
  };
}

function makeDetail(
  status: "active" | "deleted" = "active",
): ExpenseDetailType {
  return {
    expense: {
      id: "e1",
      groupId: "g1",
      creatorId: "user-1",
      status,
      currentVersionNo: 2,
      lastRecordedVersionNo: 2,
      occurredOn: "2026-09-01",
      createdAt: "2026-09-01T12:00:00Z",
      deletedAt: status === "deleted" ? "2026-09-02T12:00:00Z" : null,
      deletedBy: status === "deleted" ? "user-1" : null,
    },
    current: {
      expenseId: "e1",
      versionNo: 2,
      authorId: "user-2",
      createdAt: "2026-09-02T12:00:00Z",
      occurredOn: "2026-09-01",
      title: "Jantar",
      merchantName: "Restaurante Mar",
      expenseType: "single_amount",
      totalCents: 12000,
      serviceFeeBasisPoints: 0,
      fixedFeeCents: 0,
      discountCents: 0,
      payload: {
        items: [],
        participants: [
          { kind: "user", userId: "user-1" },
          { kind: "guest", guestId: "guest-1", displayName: "Bruno" },
        ],
        shares: [7000, 5000],
        payers: [{ participantIndex: 0, amountCents: 12000 }],
        itemAssignments: null,
      },
      changeSummary: {
        title: ["Almoço", "Jantar"],
        totalCents: null,
        participantsAdded: [],
        participantsRemoved: [],
        payersChanged: false,
      },
    },
    versions: [
      {
        expenseId: "e1",
        versionNo: 1,
        authorId: "user-1",
        createdAt: "2026-09-01T12:00:00Z",
        occurredOn: "2026-09-01",
        title: "Almoço",
        merchantName: "Restaurante Mar",
        expenseType: "single_amount",
        totalCents: 12000,
        serviceFeeBasisPoints: 0,
        fixedFeeCents: 0,
        discountCents: 0,
        payload: {
          items: [],
          participants: [
            { kind: "user", userId: "user-1" },
            { kind: "guest", guestId: "guest-1", displayName: "Bruno" },
          ],
          shares: [7000, 5000],
          payers: [{ participantIndex: 0, amountCents: 12000 }],
          itemAssignments: null,
        },
        changeSummary: null,
      },
      {
        expenseId: "e1",
        versionNo: 2,
        authorId: "user-2",
        createdAt: "2026-09-02T12:00:00Z",
        occurredOn: "2026-09-01",
        title: "Jantar",
        merchantName: "Restaurante Mar",
        expenseType: "single_amount",
        totalCents: 12000,
        serviceFeeBasisPoints: 0,
        fixedFeeCents: 0,
        discountCents: 0,
        payload: {
          items: [],
          participants: [
            { kind: "user", userId: "user-1" },
            { kind: "guest", guestId: "guest-1", displayName: "Bruno" },
          ],
          shares: [7000, 5000],
          payers: [{ participantIndex: 0, amountCents: 12000 }],
          itemAssignments: null,
        },
        changeSummary: {
          title: ["Almoço", "Jantar"],
          totalCents: null,
          participantsAdded: [],
          participantsRemoved: [],
          payersChanged: false,
        },
      },
    ],
    participants: [
      {
        participantIndex: 0,
        kind: "user",
        shareCents: 7000,
        paidCents: 12000,
        user: { id: "user-1", handle: "alice", name: "Alice", avatarUrl: null, isBot: false },
        guest: null,
      },
      {
        participantIndex: 1,
        kind: "guest",
        shareCents: 5000,
        paidCents: 0,
        user: null,
        guest: {
          id: "guest-1",
          displayName: "Bruno",
          claimedBy: null,
          claimLinkGeneration: 0,
        },
      },
    ],
    group: {
      id: "g1",
      name: "Viagem",
      kind: "group",
    },
  };
}

function seedStore(
  status: "active" | "deleted" = "active",
  assignmentRoom?: { id: string; hostUserId: string },
) {
  const d = makeDetail(status);
  useAppStore.setState({
    hydrated: true,
    me,
    groups: { g1: snapshot() },
    groupOrder: ["g1"],
    expenseDetails: { e1: d },
    assignmentRoomsByExpenseId: assignmentRoom ? { e1: assignmentRoom } : {},
  });
}

beforeEach(() => {
  useAppStore.getState().reset();
  useKeyStore.setState({ status: "ready" });
  vi.clearAllMocks();
  vi.mocked(loadExpense).mockResolvedValue(undefined);
  window.localStorage.clear();
});

describe("ExpenseDetail", () => {
  it("shows guest row with Convidado chip and renders history sentences", () => {
    seedStore("active");
    render(<ExpenseDetail expenseId="e1" />);

    expect(screen.getByText("Convidado")).toBeInTheDocument();
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    expect(screen.getByText("Alice criou a conta")).toBeInTheDocument();
    expect(
      screen.getByText("Carol Souza mudou o nome de “Almoço” para “Jantar”"),
    ).toBeInTheDocument();
  });

  it("names a guest who was taken off the bill in its history", () => {
    seedStore("active");
    const detail = makeDetail("active");
    const [created, edited] = detail.versions;
    const withoutBruno = {
      ...edited,
      payload: { ...edited.payload, participants: [{ kind: "user" as const, userId: "user-1" }], shares: [12000] },
      changeSummary: {
        title: null, totalCents: null, participantsAdded: [], participantsRemoved: ["guest-1"], payersChanged: false,
      },
    };
    useAppStore.setState({
      expenseDetails: {
        e1: {
          ...detail, current: withoutBruno, versions: [created, withoutBruno], participants: detail.participants.slice(0, 1),
        },
      },
    });
    render(<ExpenseDetail expenseId="e1" />);

    expect(screen.getByText("Carol Souza removeu Bruno")).toBeInTheDocument();
  });

  it("leads with what the viewer lent and lists every share", () => {
    seedStore("active");
    render(<ExpenseDetail expenseId="e1" />);

    const summary = screen.getByRole("region", { name: "Resumo da conta" });
    expect(summary).toHaveTextContent(/Você adiantou\s*R\$\s50,00/);
    expect(summary).toHaveTextContent(/Total da conta\s*R\$\s120,00/);
    expect(summary).toHaveTextContent(/Quem pagou\s*Você/);
    expect(screen.queryByRole("heading", { name: "Quem pagou" })).not.toBeInTheDocument();

    const list = within(screen.getByRole("list", { name: "Participantes" }));
    const rows = list.getAllByRole("listitem");
    expect(within(rows[0]).getByText("Você")).toBeInTheDocument();
    expect(within(rows[0]).getByLabelText("Parte de Alice nessa conta").textContent).toBe("R$\u00a070,00");
    expect(rows[0]).toHaveTextContent("Pagou R$ 120,00");
    expect(rows[0]).toHaveTextContent("recebe R$ 50,00");
    expect(within(rows[1]).getByText("Convidado")).toBeInTheDocument();
    expect(within(rows[1]).getByLabelText("Parte de Bruno nessa conta").textContent).toBe("R$\u00a050,00");
    expect(screen.queryByText(/depois de entrar/i)).not.toBeInTheDocument();
  });

  it("shows a part claimed from a guest as the claimer's own", () => {
    seedStore("active");
    const detail = makeDetail("active");
    const [alice, bruno] = detail.participants;
    const carol: Person = { id: "user-2", handle: "carol", name: "Carol Souza", avatarUrl: null, isBot: false };
    detail.participants = [
      alice,
      { ...bruno, user: carol, guest: { id: "guest-1", displayName: "Bruno", claimedBy: carol.id, claimLinkGeneration: 1 } },
    ];
    useAppStore.setState({ expenseDetails: { e1: detail } });
    const { unmount } = render(<ExpenseDetail expenseId="e1" />);

    const shares = () => within(screen.getByRole("list", { name: "Participantes" })).getAllByRole("listitem");
    expect(shares()[1]).toHaveTextContent(/Carol Souza\s*R\$\s50,00/);
    expect(screen.queryByText("Convidado")).not.toBeInTheDocument();
    unmount();

    useAppStore.setState({ me: { ...me, id: carol.id, handle: carol.handle, name: carol.name } });
    render(<ExpenseDetail expenseId="e1" />);

    expect(screen.getByRole("region", { name: "Resumo da conta" })).toHaveTextContent(/^Sua parte\s*R\$\s50,00/);
    expect(shares()[1]).toHaveTextContent(/Você\s*R\$\s50,00/);
  });

  it("names someone who claimed two guests once in an item they shared", () => {
    seedStore("active");
    const detail = makeDetail("active");
    const carol: Person = { id: "user-2", handle: "carol", name: "Carol Souza", avatarUrl: null, isBot: false };
    const claimed = (participantIndex: number, id: string, displayName: string) => ({
      participantIndex, kind: "guest" as const, shareCents: 4000, paidCents: 0, user: carol,
      guest: { id, displayName, claimedBy: carol.id, claimLinkGeneration: 1 },
    });
    detail.participants = [
      { ...detail.participants[0], shareCents: 4000 },
      claimed(1, "guest-1", "Bruno"),
      claimed(2, "guest-2", "Davi"),
    ];
    detail.current = {
      ...detail.current,
      expenseType: "itemized",
      payload: {
        items: [{ description: "Pizza", quantityMilliunits: 1000, unitPriceCents: 12000, totalPriceCents: 12000 }],
        participants: [
          { kind: "user", userId: "user-1" },
          { kind: "guest", guestId: "guest-1", displayName: "Bruno" },
          { kind: "guest", guestId: "guest-2", displayName: "Davi" },
        ],
        shares: [4000, 4000, 4000],
        payers: [{ participantIndex: 0, amountCents: 12000 }],
        itemAssignments: [0, 1, 2].map((participantIndex) => ({ itemIndex: 0, participantIndex, amountCents: 4000 })),
      },
    };
    useAppStore.setState({ expenseDetails: { e1: detail } });
    render(<ExpenseDetail expenseId="e1" />);

    expect(
      screen.getByLabelText(/^Dividido entre Carol e Alice: Carol R\$\s80,00, Alice R\$\s40,00$/),
    ).toBeInTheDocument();
  });

  it.each([
    { discountCents: 2500, shown: ["Desconto−R$ 25,00"] },
    { discountCents: 0, shown: [] },
  ])("shows a discount of $discountCents cents as $shown", ({ discountCents, shown }) => {
    seedStore("active");
    const detail = makeDetail("active");
    detail.current = {
      ...detail.current,
      expenseType: "itemized",
      fixedFeeCents: 199,
      discountCents,
      payload: {
        ...detail.current.payload,
        items: [{ description: "Pizza", quantityMilliunits: 1000, unitPriceCents: 14301, totalPriceCents: 14301 }],
        itemAssignments: [{ itemIndex: 0, participantIndex: 0, amountCents: 14301 }],
      },
    };
    useAppStore.setState({ expenseDetails: { e1: detail } });
    render(<ExpenseDetail expenseId="e1" />);

    const lines = screen.queryAllByText("Desconto").map((label) => label.parentElement?.textContent.replace("\u00a0", " "));
    expect(lines).toEqual(shown);
  });

  it("opens the invite surface from the guest row and issues a link only when asked", async () => {
    const user = userEvent.setup();
    seedStore("active");
    render(<ExpenseDetail expenseId="e1" />);

    await user.click(
      screen.getByRole("button", { name: "Convidar Bruno" }),
    );

    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText("Convidar Bruno"),
    ).toBeInTheDocument();
    expect(dialog).toHaveTextContent("Parte de R$ 50,00");
    // Opening a surface must not mint a credential.
    expect(createGuestClaimToken).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("button", { name: "Gerar link" }));

    await waitFor(() => {
      expect(createGuestClaimToken).toHaveBeenCalledWith({ guestId: "guest-1", groupId: "g1", onSend: expect.any(Function) });
    });
    await waitFor(() => {
      expect(loadExpense).toHaveBeenCalledWith("e1");
    });
  });

  it("leads with the viewer's share when someone else paid", () => {
    seedStore("active");
    const detail = makeDetail();
    detail.participants[0].paidCents = 0;
    detail.participants[1].paidCents = 12000;
    detail.current.payload.payers = [{ participantIndex: 1, amountCents: 12000 }];
    useAppStore.setState({ expenseDetails: { e1: detail } });
    render(<ExpenseDetail expenseId="e1" />);

    const summary = screen.getByRole("region", { name: "Resumo da conta" });
    expect(summary).toHaveTextContent(/Sua parte\s*R\$\s70,00/);
    expect(summary).toHaveTextContent(/Quem pagou\s*Bruno/);
  });

  it("leads with the total for someone who isn't in the bill", () => {
    seedStore("active");
    useAppStore.setState({ me: { ...me, id: "someone-else" } });
    render(<ExpenseDetail expenseId="e1" />);

    expect(screen.getByRole("region", { name: "Resumo da conta" })).toHaveTextContent(/^Total da conta\s*R\$\s120,00/);
  });

  it("shows deleted banner and Restaurar button when status is deleted", () => {
    seedStore("deleted");
    render(<ExpenseDetail expenseId="e1" />);

    expect(screen.getByText("Conta excluída")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Restaurar" }),
    ).toBeInTheDocument();
  });

  it("toasts once when another member deletes the bill being viewed", () => {
    seedStore("active");
    render(<ExpenseDetail expenseId="e1" />);

    act(() => {
      useAppStore.setState({
        reads: { [expenseReadKey("e1")]: { status: "ready" } },
      });
    });

    const deleted = makeDetail("deleted");
    deleted.expense.deletedBy = "user-2";
    act(() => {
      useAppStore.setState({ expenseDetails: { e1: deleted } });
    });

    expect(toastMock).toHaveBeenCalledTimes(1);
    expect(toastMock).toHaveBeenCalledWith("Carol Souza excluiu essa conta");
  });

  it("resolves a former member's name for the deletion toast", () => {
    seedStore("active");
    render(<ExpenseDetail expenseId="e1" />);

    act(() => {
      useAppStore.setState({
        groups: {
          g1: {
            ...snapshot(),
            formerGuests: [],
            formerMembers: [
              { id: "user-9", handle: "duda", name: "Duda Lima", avatarUrl: null, isBot: false },
            ],
          },
        },
        reads: { [expenseReadKey("e1")]: { status: "ready" } },
      });
    });

    const deleted = makeDetail("deleted");
    deleted.expense.deletedBy = "user-9";
    act(() => {
      useAppStore.setState({ expenseDetails: { e1: deleted } });
    });

    expect(toastMock).toHaveBeenCalledTimes(1);
    expect(toastMock).toHaveBeenCalledWith("Duda Lima excluiu essa conta");
  });

  it("does not toast when the first ready read delivers the cached bill as deleted", () => {
    seedStore("active");
    render(<ExpenseDetail expenseId="e1" />);

    const deleted = makeDetail("deleted");
    deleted.expense.deletedBy = "user-2";
    act(() => {
      useAppStore.setState({
        expenseDetails: { e1: deleted },
        reads: { [expenseReadKey("e1")]: { status: "ready" } },
      });
    });

    expect(screen.getByText("Conta excluída")).toBeInTheDocument();
    expect(toastMock).not.toHaveBeenCalled();
  });

  it("does not toast the transition when the viewer deleted the bill", () => {
    seedStore("active");
    render(<ExpenseDetail expenseId="e1" />);

    act(() => {
      useAppStore.setState({
        reads: { [expenseReadKey("e1")]: { status: "ready" } },
      });
    });

    act(() => {
      useAppStore.setState({ expenseDetails: { e1: makeDetail("deleted") } });
    });

    expect(screen.getByText("Conta excluída")).toBeInTheDocument();
    expect(toastMock).not.toHaveBeenCalled();
  });

  it("does not toast when opening an already-deleted bill", () => {
    seedStore("deleted");
    render(<ExpenseDetail expenseId="e1" />);

    act(() => {
      useAppStore.setState({
        reads: { [expenseReadKey("e1")]: { status: "ready" } },
      });
    });

    expect(screen.getByText("Conta excluída")).toBeInTheDocument();
    expect(toastMock).not.toHaveBeenCalled();
  });

  it("does not toast again when a failed restore republishes the same deletion", () => {
    seedStore("deleted");
    render(<ExpenseDetail expenseId="e1" />);

    act(() => {
      useAppStore.setState({
        reads: { [expenseReadKey("e1")]: { status: "ready" } },
      });
    });

    const republished = useAppStore.getState().expenseDetails["e1"];
    act(() => {
      useAppStore.setState({
        expenseDetails: {
          e1: {
            ...republished,
            expense: { ...republished.expense, status: "active", deletedAt: null, deletedBy: null },
          },
        },
      });
    });
    act(() => {
      useAppStore.setState({ expenseDetails: { e1: republished } });
    });

    expect(screen.getByText("Conta excluída")).toBeInTheDocument();
    expect(toastMock).not.toHaveBeenCalled();
  });

  it("marks the deletion as yours with Restaurar enabled while the delete is pending", async () => {
    const user = userEvent.setup();
    seedStore("active");
    render(<ExpenseDetail expenseId="e1" />);

    act(() => {
      useAppStore.setState({
        reads: { [expenseReadKey("e1")]: { status: "ready" } },
      });
    });

    vi.mocked(deleteExpense).mockImplementationOnce(() => new Promise(() => {}));
    await user.click(screen.getByRole("button", { name: "Mais opções" }));
    await user.click(screen.getByRole("button", { name: "Excluir conta" }));
    await user.click(await screen.findByRole("button", { name: "Excluir" }));

    const deleted = makeDetail("deleted");
    deleted.expense.deletedBy = me.id;
    act(() => {
      useAppStore.setState({ expenseDetails: { e1: deleted } });
    });

    expect(screen.getByText("Você excluiu essa conta")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Restaurar" })).toBeEnabled();
  });

  it("hides Restaurar from a member who is neither creator nor participant", () => {
    const detail = makeDetail("deleted");
    detail.expense.creatorId = "user-2";
    detail.current.payload.participants = [{ kind: "user", userId: "user-2" }];
    useAppStore.setState({ expenseDetails: { e1: detail } });
    render(<ExpenseDetail expenseId="e1" />);

    expect(screen.getByText("Conta excluída")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Restaurar" })).not.toBeInTheDocument();
  });

  it("calls deleteExpense when confirming exclusion in dialog", async () => {
    const user = userEvent.setup();
    seedStore("active");
    render(<ExpenseDetail expenseId="e1" />);

    await user.click(screen.getByRole("button", { name: "Mais opções" }));
    await user.click(screen.getByRole("button", { name: "Excluir conta" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Excluir conta?")).toBeInTheDocument();

    const confirmButton = within(dialog).getByRole("button", {
      name: "Excluir",
    });
    await user.click(confirmButton);

    await waitFor(() => {
      expect(deleteExpense).toHaveBeenCalledWith({
        kind: "delete_expense",
        groupId: "g1",
        targetId: "e1",
      });
    });
  });

  it("hides linked mutation actions from a nonhost party", async () => {
    const user = userEvent.setup();
    seedStore("active", { id: "room-1", hostUserId: "user-2" });
    render(<ExpenseDetail expenseId="e1" />);
    await user.click(screen.getByRole("button", { name: "Mais opções" }));
    expect(screen.queryByRole("button", { name: "Editar conta" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Excluir conta" })).not.toBeInTheDocument();
  });

  it("links a room host back to the read-only board", async () => {
    const user = userEvent.setup();
    seedStore("active", { id: "room-1", hostUserId: me.id });
    render(<ExpenseDetail expenseId="e1" />);

    await user.click(screen.getByRole("button", { name: "Mais opções" }));
    await user.click(screen.getByRole("button", { name: "Ver sala" }));
    expect(routerMock.push).toHaveBeenCalledWith("/room/room-1");
    expect(screen.getByRole("button", { name: "Editar conta" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Excluir conta" })).toBeInTheDocument();
  });

  it("audits room consumption and history in keyboard-accessible tabs without losing guest actions", async () => {
    const user = userEvent.setup();
    seedStore("active", { id: "room-1", hostUserId: me.id });
    const detail = makeDetail();
    detail.current.expenseType = "itemized";
    detail.current.payload.items = [{
      description: "Jantar completo",
      quantityMilliunits: 1000,
      unitPriceCents: 12000,
      totalPriceCents: 12000,
    }];
    detail.current.payload.itemAssignments = [
      { itemIndex: 0, participantIndex: 0, amountCents: 7000 },
      { itemIndex: 0, participantIndex: 1, amountCents: 5000 },
    ];
    useAppStore.setState({ expenseDetails: { e1: detail } });
    const { unmount } = render(<ExpenseDetail expenseId="e1" />);

    const people = screen.getByRole("radio", { name: "Por pessoa" });
    expect(people).toBeChecked();
    expect(screen.getByLabelText("Parte de Bruno nessa conta")).toHaveTextContent("R$ 50,00");
    expect(screen.queryByText("Jantar completo")).not.toBeInTheDocument();
    expect(screen.queryByText("Alice criou a conta")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Resumo por pessoa" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "Por item" }));
    const itemList = screen.getByRole("list", { name: "Itens" });
    expect(itemList).toHaveTextContent("Jantar completo");
    expect(itemList).not.toHaveTextContent("1×");
    expect(screen.queryByRole("list", { name: "Participantes" })).not.toBeInTheDocument();

    await user.keyboard("{ArrowRight}{ArrowRight}");
    expect(screen.getByRole("radio", { name: "Histórico" })).toHaveFocus();
    expect(screen.getByText("Alice criou a conta")).toBeInTheDocument();

    await user.click(people);
    await user.click(screen.getByRole("button", { name: "Convidar Bruno" }));
    expect(await screen.findByRole("dialog")).toHaveTextContent("Parte de R$ 50,00");
    expect(createGuestClaimToken).not.toHaveBeenCalled();

    unmount();
    render(<ExpenseDetail expenseId="e1" />);
    expect(screen.getByRole("radio", { name: "Por pessoa" })).toBeChecked();
  });

  it("renders EmptyState when expense is not found", async () => {
    vi.mocked(loadExpense).mockRejectedValueOnce(
      new RequestError("expense_not_found"),
    );

    render(<ExpenseDetail expenseId="e-missing" />);

    await waitFor(() => {
      expect(
        screen.getByText("Essa conta não está mais disponível"),
      ).toBeInTheDocument();
    });
    expect(screen.queryByRole("status", { name: "Carregando conta" })).not.toBeInTheDocument();
  });

  it("shows the bill skeleton with a working back button while the expense loads", async () => {
    const user = userEvent.setup();
    useAppStore.setState({
      hydrated: true,
      me,
      groups: { g1: snapshot() },
      groupOrder: ["g1"],
      reads: { [expenseReadKey("e1")]: { status: "loading" } },
    });

    render(<ExpenseDetail expenseId="e1" />);

    expect(screen.getByRole("status", { name: "Carregando conta" })).toBeInTheDocument();
    expect(screen.getByText("Total da conta")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Voltar" }));
    expect(routerMock.back).toHaveBeenCalledOnce();
  });

  it("shows Excluindo… on the confirmation while the delete is in flight", async () => {
    const user = userEvent.setup();
    seedStore("active");
    vi.mocked(deleteExpense).mockImplementationOnce(() => new Promise(() => {}));
    render(<ExpenseDetail expenseId="e1" />);

    await user.click(screen.getByRole("button", { name: "Mais opções" }));
    await user.click(screen.getByRole("button", { name: "Excluir conta" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Excluir" }));

    const deleting = within(dialog).getByRole("button", { name: "Excluindo…" });
    expect(deleting).toHaveAttribute("aria-busy", "true");
    expect(deleting).toBeDisabled();
  });

  it("shows Restaurando… on Restaurar while the restore is in flight", async () => {
    const user = userEvent.setup();
    seedStore("deleted");
    vi.mocked(restoreExpense).mockImplementationOnce(() => new Promise(() => {}));
    render(<ExpenseDetail expenseId="e1" />);

    await user.click(screen.getByRole("button", { name: "Restaurar" }));

    const restoring = screen.getByRole("button", { name: "Restaurando…" });
    expect(restoring).toHaveAttribute("aria-busy", "true");
    expect(restoring).toBeDisabled();
  });

  it("keeps the failed view on screen with its retry pending while the bill reloads", async () => {
    const user = userEvent.setup();
    useAppStore.setState({
      hydrated: true,
      me,
      groups: { g1: snapshot() },
      groupOrder: ["g1"],
      reads: { [expenseReadKey("e1")]: { status: "error", code: "network" } },
    });
    render(<ExpenseDetail expenseId="e1" />);
    vi.mocked(loadExpense).mockImplementationOnce(() => {
      useAppStore.setState({ reads: { [expenseReadKey("e1")]: { status: "loading" } } });
      return new Promise(() => {});
    });
    await user.click(screen.getByRole("button", { name: /Tentar novamente/ }));

    const retry = screen.getByRole("button", { name: "Tentando…" });
    expect(retry).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Carregando conta" })).not.toBeInTheDocument();
  });

  it("shows a bill again when it can be read after having been unavailable", async () => {
    vi.mocked(loadExpense).mockRejectedValueOnce(new RequestError("not_a_member"));

    const { rerender } = render(<ExpenseDetail expenseId="e1" />);
    expect(await screen.findByText("Essa conta não está mais disponível")).toBeInTheDocument();

    rerender(<ExpenseDetail expenseId="e2" />);
    act(() => seedStore());
    rerender(<ExpenseDetail expenseId="e1" />);

    expect(await screen.findByText("Alice criou a conta")).toBeInTheDocument();
    expect(screen.queryByText("Essa conta não está mais disponível")).not.toBeInTheDocument();
  });

  it("asks for access while the bill's group is locked and reloads once a group key opens", async () => {
    vi.mocked(loadExpense).mockClear();
    useAppStore.setState({
      expenseDetails: {},
      reads: { [expenseReadKey("e1")]: { status: "error", code: "group_locked" } },
    });
    render(<ExpenseDetail expenseId="e1" />);

    expect(screen.getByText("Acesso pendente")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pedir acesso" })).toBeInTheDocument();
    expect(screen.queryByText("Não foi possível carregar")).not.toBeInTheDocument();
    expect(loadExpense).toHaveBeenCalledTimes(1);

    act(() => useKeyStore.getState().countOpenedEpoch());
    await waitFor(() => expect(loadExpense).toHaveBeenCalledTimes(2));
  });
});
