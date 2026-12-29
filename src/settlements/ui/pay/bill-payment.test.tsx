import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GroupMember } from "@/groups/domain/group";
import type { BalanceRow } from "@/ledger/domain/balances";
import type { ExpenseDetail, ExpenseStatus, Participant } from "@/ledger/domain/expense-record";
import type { LedgerReadStatus } from "@/ledger/domain/read-status";
import type { Settlement } from "@/ledger/domain/settlement-record";
import { useAppStore } from "@/store/app-store";
import { balance, me, member, namedMember, READY, snapshot } from "@/test/store-fixtures";
import { BillPayment } from "./bill-payment";
import "./pix-qr-modal";

const mocks = vi.hoisted(() => ({
  recordSettlement: vi.fn(),
  openPixCode: vi.fn(),
  loadGroup: vi.fn(),
}));

vi.mock("@/settlements/application/save-payment", () => ({ recordSettlement: mocks.recordSettlement }));
vi.mock("@/settlements/application/pix-keys", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  openPixCode: mocks.openPixCode,
}));
vi.mock("@/groups/application/load-group", () => ({ loadGroup: mocks.loadGroup }));
vi.mock("@/shared/ui/qr-shape", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  qrShape: vi.fn(() => Promise.resolve({ size: 21, path: "M0 0h7v1H0z" })),
}));
vi.mock("@/shared/device/haptics", () => ({
  haptics: { tap: vi.fn(), impact: vi.fn(), success: vi.fn(), error: vi.fn(), selectionChanged: vi.fn() },
}));
vi.mock("@/shared/ui/animated-checkmark", () => ({ AnimatedCheckmark: () => null }));
vi.mock("@/shared/ui/celebration", () => ({ Celebration: () => null, preloadCelebration: () => undefined }));

function person(id: string, name: string, paidCents: number, shareCents: number): Participant {
  return {
    participantIndex: 0,
    kind: "user",
    paidCents,
    shareCents,
    user: { id, handle: `${id}-handle`, name, avatarUrl: null, isBot: false },
    guest: null,
  };
}

const guest: Participant = {
  participantIndex: 2,
  kind: "guest",
  paidCents: 0,
  shareCents: 7112,
  user: null,
  guest: { id: "guest-1", displayName: "Lucas", claimedBy: null, claimLinkGeneration: 1 },
};

const caioPaid = [person("caio", "Caio Lima", 8400, 4200), person(me.id, me.name, 0, 4200)];
const iPaid = [
  person(me.id, me.name, 17334, 5778),
  person("caio", "Caio Lima", 0, 4444),
  person("bia", "Bia Ramos", 0, 7112),
];

const members = [
  member(me.id, "accepted"),
  namedMember("caio", "accepted", "Caio Lima"),
  namedMember("bia", "accepted", "Bia Ramos"),
];

function detail(participants: Participant[], status: ExpenseStatus): ExpenseDetail {
  return {
    expense: {
      id: "exp-1",
      groupId: "g1",
      creatorId: me.id,
      status,
      currentVersionNo: 1,
      lastRecordedVersionNo: 1,
      occurredOn: "2026-09-01",
      createdAt: "2026-09-01T12:00:00Z",
      deletedAt: null,
      deletedBy: null,
    },
    current: {
      expenseId: "exp-1",
      versionNo: 1,
      authorId: me.id,
      createdAt: "2026-09-01T12:00:00Z",
      payload: { items: [], participants: [], shares: [], payers: [], itemAssignments: null },
      changeSummary: null,
      occurredOn: "2026-09-01",
      title: "Churrasco",
      merchantName: null,
      expenseType: "single_amount",
      totalCents: 8400,
      serviceFeeBasisPoints: 0,
      fixedFeeCents: 0,
    },
    versions: [],
    participants,
    group: { id: "g1", name: "Viagem", kind: "group" },
  };
}

