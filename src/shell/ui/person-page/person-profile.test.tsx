import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import toast from "react-hot-toast";
import { PersonProfile } from "./person-profile";
import { ChatBalanceStrip } from "@/conversations/ui/thread/chat-balance-strip";
import type { DebtRow } from "@/groups/domain/debts";
import { MONEY_READ_LABEL } from "@/groups/ui/money-read-state";
import { loadGroup } from "@/groups/application/load-group";
import { loadSharedSpending } from "@/groups/application/load-shared-spending";
import { inviteMember } from "@/groups/application/invite-member";
import { recordSettlement } from "@/settlements/application/save-payment";
import type { ExpenseSummary } from "@/ledger/domain/expense-record";
import type { MutationAck } from "@/ledger/domain/mutation-ack";
import type { SharedBillRef } from "@/ledger/domain/spending";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import type { GroupSnapshot, GroupMember } from "@/groups/domain/group";
import type { LedgerReadStatus } from "@/ledger/domain/read-status";
import type { BalanceRow } from "@/ledger/domain/balances";
import type { Me } from "@/people/domain/person";

vi.mock("@/groups/application/load-group", () => ({
  loadGroup: vi.fn(),
}));
vi.mock("@/groups/application/load-shared-spending", () => ({
  loadSharedSpending: vi.fn(),
}));

vi.mock("react-hot-toast", () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/shared/device/haptics", () => ({
  haptics: { tap: vi.fn(), impact: vi.fn(), success: vi.fn(), error: vi.fn(), selectionChanged: vi.fn() },
}));

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const startDirectMessage = vi.hoisted(() => vi.fn());
vi.mock("@/groups/application/start-direct-message", () => ({ startDirectMessage, dmErrorMessage: String }));
vi.mock("@/groups/application/invite-member", () => ({ inviteMember: vi.fn() }));
vi.mock("@/settlements/application/save-payment", () => ({ recordSettlement: vi.fn() }));
vi.mock("@/account/application/block-person", () => ({
  blockUser: vi.fn(),
  unblockUser: vi.fn(),
  loadUserBlocks: vi.fn(async () => []),
}));

