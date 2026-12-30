import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import toast from "react-hot-toast";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GroupMember } from "@/groups/domain/group";
import type { BalanceRow } from "@/ledger/domain/balances";
import type { ExpenseDetail, ExpenseStatus, Participant } from "@/ledger/domain/expense-record";
import type { LedgerReadStatus } from "@/ledger/domain/read-status";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { expenseReadKey } from "@/store/read-keys";
import { balance, me, member, namedMember, READY, snapshot } from "@/test/store-fixtures";
import { BillPayment } from "./bill-payment";
import "./pix-qr-modal";

const mocks = vi.hoisted(() => ({
  recordSettlement: vi.fn(),
  openPixCode: vi.fn(),
  loadGroup: vi.fn(),
  loadExpense: vi.fn(),
}));

vi.mock("react-hot-toast", () => ({ default: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));
vi.mock("@/settlements/application/save-payment", () => ({ recordSettlement: mocks.recordSettlement }));
vi.mock("@/settlements/application/pix-keys", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  openPixCode: mocks.openPixCode,
}));
vi.mock("@/groups/application/load-group", () => ({ loadGroup: mocks.loadGroup }));
vi.mock("@/expenses/application/load-expenses", () => ({ loadExpense: mocks.loadExpense }));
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
      discountCents: 0,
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