interface Seed {
  participants?: Participant[];
  balances?: BalanceRow[];
  status?: ExpenseStatus;
  read?: LedgerReadStatus;
  groupMembers?: GroupMember[];
}

function show({ participants = caioPaid, balances = [], status = "active", read = READY, groupMembers = members }: Seed) {
  useAppStore.setState({
    me,
    expenseDetails: { "exp-1": detail(participants, status) },
    groups: { g1: snapshot("g1", { members: groupMembers, balances }) },
    groupOrder: ["g1"],
    ledgerRead: { g1: read },
  });
  return render(<BillPayment expenseId="exp-1" />);
}

const owesCaio = (cents: number) => [balance(me.id, -cents), balance("caio", cents)];
const owedByBoth = [balance(me.id, 15000), balance("caio", -5000), balance("bia", -10000)];

const myPayment: Settlement = {
  id: "s-1",
  operationId: "op-1",
  groupId: "g1",
  fromKind: "user",
  fromId: "user-1",
  toUserId: "caio",
  amountCents: 4200,
  status: "confirmed",
  createdBy: "caio",
  createdAt: "2026-09-02T10:00:00Z",
  confirmedAt: "2026-09-02T10:00:00Z",
  voidedAt: null,
  voidedBy: null,
};

function landMyPayment() {
  useAppStore.setState({
    groups: { g1: snapshot("g1", { members, balances: owesCaio(5800), settlements: [myPayment] }) },
    ledgerRead: { g1: { kind: "ready", lastSeq: 2 } },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  useAppStore.getState().reset();
  mocks.recordSettlement.mockResolvedValue({ eventId: 1 });
  mocks.openPixCode.mockResolvedValue((cents: number) => `br-code-${cents}`);
  mocks.loadGroup.mockResolvedValue(undefined);
});

describe("BillPayment", () => {
  it.each([
    ["the bill part", 4200],
    ["more than the bill part", 10000],
  ])("offers and records only the bill part when the group balance is %s", async (_why, cents) => {
    show({ balances: owesCaio(cents) });
    fireEvent.click(screen.getByRole("button", { name: /^Pagar R\$\s42,00 pra Caio$/ }));

    const dialog = await screen.findByRole("dialog", { name: "Pagar Caio Lima" });
    expect(within(dialog).getByRole("button", { name: /^Tudo R\$\s42,00$/ })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(within(dialog).getByRole("button", { name: /Já paguei de outro jeito/ }));

    await waitFor(() => expect(mocks.recordSettlement).toHaveBeenCalledExactlyOnceWith({
      groupId: "g1",
      operationId: expect.any(String),
      from: { kind: "user", id: "user-1" },
      toUserId: "caio",
      amountCents: 4200,
      billId: "exp-1",
    }));
  });

  it("stops the payment when the same one lands from the other side while it is open", async () => {
    show({ balances: owesCaio(10000) });
    fireEvent.click(screen.getByRole("button", { name: /^Pagar R\$\s42,00 pra Caio$/ }));
    const dialog = await screen.findByRole("dialog", { name: "Pagar Caio Lima" });
    expect(await within(dialog).findByRole("button", { name: /Copiar Pix de/ })).toBeInTheDocument();

    act(landMyPayment);

    const changed = await screen.findByRole("dialog", { name: "Esta conta mudou" });
    expect(within(changed).queryByRole("button", { name: /Copiar/ })).toBeNull();
    expect(within(changed).queryByRole("button", { name: /Já paguei/ })).toBeNull();
    expect(mocks.recordSettlement).not.toHaveBeenCalled();
  });

  it("confirms the payment this dialog registered although the bill is then paid", async () => {
    mocks.recordSettlement.mockImplementation(async () => {
      landMyPayment();
      return { eventId: 1 };
    });
    show({ balances: owesCaio(10000) });
    fireEvent.click(screen.getByRole("button", { name: /^Pagar R\$\s42,00 pra Caio$/ }));
    const dialog = await screen.findByRole("dialog", { name: "Pagar Caio Lima" });
    fireEvent.click(within(dialog).getByRole("button", { name: /Já paguei de outro jeito/ }));

    expect(await screen.findByRole("dialog", { name: "Pagamento registrado" })).toBeInTheDocument();
    expect(screen.queryByText("Esta conta mudou")).toBeNull();
  });

  it.each([
    ["less than the bill part is open", caioPaid, owesCaio(3000)],
    [
      "two people paid the bill",
      [person("caio", "Caio Lima", 5000, 3000), person("bia", "Bia Ramos", 4000, 3000), person(me.id, me.name, 0, 3000)],
      owesCaio(3000),
    ],
  ])("links to the group instead of charging when %s", (_why, participants, balances) => {
    show({ participants, balances });
    expect(screen.getByRole("link", { name: "Acertar no grupo" })).toHaveAttribute("href", "/app/groups/g1");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says we are even when nothing is open", () => {
    show({});
    expect(screen.getByText("Vocês estão quites")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("asks who to charge and limits the charge to that person's part", async () => {
    show({ participants: iPaid, balances: owedByBoth });
    fireEvent.click(screen.getByRole("button", { name: "Cobrar de 2 pessoas" }));
    const choice = screen.getByRole("dialog", { name: "Cobrar de quem?" });
    fireEvent.click(within(choice).getByRole("button", { name: /Caio Lima/ }));

    const dialog = await screen.findByRole("dialog", { name: "Cobrar Caio Lima" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Mudar valor" }));
    expect(within(dialog).getByRole("button", { name: /^Tudo R\$\s44,44$/ })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(within(dialog).getByRole("button", { name: "Já recebi" }));

    await waitFor(() => expect(mocks.recordSettlement).toHaveBeenCalledExactlyOnceWith({
      groupId: "g1",
      operationId: expect.any(String),
      from: { kind: "user", id: "caio" },
      toUserId: "user-1",
      amountCents: 4444,
      billId: "exp-1",
    }));
  });

  it.each([
    ["a guest without an account", [...iPaid.slice(0, 2), guest], members],
    ["someone who left the group", iPaid, members.slice(0, 2)],
  ])("offers only the other person when one of two debtors is %s", (_who, participants, groupMembers) => {
    show({ participants, groupMembers, balances: owedByBoth });
    expect(screen.getByRole("button", { name: /^Cobrar R\$\s44,44 de Caio$/ })).toBeInTheDocument();
  });

  it.each([
    ["nobody who owes me can be charged", { participants: iPaid, groupMembers: members.slice(0, 1) }],
    ["I paid exactly my part", { participants: [person(me.id, me.name, 4200, 4200), person("caio", "Caio Lima", 4200, 4200)] }],
    ["the bill was deleted", { status: "deleted" as const, balances: owesCaio(4200) }],
    ["I am not on the bill", { participants: [person("caio", "Caio Lima", 8400, 4200), person("bia", "Bia Ramos", 0, 4200)] }],
  ])("shows nothing when %s", (_why, seed) => {
    const { container } = show(seed);
    expect(container).toBeEmptyDOMElement();
  });

  it("waits for the balance before offering a payment", () => {
    show({ balances: owesCaio(4200), read: { kind: "loading" } });
    expect(screen.getByRole("status", { name: "Carregando saldos…" })).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("reads the balance again when asked after a failure", async () => {
    show({ balances: owesCaio(4200), read: { kind: "error", code: "network" } });
    expect(screen.queryByRole("button", { name: /^Pagar/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await waitFor(() => expect(mocks.loadGroup).toHaveBeenCalledExactlyOnceWith("g1"));
  });

  it("says access is pending on a locked group", () => {
    show({ balances: owesCaio(4200), read: { kind: "locked", blockedAtSeq: null } });
    expect(screen.getByText("Acesso pendente")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