interface PixProps {
  groupId: string;
  mode: "pay" | "collect";
  recipientUserId: string;
  onMarkPaid: (amountCents: number, operationId: string) => Promise<void>;
}
const pix = vi.hoisted((): { current: PixProps | null } => ({ current: null }));
vi.mock("@/settlements/ui/pay/pix-qr-modal", () => ({
  PixQrModal: (props: PixProps) => {
    pix.current = props;
    return <div data-testid="pix-modal" />;
  },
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

const CAROL = "user-2";
const READY: LedgerReadStatus = { kind: "ready", lastSeq: 1 };
const FAILED: LedgerReadStatus = { kind: "error", code: "network" };
const LOCKED: LedgerReadStatus = { kind: "locked", blockedAtSeq: 3 };

function member(groupId: string, userId: string, name: string): GroupMember {
  return {
    groupId,
    userId,
    status: "accepted",
    invitedBy: null,
    acceptedAt: "2026-01-02T00:00:00Z",
    user: { id: userId, handle: name.toLowerCase(), name, avatarUrl: null, isBot: false },
  };
}

function group(id: string, balances: BalanceRow[]): GroupSnapshot {
  return {
    group: {
      id,
      kind: "group",
      name: `Grupo ${id}`,
      creatorId: me.id,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00Z",
    },
    dmState: "normal",
    dmCounterparty: null,
    members: [member(id, me.id, "Alice"), member(id, CAROL, "Carol Souza")],
    balances,
    guests: [],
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
    formerGuests: [],
    formerMembers: [],
  };
}

/** g1 holds R$ 50,00 Carol owes; g2 is settled, so a partial read of g1 alone would show the full amount. */
function seed(ledgerRead: Record<string, LedgerReadStatus>) {
  useAppStore.setState({
    hydrated: true,
    me,
    groups: {
      g1: group("g1", [
        { kind: "user", participantId: me.id, netCents: 5000 },
        { kind: "user", participantId: CAROL, netCents: -5000 },
      ]),
      g2: group("g2", []),
    },
    groupOrder: ["g1", "g2"],
    ledgerRead,
  });
}

const CAROL_OWES: BalanceRow[] = [
  { kind: "user", participantId: me.id, netCents: 5000 },
  { kind: "user", participantId: CAROL, netCents: -5000 },
];
const I_OWE: BalanceRow[] = [
  { kind: "user", participantId: me.id, netCents: -7000 },
  { kind: "user", participantId: CAROL, netCents: 7000 },
];

function seedReady(snapshots: GroupSnapshot[]) {
  useAppStore.setState({
    hydrated: true,
    me,
    groups: Object.fromEntries(snapshots.map((snapshot) => [snapshot.group.id, snapshot])),
    groupOrder: snapshots.map((snapshot) => snapshot.group.id),
    ledgerRead: Object.fromEntries(snapshots.map((snapshot) => [snapshot.group.id, READY])),
  });
}

function conversation(balances: BalanceRow[] = [], expenseCount = 0): GroupSnapshot {
  const base = group("dm1", balances);
  return { ...base, expenseCount, group: { ...base.group, kind: "dm", name: "", dmUserA: me.id, dmUserB: CAROL } };
}

function withoutCarol(id: string): GroupSnapshot {
  const base = group(id, []);
  return { ...base, members: base.members.filter((member) => member.userId !== CAROL) };
}

function shareSpending(expenseCount: number, lastBills: SharedBillRef[] = []) {
  useAppStore.getState().applySharedSpending(
    CAROL,
    {
      expenseCount,
      totalCents: 12000,
      myShareCents: 4000,
      theirShareCents: 3000,
      lastBills,
    },
    [],
  );
}

function renderPage() {
  render(<PersonProfile userId={CAROL} onBack={vi.fn()} />);
  return userEvent.setup();
}

function renderProfile() {
  render(<PersonProfile userId={CAROL} onBack={vi.fn()} onMessage={vi.fn()} />);
  return within(screen.getByRole("region", { name: "Saldo" }));
}

beforeEach(() => {
  useAppStore.getState().reset();
  vi.clearAllMocks();
  pix.current = null;
  vi.mocked(recordSettlement).mockResolvedValue({ groupId: "g1", ledgerVersion: 2, eventId: 1, settlementId: "s1" });
  startDirectMessage.mockResolvedValue({ groupId: "dm1", created: false });
  vi.mocked(loadGroup).mockResolvedValue(undefined);
  vi.mocked(loadSharedSpending).mockResolvedValue(undefined);
});

describe("PersonProfile balance", () => {
  it("holds the balance while any shared group is loading, ahead of an error or a lock", () => {
    seed({ g1: READY });
    const balance = renderProfile();

    expect(balance.getByText(MONEY_READ_LABEL.loading)).toBeInTheDocument();
    expect(balance.queryByText("Vocês estão quites")).not.toBeInTheDocument();
    expect(balance.queryByText(/R\$/)).not.toBeInTheDocument();
    expect(balance.queryByText("Carol te deve")).not.toBeInTheDocument();

    act(() => {
      useAppStore.setState({ ledgerRead: { g1: FAILED } });
    });
    expect(balance.getByText(MONEY_READ_LABEL.loading)).toBeInTheDocument();

    act(() => {
      useAppStore.setState({ ledgerRead: { g1: LOCKED } });
    });
    expect(balance.getByText(MONEY_READ_LABEL.loading)).toBeInTheDocument();
    expect(balance.queryByText(/R\$/)).not.toBeInTheDocument();
  });

  it("never reads as settled before every shared group opens", () => {
    seed({});
    useAppStore.setState({ groups: { ...useAppStore.getState().groups, g1: group("g1", []) } });
    const balance = renderProfile();

    expect(balance.queryByText("Vocês estão quites")).not.toBeInTheDocument();

    act(() => {
      useAppStore.setState({ ledgerRead: { g1: READY, g2: READY } });
    });
    expect(balance.getByText("Vocês estão quites")).toBeInTheDocument();
  });

  it("offers a retry for the groups that failed, without an amount", async () => {
    seed({ g1: READY, g2: FAILED });
    const user = userEvent.setup();
    const balance = renderProfile();

    expect(balance.getByText(MONEY_READ_LABEL.error)).toBeInTheDocument();
    expect(balance.queryByText(/R\$/)).not.toBeInTheDocument();

    const answer = Promise.withResolvers<undefined>();
    vi.mocked(loadGroup).mockReturnValue(answer.promise);
    await user.click(balance.getByRole("button", { name: "Tentar de novo" }));
    expect(balance.getByRole("button", { name: "Tentando…" })).toBeDisabled();
    await act(async () => answer.resolve(undefined));
    expect(loadGroup).toHaveBeenCalledExactlyOnceWith("g2");
  });

  it("shows the net and each group's amount once every shared group is ready", () => {
    seed({ g1: READY, g2: LOCKED });
    const balance = renderProfile();

    expect(balance.getByText(MONEY_READ_LABEL.locked)).toBeInTheDocument();
    expect(balance.queryByText(/R\$/)).not.toBeInTheDocument();

    act(() => {
      useAppStore.setState({ ledgerRead: { g1: READY, g2: READY } });
    });
    expect(balance.getByText("Carol te deve")).toBeInTheDocument();
    expect(balance.getByText(/R\$\s50,00/)).toBeInTheDocument();
    const together = within(screen.getByRole("region", { name: "Juntos em" }));
    const [first, second] = together.getAllByRole("link");
    expect(first).toHaveTextContent(/Grupo g1.*R\$\s50,00.*te deve/);
    expect(first).toHaveAttribute("href", "/app/groups/g1");
    expect(second).toHaveTextContent(/Grupo g2.*quites/);
  });

  it("keeps a group that has not opened apart from the ones that did", () => {
    seed({ g1: READY, g2: LOCKED });
    renderProfile();
    const [first, second] = within(screen.getByRole("region", { name: "Juntos em" })).getAllByRole("link");

    expect(first).toHaveTextContent(/R\$\s50,00/);
    expect(second).toHaveTextContent("Grupo com Carol");
    expect(second).toHaveTextContent(MONEY_READ_LABEL.locked);
    expect(second).not.toHaveTextContent("quites");
  });

  it("reads a cached paint as loading, never as a net or a settled balance", () => {
    seed({ g1: { kind: "stale", lastSeq: 1 }, g2: READY });
    const balance = renderProfile();

    expect(balance.getByText(MONEY_READ_LABEL.loading)).toBeInTheDocument();
    expect(balance.queryByText("Carol te deve")).not.toBeInTheDocument();
    expect(balance.queryByText(/R\$/)).not.toBeInTheDocument();
  });
});

describe("PersonProfile payments", () => {
  it("charges the one group with money open and records who paid whom", async () => {
    seedReady([group("g1", CAROL_OWES), group("g2", [])]);
    const user = renderPage();

    await user.click(screen.getByRole("button", { name: /^Cobrar R\$\s50,00 de Carol Souza$/ }));
    await waitFor(() => expect(pix.current).toMatchObject({ groupId: "g1", mode: "collect", recipientUserId: me.id }));
    await pix.current?.onMarkPaid(3000, "operation-1");
    expect(recordSettlement).toHaveBeenCalledExactlyOnceWith({
      groupId: "g1",
      operationId: "operation-1",
      from: { kind: "user", id: CAROL },
      toUserId: me.id,
      amountCents: 3000,
    });
  });

  it("asks which group to settle when money is open in more than one", async () => {
    seedReady([conversation(CAROL_OWES), group("g1", I_OWE)]);
    const user = renderPage();

    await user.click(screen.getByRole("button", { name: /^Pagar R\$\s20,00 para Carol Souza$/ }));
    const choice = within(await screen.findByRole("dialog", { name: "Acertar com Carol" }));
    const [first, second] = choice.getAllByRole("button");
    expect(first).toHaveTextContent(/Grupo g1.*R\$\s70,00.*Pagar/);
    expect(second).toHaveTextContent(/Conversa.*R\$\s50,00.*Cobrar/);
    expect(pix.current).toBeNull();

    await user.click(first);
    await waitFor(() => expect(pix.current).toMatchObject({ groupId: "g1", mode: "pay", recipientUserId: CAROL }));
  });

  it("offers no payment for a debt in a group the person left", () => {
    const left = withoutCarol("g1");
    seedReady([{ ...left, balances: CAROL_OWES, formerMembers: [member("g1", CAROL, "Carol Souza").user] }]);
    renderPage();

    expect(screen.getByText("Carol Souza saiu do grupo")).toBeInTheDocument();
    expect(screen.queryByText("Vocês estão quites")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Cobrar/ })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Grupo g1.*Carol saiu do grupo/ })).toHaveAttribute(
      "href",
      "/app/groups/g1",
    );
  });

  it("names and pays only what can be paid, with the frozen balance on its own line", async () => {
    const left = withoutCarol("g1");
    seedReady([
      {
        ...left,
        balances: [
          { kind: "user", participantId: me.id, netCents: 8000 },
          { kind: "user", participantId: CAROL, netCents: -8000 },
        ],
        formerMembers: [member("g1", CAROL, "Carol Souza").user],
      },
      group("g2", [
        { kind: "user", participantId: me.id, netCents: -3000 },
        { kind: "user", participantId: CAROL, netCents: 3000 },
      ]),
    ]);
    const user = renderPage();
    const balance = within(screen.getByRole("region", { name: "Saldo" }));

    expect(balance.getByText("Você deve pra Carol")).toBeInTheDocument();
    expect(balance.getByText("Carol Souza saiu do grupo").closest("p")).toHaveTextContent(/te deve.*R\$\s80,00/);
    expect(balance.queryByRole("button", { name: /^Cobrar/ })).not.toBeInTheDocument();
    await user.click(balance.getByRole("button", { name: /^Pagar R\$\s30,00 para Carol Souza$/ }));
    await waitFor(() => expect(pix.current).toMatchObject({ groupId: "g2", mode: "pay", recipientUserId: CAROL }));
  });

  it("offers the chooser, not quites, when open debts cancel out", async () => {
    seedReady([
      group("g1", CAROL_OWES),
      group("g2", [
        { kind: "user", participantId: me.id, netCents: -5000 },
        { kind: "user", participantId: CAROL, netCents: 5000 },
      ]),
    ]);
    const user = renderPage();

    expect(screen.queryByText("Vocês estão quites")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Acertar com Carol Souza" }));
    const choice = within(await screen.findByRole("dialog", { name: "Acertar com Carol" }));
    expect(choice.getAllByRole("button")).toHaveLength(2);

    act(() => {
      useAppStore.setState({ ledgerRead: { g1: READY, g2: { kind: "error", code: "network" } } });
    });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Acertar com Carol" })).not.toBeInTheDocument());
  });
});