function show({
  participants = caioPaid,
  balances = [],
  status = "active",
  read = READY,
  groupMembers = members,
}: Seed) {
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

/** What the store shows once these payments of the bill count against what was open before them. */
function countBillPayments(counted: [id: string, cents: number][], openBefore = 10000) {
  const payments = counted.map(([id, amountCents]) => ({
    id,
    expenseId: "exp-1",
    fromId: me.id,
    toUserId: "caio",
    amountCents,
    createdAt: "2026-09-02T10:00:00Z",
  }));
  const open = openBefore - counted.reduce((sum, [, amountCents]) => sum + amountCents, 0);
  useAppStore.setState({
    groups: { g1: snapshot("g1", { members, balances: open === 0 ? [] : owesCaio(open), payments }) },
    ledgerRead: { g1: { kind: "ready", lastSeq: 1 + counted.length } },
  });
}

/** The send that shows its own payment on screen and then loses the answer. */
function loseAnswerOf(cents: number) {
  mocks.recordSettlement.mockImplementationOnce(async ({ operationId }: { operationId: string }) => {
    countBillPayments([[operationId, cents]]);
    throw new RequestError("network");
  });
}

async function typeAmount(dialog: HTMLElement, typed: string) {
  const user = userEvent.setup();
  await user.click(within(dialog).getByRole("button", { name: "Outro valor" }));
  await user.click(within(dialog).getByRole("button", { name: /^Digitar outro valor/ }));
  await user.keyboard(`${typed}{Enter}`);
}

async function openPayment(openCents = 10000) {
  show({ balances: owesCaio(openCents) });
  fireEvent.click(screen.getByRole("button", { name: /^Pagar R\$\s42,00 pra Caio$/ }));
  const dialog = await screen.findByRole("dialog", { name: "Pagar Caio Lima" });
  expect(await within(dialog).findByRole("button", { name: /Copiar Pix de/ })).toBeInTheDocument();
  return dialog;
}

beforeEach(() => {
  vi.clearAllMocks();
  useAppStore.getState().reset();
  mocks.recordSettlement.mockResolvedValue({ eventId: 1 });
  mocks.openPixCode.mockResolvedValue((cents: number) => `br-code-${cents}`);
  mocks.loadGroup.mockResolvedValue(undefined);
  mocks.loadExpense.mockResolvedValue(undefined);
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

    await waitFor(() =>
      expect(mocks.recordSettlement).toHaveBeenCalledExactlyOnceWith({
        groupId: "g1",
        operationId: expect.any(String),
        from: { kind: "user", id: "user-1" },
        toUserId: "caio",
        amountCents: 4200,
        billId: "exp-1",
      }),
    );
  });

  it.each([
    ["the whole part", 4200],
    ["some of the part", 3000],
  ])("stops the payment when another device pays %s while it is open", async (_what, cents) => {
    await openPayment();

    act(() => countBillPayments([["other-device", cents]]));

    const changed = await screen.findByRole("dialog", { name: "Esta conta mudou" });
    expect(within(changed).queryByRole("button", { name: /Copiar/ })).toBeNull();
    expect(within(changed).queryByRole("button", { name: /Já paguei/ })).toBeNull();
    expect(mocks.recordSettlement).not.toHaveBeenCalled();
  });

  it("confirms the payment this dialog registered although the bill is then paid", async () => {
    mocks.recordSettlement.mockImplementation(async ({ operationId }: { operationId: string }) => {
      countBillPayments([[operationId, 4200]]);
      return { eventId: 1 };
    });
    const dialog = await openPayment();
    fireEvent.click(within(dialog).getByRole("button", { name: /Já paguei de outro jeito/ }));

    expect(await screen.findByRole("dialog", { name: "Pagamento registrado" })).toBeInTheDocument();
    expect(screen.queryByText("Esta conta mudou")).toBeNull();
  });

  it.each([
    ["all of it", /Tudo/, 4200],
    ["half of it", /^Metade/, 2100],
  ])(
    "does not call its own payment of %s a change when the answer is lost, and retries it for the same bill",
    async (_what, choice, cents) => {
      loseAnswerOf(cents);
      const dialog = await openPayment();
      fireEvent.click(within(dialog).getByRole("button", { name: choice }));
      fireEvent.click(within(dialog).getByRole("button", { name: /Já paguei de outro jeito/ }));

      await waitFor(() => expect(toast.error).toHaveBeenCalled());
      expect(screen.queryByText("Esta conta mudou")).toBeNull();

      act(() => countBillPayments([]));
      fireEvent.click(within(dialog).getByRole("button", { name: /Já paguei de outro jeito/ }));

      await waitFor(() => expect(mocks.recordSettlement).toHaveBeenCalledTimes(2));
      const [[first], [second]] = mocks.recordSettlement.mock.calls;
      expect(first).toMatchObject({ billId: "exp-1", amountCents: cents });
      expect(second).toEqual(first);
    },
  );

  it("notices a payment from another device after its own send was rolled back", async () => {
    mocks.recordSettlement.mockRejectedValue(new RequestError("network"));
    const dialog = await openPayment();
    fireEvent.click(within(dialog).getByRole("button", { name: /Já paguei de outro jeito/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());

    act(() => countBillPayments([["other-device", 4200]]));

    expect(await screen.findByRole("dialog", { name: "Esta conta mudou" })).toBeInTheDocument();
  });

  it("retries a failed R$ 30,00 as R$ 30,00 with the same id while its rollback is still on screen", async () => {
    loseAnswerOf(3000);
    const dialog = await openPayment();
    await typeAmount(dialog, "30,00");
    fireEvent.click(within(dialog).getByRole("button", { name: /Já paguei de outro jeito/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());

    expect(within(dialog).getByRole("button", { name: /^Tudo R\$\s42,00$/ })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: /Já paguei de outro jeito/ }));

    await waitFor(() => expect(mocks.recordSettlement).toHaveBeenCalledTimes(2));
    const [[first], [second]] = mocks.recordSettlement.mock.calls;
    expect(first).toMatchObject({ amountCents: 3000 });
    expect(second).toEqual(first);
  });

  it("notices another device's equal payment in the place of the one it tried to send", async () => {
    loseAnswerOf(3000);
    const dialog = await openPayment();
    await typeAmount(dialog, "30,00");
    fireEvent.click(within(dialog).getByRole("button", { name: /Já paguei de outro jeito/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());

    act(() => countBillPayments([["other-device", 3000]]));

    expect(await screen.findByRole("dialog", { name: "Esta conta mudou" })).toBeInTheDocument();
    expect(mocks.recordSettlement).toHaveBeenCalledTimes(1);
  });

  it("says the bill changed, not that all is well, when the only debt is paid on another device", async () => {
    await openPayment(4200);

    act(() => countBillPayments([["other-device", 4200]], 4200));

    expect(await screen.findByRole("dialog", { name: "Esta conta mudou" })).toBeInTheDocument();
    expect(screen.queryByText("Tudo certo!")).toBeNull();
  });

  it("remembers with a copied code which payments already counted for the bill", async () => {
    vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    show({ balances: owesCaio(10000) });
    act(() => countBillPayments([["first-half", 2100]]));
    fireEvent.click(screen.getByRole("button", { name: /^Pagar R\$\s21,00 pra Caio$/ }));
    const dialog = await screen.findByRole("dialog", { name: "Pagar Caio Lima" });

    fireEvent.click(await within(dialog).findByRole("button", { name: /^Copiar Pix de/ }));

    await waitFor(() =>
      expect(useAppStore.getState().copiedPix).toMatchObject([{ billExpenseId: "exp-1", countedIds: ["first-half"] }]),
    );
  });

  it("keeps an open dialog from sending while the balance cannot be read, then lets it", async () => {
    const dialog = await openPayment();
    act(() => publishVersion(2));
    act(() => {
      useAppStore.setState({ ledgerRead: { g1: { kind: "error", code: "network" } } });
    });

    expect(within(dialog).getByRole("button", { name: /Já paguei de outro jeito/ })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: /^Copiar Pix/ })).toBeDisabled();

    act(() => {
      publishVersion(1);
      useAppStore.setState({ ledgerRead: { g1: READY } });
    });
    expect(within(dialog).getByRole("button", { name: /Já paguei de outro jeito/ })).toBeEnabled();
  });

  it("holds the amount of an unanswered half, offering no other", async () => {
    loseAnswerOf(2100);
    const dialog = await openPayment();
    fireEvent.click(within(dialog).getByRole("button", { name: /^Metade/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: /Já paguei de outro jeito/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());

    const all = within(dialog).getByRole("button", { name: /^Tudo R\$\s42,00$/ });
    expect(all).toBeDisabled();
    fireEvent.click(all);
    expect(within(dialog).getByRole("button", { name: /^Copiar Pix de R\$\s21,00$/ })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: /Já paguei de outro jeito/ }));

    await waitFor(() => expect(mocks.recordSettlement).toHaveBeenCalledTimes(2));
    const [[first], [second]] = mocks.recordSettlement.mock.calls;
    expect(second).toEqual(first);
    expect(second).toMatchObject({ amountCents: 2100 });
  });

  it("still registers half of this bill after a payment for another bill lowers the group balance", async () => {
    const dialog = await openPayment(6000);
    fireEvent.click(within(dialog).getByRole("button", { name: /^Metade/ }));

    act(() => {
      useAppStore.setState({
        groups: {
          g1: snapshot("g1", {
            members,
            balances: owesCaio(4000),
            payments: [
              {
                id: "for-bill-b",
                expenseId: "bill-b",
                fromId: me.id,
                toUserId: "caio",
                amountCents: 2000,
                createdAt: "2026-09-02T10:00:00Z",
              },
            ],
          }),
        },
      });
    });
    fireEvent.click(within(dialog).getByRole("button", { name: /Já paguei de outro jeito/ }));

    await waitFor(() =>
      expect(mocks.recordSettlement).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ billId: "exp-1", amountCents: 2100 }),
      ),
    );
  });

  it("asks for the other half after the first and reads paid after the second", () => {
    show({ balances: owesCaio(10000) });

    act(() => countBillPayments([["first-half", 2100]]));
    expect(screen.getByRole("button", { name: /^Pagar R\$\s21,00 pra Caio$/ })).toBeInTheDocument();
    expect(screen.getByText(/^Você já pagou R\$\s21,00 de R\$\s42,00$/)).toBeInTheDocument();

    act(() =>
      countBillPayments([
        ["first-half", 2100],
        ["second-half", 2100],
      ]),
    );
    expect(screen.getByText("Você já pagou sua parte")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it.each([
    {
      who: "the only debtor",
      participants: [person(me.id, me.name, 8400, 4200), person("caio", "Caio Lima", 0, 4200)],
      paid: [["caio", 4200]] as const,
      line: "Caio já pagou",
    },
    {
      who: "several debtors",
      participants: iPaid,
      paid: [
        ["caio", 4444],
        ["bia", 7112],
      ] as const,
      line: "Todo mundo já pagou",
    },
  ])("tells the creditor that $who paid", ({ participants, paid, line }) => {
    show({ participants });
    const payments = paid.map(([fromId, amountCents]) => ({
      id: fromId,
      expenseId: "exp-1",
      fromId,
      toUserId: me.id,
      amountCents,
      createdAt: "2026-09-02T10:00:00Z",
    }));
    act(() => {
      useAppStore.setState({ groups: { g1: snapshot("g1", { members, payments }) } });
    });
    expect(screen.getByText(line)).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it.each([
    ["less than the bill part is open", caioPaid, owesCaio(3000)],
    [
      "two people paid the bill",
      [
        person("caio", "Caio Lima", 5000, 3000),
        person("bia", "Bia Ramos", 4000, 3000),
        person(me.id, me.name, 0, 3000),
      ],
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

    await waitFor(() =>
      expect(mocks.recordSettlement).toHaveBeenCalledExactlyOnceWith({
        groupId: "g1",
        operationId: expect.any(String),
        from: { kind: "user", id: "caio" },
        toUserId: "user-1",
        amountCents: 4444,
        billId: "exp-1",
      }),
    );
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
    [
      "I paid exactly my part",
      { participants: [person(me.id, me.name, 4200, 4200), person("caio", "Caio Lima", 4200, 4200)] },
    ],
    ["the bill was deleted", { status: "deleted" as const, balances: owesCaio(4200) }],
    [
      "I am not on the bill",
      { participants: [person("caio", "Caio Lima", 8400, 4200), person("bia", "Bia Ramos", 0, 4200)] },
    ],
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

  /** The ledger published this version of the bill while the store still holds the detail of version 1. */
  function publishVersion(versionNo: number, payments: [id: string, cents: number][] = []) {
    useAppStore.setState({
      groups: {
        g1: snapshot("g1", {
          members,
          balances: owesCaio(10000),
          payments: payments.map(([id, amountCents]) => ({
            id,
            expenseId: "exp-1",
            fromId: me.id,
            toUserId: "caio",
            amountCents,
            createdAt: "2026-09-02T10:00:00Z",
          })),
          expenseVersions: { "exp-1": versionNo },
        }),
      },
    });
  }

  it.each([
    ["the paid line, while the bill is being read again", [["p1", 4200]] as [string, number][], "loading" as const],
    ["the paid line, after that read failed", [["p1", 4200]] as [string, number][], "error" as const],
    ["the old button, while the bill is being read again", [], "loading" as const],
    ["the old button, after that read failed", [], "error" as const],
  ])("drops %s once the ledger holds a newer version of the bill", (_what, payments, status) => {
    show({ balances: owesCaio(10000) });
    act(() => publishVersion(1, payments));
    act(() => {
      publishVersion(2, payments);
      useAppStore.setState({
        reads: { [expenseReadKey("exp-1")]: status === "error" ? { status, code: "network" } : { status } },
      });
    });

    expect(screen.queryByText("Você já pagou sua parte")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Pagar/ })).toBeNull();
    if (status === "loading") {
      expect(screen.getByRole("status", { name: "Carregando saldos…" })).toBeInTheDocument();
    } else {
      expect(screen.getByRole("button", { name: "Tentar de novo" })).toBeInTheDocument();
    }
  });

  it("reads the outdated bill again when asked after that read failed", () => {
    show({ balances: owesCaio(10000) });
    act(() => {
      publishVersion(2);
      useAppStore.setState({ reads: { [expenseReadKey("exp-1")]: { status: "error", code: "network" } } });
    });

    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));

    expect(mocks.loadExpense).toHaveBeenCalledExactlyOnceWith("exp-1");
    expect(mocks.loadGroup).not.toHaveBeenCalled();
  });

  it("lets an open dialog send nothing while the bill it was opened on is outdated", async () => {
    const dialog = await openPayment();

    act(() => publishVersion(2));

    expect(within(dialog).getByRole("button", { name: /Já paguei de outro jeito/ })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: /^Copiar Pix/ })).toBeDisabled();
  });

  it("waits for a bill the ledger does not hold as active, until its detail says why", () => {
    const { container } = show({ balances: owesCaio(4200) });

    act(() => {
      useAppStore.setState({
        groups: { g1: snapshot("g1", { members, balances: owesCaio(4200), expenseVersions: {} }) },
      });
    });
    expect(screen.getByRole("status", { name: "Carregando saldos…" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Pagar/ })).toBeNull();

    act(() => {
      const { expenseDetails } = useAppStore.getState();
      const { expense, ...rest } = expenseDetails["exp-1"];
      useAppStore.setState({ expenseDetails: { "exp-1": { ...rest, expense: { ...expense, status: "deleted" } } } });
    });
    expect(container).toBeEmptyDOMElement();
  });

  it("says access is pending on a locked group", () => {
    show({ balances: owesCaio(4200), read: { kind: "locked", blockedAtSeq: null } });
    expect(screen.getByText("Acesso pendente")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
