import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { ExpenseSummary } from "@/ledger/domain/expense-record";
import type { Me } from "@/people/domain/person";
import type * as LedgerWriteIntent from "@/ledger/application/write-intent";
import { useAppStore } from "@/store/app-store";
import { RequestError } from "@/shared/kernel/request-error";
import { HistoryContent } from "./history-content";
import { panHandlersOf } from "@/test/pan-handlers";

const mutations = vi.hoisted(() => ({ deleteExpense: vi.fn() }));
vi.mock("@/expenses/application/save-expense", () => mutations);

vi.mock("@/ledger/application/write-intent", async (importOriginal) => ({
  ...(await importOriginal<typeof LedgerWriteIntent>()),
  newDeleteIntent: ({ groupId, expenseId }: { groupId: string; expenseId: string }) => ({
    kind: "delete_expense",
    groupId,
    targetId: expenseId,
  }),
}));

vi.mock("@/expenses/application/load-expenses", () => ({
  loadMyExpenses: vi.fn().mockResolvedValue(undefined),
  refreshMyExpenses: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("react-hot-toast", () => ({ default: { error: vi.fn(), success: vi.fn() } }));

const navigation = vi.hoisted(() => ({
  push: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, prefetch: vi.fn(), replace: vi.fn() }),
}));

vi.mock("next/link", () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

const me: Me = {
  id: "user-1",
  handle: "alice",
  name: "Alice Souza",
  avatarUrl: null,
  isBot: false,
  email: "alice@example.com",
  onboarded: true,
  notificationPreferences: {},
};

const carol = { id: "user-2", handle: "carol", name: "Carol Souza", avatarUrl: null, isBot: false };

function snapshot(overrides: Partial<GroupSnapshot> = {}): GroupSnapshot {
  const base: GroupSnapshot = {
    group: {
      id: "g1",
      kind: "group",
      name: "Viagem",
      creatorId: me.id,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00Z",
    },
    dmState: "normal",
    dmCounterparty: null,
    members: [
      { groupId: "g1", userId: me.id, status: "accepted", invitedBy: null, acceptedAt: null, user: me },
      { groupId: "g1", userId: carol.id, status: "accepted", invitedBy: null, acceptedAt: null, user: carol },
    ],
    balances: [],
    guests: [],
    settlements: [],
    payments: [],
    recentExpenses: [],
    expenseCount: 0,
    lastEventId: 0,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: "2026-01-02T00:00:00Z",
    pairwiseEdges: [],
    archivedAt: null,
    formerGuests: [],
    formerMembers: [],
    financialHistorySharedAt: null,
  };
  return { ...base, ...overrides, group: { ...base.group, ...overrides.group } };
}

function expense(overrides: Partial<ExpenseSummary> = {}): ExpenseSummary {
  return {
    id: "e1",
    groupId: "g1",
    creatorId: me.id,
    status: "active",
    occurredOn: "2026-08-20",
    createdAt: "2026-08-20T12:00:00Z",
    versionNo: 1,
    title: "Conta",
    merchantName: null,
    expenseType: "single_amount",
    totalCents: 9000,
    myShareCents: 4500,
    myPaidCents: 0,
    participantCount: 2,
    ...overrides,
  };
}

const groupSnapshot = snapshot();
const dmSnapshot = snapshot({
  group: {
    id: "dm1",
    kind: "dm",
    name: "",
    creatorId: me.id,
    dmUserA: me.id,
    dmUserB: carol.id,
    ledgerVersion: 1,
    createdAt: "2026-01-01T00:00:00Z",
  },
});

function seedStore(
  expenses: Record<string, ExpenseSummary>,
  options: { ids?: string[]; complete?: boolean; total?: number | null } = {},
) {
  // The server owns history order, so the list is seeded with its ids. The
  // default is newest created first.
  const ids =
    options.ids ??
    Object.values(expenses)
      .slice()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((e) => e.id);
  useAppStore.setState({
    hydrated: true,
    me,
    groups: { [groupSnapshot.group.id]: groupSnapshot, [dmSnapshot.group.id]: dmSnapshot },
    groupOrder: [groupSnapshot.group.id, dmSnapshot.group.id],
    ledgerRead: { g1: { kind: "ready", lastSeq: 1 }, dm1: { kind: "ready", lastSeq: 1 } },
    expenses,
    myExpenses: {
      ids,
      cursor: null,
      complete: options.complete ?? true,
      total: options.total === undefined ? ids.length : options.total,
    },
    reads: { myExpenses: { status: "ready" } },
  });
}

const tripExpenseOld = expense({
  id: "e-old",
  groupId: "g1",
  title: "Aluguel",
  occurredOn: "2026-08-20",
  createdAt: "2026-08-20T12:00:00Z",
});

const tripExpenseNewer = expense({
  id: "e-newer",
  groupId: "g1",
  title: "Mercado",
  merchantName: "Assaí",
  occurredOn: "2026-08-20",
  createdAt: "2026-08-21T12:00:00Z",
});

const dmExpense = expense({
  id: "e-dm",
  groupId: "dm1",
  title: "Cinema",
  occurredOn: "2026-09-01",
  createdAt: "2026-09-01T20:00:00Z",
});

const seededExpenses = {
  [tripExpenseOld.id]: tripExpenseOld,
  [tripExpenseNewer.id]: tripExpenseNewer,
  [dmExpense.id]: dmExpense,
};

function rowLinks(container: HTMLElement): Array<string | null> {
  return Array.from(container.querySelectorAll("a[href^='/app/bill/']")).map((a) =>
    a.getAttribute("href"),
  );
}

describe("HistoryContent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.getState().reset();
  });

  it("renders the skeleton before hydration", () => {
    useAppStore.setState({ hydrated: false, me: null });
    const { container } = render(<HistoryContent />);

    expect(screen.queryByText("Suas contas")).not.toBeInTheDocument();
    expect(screen.getAllByRole("status", { name: "Carregando" }).length).toBeGreaterThan(0);
    expect(container.querySelector("a")).toBeNull();
  });

  it("renders a cached empty history as the empty state while the read restarts", () => {
    seedStore({}, { ids: [], complete: true, total: 0 });
    useAppStore.setState({ reads: {} });
    const { container } = render(<HistoryContent />);

    expect(container.querySelectorAll(".animate-pulse")).toHaveLength(0);
    expect(screen.getByText("Nenhuma conta por aqui")).toBeInTheDocument();
  });

  it("keeps cached history on screen while the read is loading", () => {
    seedStore(seededExpenses);
    useAppStore.setState({ reads: { myExpenses: { status: "loading" } } });
    const { container } = render(<HistoryContent />);

    expect(container.querySelectorAll(".animate-pulse")).toHaveLength(0);
    expect(screen.getByText("Aluguel")).toBeInTheDocument();
  });

  it("renders history in the server's order rather than re-sorting it", () => {
    // Deliberately not the occurredOn order: the advertised total describes
    // this sequence, so the screen must not reorder it.
    seedStore(seededExpenses, { ids: ["e-old", "e-dm", "e-newer"] });
    const { container } = render(<HistoryContent />);

    expect(rowLinks(container)).toEqual([
      "/app/bill/e-old",
      "/app/bill/e-dm",
      "/app/bill/e-newer",
    ]);
  });

  it("reports the server total and offers more while history is incomplete", () => {
    seedStore(seededExpenses, { complete: false, total: 42 });
    useAppStore.setState({
      myExpenses: {
        ...useAppStore.getState().myExpenses,
        cursor: { createdAt: "2026-08-20T12:00:00Z", id: "e-old" },
      },
    });
    render(<HistoryContent />);

    expect(screen.getByRole("button", { name: "Carregar mais" })).toBeInTheDocument();
  });


  it("navigates to the new bill flow from the empty state", async () => {
    seedStore({});
    const user = userEvent.setup();
    render(<HistoryContent />);

    await user.click(screen.getByRole("button", { name: "Nova conta" }));

    expect(navigation.push).toHaveBeenCalledWith("/app/bill/new");
  });

  it("shows the counterparty name for DM rows and the group name for groups", () => {
    seedStore(seededExpenses);
    render(<HistoryContent />);

    const dmRow = screen.getByText("Cinema").closest("a");
    expect(dmRow).not.toBeNull();
    expect(dmRow).toHaveTextContent("Carol Souza");

    const groupRow = screen.getByText("Aluguel").closest("a");
    expect(groupRow).not.toBeNull();
    expect(groupRow).toHaveTextContent("Viagem");
  });

  it("filters by title and merchant name", () => {
    seedStore(seededExpenses);
    render(<HistoryContent />);
    const query = (val: string) =>
      fireEvent.change(screen.getByPlaceholderText(/buscar/i), { target: { value: val } });

    query("mercado");
    expect(screen.getByText("Mercado")).toBeInTheDocument();
    expect(screen.queryByText("Aluguel")).not.toBeInTheDocument();
    expect(screen.queryByText("Cinema")).not.toBeInTheDocument();

    query("assa");
    expect(screen.getByText("Mercado")).toBeInTheDocument();
    expect(screen.queryByText("Aluguel")).not.toBeInTheDocument();
    expect(screen.queryByText("Cinema")).not.toBeInTheDocument();

    query("nao_existe");
    // A search with no hits is not an empty history.
    expect(screen.getByText("Nenhum resultado")).toBeInTheDocument();
    expect(screen.getByText("Nada com “nao_existe”.")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Limpar busca"));
    expect(screen.getByText("Aluguel")).toBeInTheDocument();
  });

  it("finds a bill typed without the accents in its title or merchant", () => {
    seedStore({
      ...seededExpenses,
      "e-acai": expense({ id: "e-acai", title: "Açaí na praça" }),
    });
    const { container } = render(<HistoryContent />);
    const search = screen.getByPlaceholderText(/buscar/i);

    fireEvent.change(search, { target: { value: "acai" } });
    expect(rowLinks(container)).toEqual(["/app/bill/e-acai"]);

    fireEvent.change(search, { target: { value: "assai" } });
    expect(rowLinks(container)).toEqual(["/app/bill/e-newer"]);
  });

  it("leaves the search and the count out of an empty history", () => {
    seedStore({}, { ids: [], complete: true, total: 0 });
    render(<HistoryContent />);

    expect(screen.queryByPlaceholderText(/buscar/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/no total/)).not.toBeInTheDocument();
  });

  it("shows a deleted chip instead of swipe actions on deleted rows", () => {
    seedStore({
      ...seededExpenses,
      [dmExpense.id]: { ...dmExpense, status: "deleted" },
    });
    render(<HistoryContent />);

    expect(screen.getByText("Excluída")).toBeInTheDocument();
  });

  it("swipes to Cobranças, except from a row whose swipe opens its delete action", () => {
    seedStore(seededExpenses);
    const { container } = render(<HistoryContent />);
    const pan = panHandlersOf(container);

    act(() => {
      pan.start(container.querySelector("[data-swipe-row]") as Element);
      pan.end({ x: -80, y: 4 });
    });
    expect(screen.getByRole("radio", { name: "Contas" })).toBeChecked();

    act(() => {
      pan.start(pan.container);
      pan.end({ x: -80, y: 4 });
    });
    expect(screen.getByRole("radio", { name: "Cobranças" })).toBeChecked();
  });

  it("deletes the row expense after swipe delete and confirmation", async () => {
    mutations.deleteExpense.mockResolvedValueOnce({});
    seedStore(seededExpenses);
    const user = userEvent.setup();
    render(<HistoryContent />);

    await user.click(screen.getAllByRole("button", { name: "Mostrar ações da conta" })[0]);
    await user.click(screen.getAllByRole("button", { name: "Excluir conta" })[0]);
    const dialog = within(screen.getByRole("alertdialog", { name: "Excluir “Cinema”?" }));
    expect(mutations.deleteExpense).not.toHaveBeenCalled();

    await user.click(dialog.getByRole("button", { name: "Excluir conta" }));
    expect(mutations.deleteExpense).toHaveBeenCalledWith({
      kind: "delete_expense",
      groupId: "dm1",
      targetId: "e-dm",
    });

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
  });

  it("keeps the question open and reads out why the delete failed", async () => {
    mutations.deleteExpense.mockRejectedValueOnce(new RequestError("network"));
    seedStore(seededExpenses);
    const user = userEvent.setup();
    render(<HistoryContent />);

    await user.click(screen.getAllByRole("button", { name: "Mostrar ações da conta" })[0]);
    await user.click(screen.getAllByRole("button", { name: "Excluir conta" })[0]);
    const dialog = within(screen.getByRole("alertdialog"));
    await user.click(dialog.getByRole("button", { name: "Excluir conta" }));

    expect(await dialog.findByRole("alert")).toHaveTextContent("Não deu para falar com o servidor. Tente de novo.");
    expect(dialog.getByRole("button", { name: "Excluir conta" })).toBeEnabled();
  });
});