describe("chat balance strip", () => {
  const frozen: DebtRow = {
    groupId: "g1",
    groupName: "Viagem",
    isDm: false,
    counterpartyKind: "user",
    counterpartyId: CAROL,
    counterpartyName: "Carol Souza",
    counterpartyHandle: "carol",
    counterpartyAvatarUrl: null,
    counterpartyDeparted: true,
    amountCents: 8000,
    direction: "owes",
  };
  const open: DebtRow = {
    ...frozen,
    counterpartyId: "user-3",
    counterpartyName: "Dave",
    counterpartyDeparted: false,
    amountCents: 3000,
  };

  it("states what can be paid and puts the frozen balance on its own line", () => {
    render(<ChatBalanceStrip owedLabel="A receber" debts={[frozen, open]} unread={null} />);

    expect(screen.getByText("Você deve").parentElement).toHaveTextContent(/R\$\s30,00/);
    expect(screen.getByText("Carol Souza saiu do grupo").closest("p")).toHaveTextContent(/você deve.*R\$\s80,00/);
  });
});

describe("PersonProfile bills", () => {
  function bill(id: string, title: string): ExpenseSummary {
    return {
      id,
      groupId: "g1",
      creatorId: me.id,
      status: "active",
      occurredOn: "2026-12-19",
      createdAt: "2026-12-19T12:00:00Z",
      versionNo: 1,
      title,
      merchantName: null,
      expenseType: "single_amount",
      totalCents: 9000,
      myShareCents: 3000,
      myPaidCents: 9000,
      participantCount: 3,
    };
  }

  it("lists the last bills you are both in, and skips one this device has not read", () => {
    seedReady([group("g1", CAROL_OWES)]);
    useAppStore.setState({
      expenses: { e1: bill("e1", "Aluguel"), e2: bill("e2", "Mercado"), e3: bill("e3", "Só meu") },
    });
    shareSpending(9, [
      { id: "e2", createdAt: "2026-12-20T12:00:00Z" },
      { id: "missing", createdAt: "2026-12-19T13:00:00Z" },
      { id: "e1", createdAt: "2026-12-19T12:00:00Z" },
    ]);
    renderPage();

    const bills = within(screen.getByRole("region", { name: "Últimas contas juntos" })).getAllByRole("link");
    expect(bills.map((link) => link.getAttribute("href"))).toEqual(["/app/bill/e2", "/app/bill/e1"]);
    expect(bills[0]).toHaveTextContent(/Mercado.*R\$\s90,00.*Grupo g1.*você adiantou R\$\s60,00/);
    expect(screen.getByText("9 contas")).toBeInTheDocument();
  });

  it("holds the bills and the totals while they load, then offers a retry when they fail", async () => {
    seedReady([group("g1", CAROL_OWES)]);
    const user = renderPage();
    expect(screen.getByRole("status", { name: "Carregando contas" })).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Carregando gastos" })).toBeInTheDocument();

    act(() => {
      useAppStore.setState({ reads: { [`sharedSpending:${CAROL}`]: { status: "error", code: "network" } } });
    });
    expect(screen.queryByRole("region", { name: "Últimas contas juntos" })).not.toBeInTheDocument();
    vi.mocked(loadSharedSpending).mockClear();
    await user.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(loadSharedSpending).toHaveBeenCalledExactlyOnceWith(CAROL);
  });
});

describe("PersonProfile shared spending", () => {
  it("reads again when a shared group's ledger advances", () => {
    seedReady([group("g1", CAROL_OWES)]);
    renderPage();
    vi.mocked(loadSharedSpending).mockClear();

    act(() => {
      useAppStore.setState({ ledgerRead: { g1: { kind: "ready", lastSeq: 2 } } });
    });

    expect(loadSharedSpending).toHaveBeenCalledExactlyOnceWith(CAROL);
  });

  it("does not say nothing is shared with someone invited before the read finishes", () => {
    const billed = conversation([], 1);
    seedReady([
      { ...billed, members: billed.members.map((row) => (row.userId === CAROL ? { ...row, status: "invited" } : row)) },
    ]);
    renderPage();

    expect(screen.queryByText("Vocês ainda não dividiram nada.")).not.toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Carregando gastos" })).toBeInTheDocument();
  });
});

describe("PersonProfile with nothing shared yet", () => {
  it("offers a first bill and the groups to join when nothing is shared yet", async () => {
    seedReady([conversation(), withoutCarol("g3")]);
    shareSpending(0);
    const user = renderPage();

    expect(screen.getByText("Vocês ainda não dividiram nada.")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Saldo" })).not.toBeInTheDocument();
    expect(screen.queryByText("Gastos juntos")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Dividir uma conta" })).toBeEnabled();

    const answer = Promise.withResolvers<MutationAck>();
    vi.mocked(inviteMember).mockReturnValue(answer.promise);
    const groups = within(screen.getByRole("region", { name: "Chamar pra um grupo" }));
    await user.click(groups.getByRole("button", { name: "Convidar Carol Souza pra Grupo g3" }));
    expect(inviteMember).toHaveBeenCalledExactlyOnceWith("g3", CAROL);
    expect(groups.getByRole("button", { name: "Convidar Carol Souza pra Grupo g3" })).toHaveAttribute(
      "aria-busy",
      "true",
    );

    await act(async () => answer.resolve({ groupId: "g3", ledgerVersion: 2, eventId: 4 }));
    expect(groups.getByText("Convite enviado")).toBeInTheDocument();
    expect(groups.queryByRole("button")).not.toBeInTheDocument();
  });

  it("lets the person send a refused invite again", async () => {
    vi.mocked(inviteMember).mockRejectedValue(new RequestError("network"));
    seedReady([conversation(), withoutCarol("g3")]);
    shareSpending(0);
    const user = renderPage();

    await user.click(screen.getByRole("button", { name: "Convidar Carol Souza pra Grupo g3" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledOnce());
    expect(screen.getByRole("button", { name: "Convidar Carol Souza pra Grupo g3" })).toBeEnabled();
    expect(screen.queryByText("Convite enviado")).not.toBeInTheDocument();
  });

  it("waits for every group before saying that nothing is shared", () => {
    seedReady([conversation(), { ...group("g1", []), expenseCount: 0 }]);
    useAppStore.setState({ ledgerRead: { dm1: READY } });
    shareSpending(0);
    renderPage();

    expect(screen.queryByText("Vocês ainda não dividiram nada.")).not.toBeInTheDocument();
    act(() => {
      useAppStore.setState({ ledgerRead: { dm1: READY, g1: READY } });
    });
    expect(screen.getByText("Vocês ainda não dividiram nada.")).toBeInTheDocument();
  });

  it("waits for the spending read before saying so", () => {
    seedReady([group("g1", [])]);
    renderPage();
    expect(screen.getByText("Vocês estão quites")).toBeInTheDocument();

    act(() => shareSpending(0));
    expect(screen.getByText("Vocês ainda não dividiram nada.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Grupo g1.*quites/ })).toBeInTheDocument();
  });
});

describe("PersonProfile actions", () => {
  it("opens the conversation and says so until it is ready", async () => {
    const answer = Promise.withResolvers<{ groupId: string; created: boolean }>();
    startDirectMessage.mockReturnValue(answer.promise);
    seedReady([group("g1", CAROL_OWES)]);
    const user = renderPage();

    await user.click(screen.getByRole("button", { name: "Mensagem" }));
    expect(screen.getByRole("button", { name: "Abrindo…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Dividir" })).toBeDisabled();
    await act(async () => answer.resolve({ groupId: "dm1", created: false }));
    expect(push).toHaveBeenCalledWith(`/app/conversations/${CAROL}`);
  });

  it("keeps the money but offers only unblocking for someone you blocked", () => {
    seedReady([group("g1", CAROL_OWES)]);
    useAppStore.getState().applyUserBlocks([member("g1", CAROL, "Carol Souza").user]);
    renderPage();

    expect(screen.getByRole("button", { name: "Desbloquear pessoa" })).toBeEnabled();
    expect(screen.getByRole("button", { name: /^Cobrar/ })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Dividir" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mensagem" })).not.toBeInTheDocument();
  });

  it("keeps archiving behind the menu", async () => {
    seedReady([conversation(CAROL_OWES, 1)]);
    const user = renderPage();
    expect(screen.queryByRole("button", { name: "Arquivar conversa" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Mais opções" }));
    const menu = within(await screen.findByRole("dialog", { name: "Mais opções" }));
    expect(menu.getByRole("button", { name: "Arquivar conversa" })).toBeInTheDocument();
    expect(menu.getByRole("button", { name: "Denunciar pessoa" })).toBeInTheDocument();
    expect(menu.getByRole("button", { name: "Bloquear pessoa" })).toBeInTheDocument();
  });
});

describe("PersonProfile for a person the store does not know yet", () => {
  it("shows a loading skeleton, not the not-found message, while the bootstrap is loading", () => {
    useAppStore.setState({ me, bootstrapStatus: "loading" });
    render(<PersonProfile userId={CAROL} onBack={vi.fn()} onMessage={vi.fn()} />);

    expect(screen.getByRole("status", { name: "Carregando" })).toBeInTheDocument();
    expect(screen.queryByText("Não encontramos esse perfil")).not.toBeInTheDocument();
  });

  it("says the profile was not found once the bootstrap is ready", () => {
    useAppStore.setState({ me, bootstrapStatus: "ready" });
    render(<PersonProfile userId={CAROL} onBack={vi.fn()} onMessage={vi.fn()} />);

    expect(screen.getByText("Não encontramos esse perfil")).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Carregando" })).not.toBeInTheDocument();
  });

  it("says the profile was not found after a failed bootstrap instead of loading forever", () => {
    useAppStore.setState({ me, bootstrapStatus: "error" });
    render(<PersonProfile userId={CAROL} onBack={vi.fn()} onMessage={vi.fn()} />);

    expect(screen.getByText("Não encontramos esse perfil")).toBeInTheDocument();
  });
});
