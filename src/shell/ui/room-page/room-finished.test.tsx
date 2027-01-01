import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExpenseDetail, Participant } from "@/ledger/domain/expense-record";
import type { RoomCompletionAction, RoomView } from "@/rooms/domain/room";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { balance, me, member, namedMember, readyReads, snapshot } from "@/test/store-fixtures";
import { RoomFinished } from "./room-finished";
import "./room-payment";

const mocks = vi.hoisted(() => ({ loadExpense: vi.fn(), loadGroup: vi.fn(), loadMissingGroupKey: vi.fn() }));
vi.mock("@/keys/application/load-missing-group-key", () => ({ loadMissingGroupKey: mocks.loadMissingGroupKey }));
vi.mock("@/expenses/application/load-expenses", () => ({ loadExpense: mocks.loadExpense }));
vi.mock("@/groups/application/load-group", () => ({ loadGroup: mocks.loadGroup }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn() }) }));

const view: RoomView = {
  role: "participant",
  room: {
    id: "room-1",
    revision: 5,
    status: "finalized",
    title: "Bar da esquina",
    occurredOn: "2026-09-19",
    serviceFeeBasisPoints: 0,
    fixedFeeCents: 0,
    discountCents: 0,
    totalCents: 8400,
    selfParticipantId: "p-1",
    items: [],
    participants: [],
    claims: [],
    topic: null,
  },
};

function person(participantIndex: number, id: string, name: string, paidCents: number): Participant {
  return {
    participantIndex,
    kind: "user",
    paidCents,
    shareCents: 4200,
    user: { id, handle: `${id}-handle`, name, avatarUrl: null, isBot: false },
    guest: null,
  };
}

const caioPaid = [person(0, me.id, me.name, 0), person(1, "caio", "Caio Lima", 8400)];
const iPaid = [person(0, me.id, me.name, 8400), person(1, "caio", "Caio Lima", 0)];

const detail: ExpenseDetail = {
  expense: {
    id: "exp-1",
    groupId: "g1",
    creatorId: "caio",
    status: "active",
    currentVersionNo: 1,
    lastRecordedVersionNo: 1,
    occurredOn: "2026-09-19",
    createdAt: "2026-09-19T12:00:00Z",
    deletedAt: null,
    deletedBy: null,
  },
  current: {
    expenseId: "exp-1",
    versionNo: 1,
    authorId: "caio",
    createdAt: "2026-09-19T12:00:00Z",
    payload: { items: [], participants: [], shares: [], payers: [], itemAssignments: null },
    changeSummary: null,
    occurredOn: "2026-09-19",
    title: "Bar da esquina",
    merchantName: null,
    expenseType: "single_amount",
    totalCents: 8400,
    serviceFeeBasisPoints: 0,
    fixedFeeCents: 0,
    discountCents: 0,
  },
  versions: [],
  participants: caioPaid,
  group: { id: "g1", name: "Viagem", kind: "group" },
};

function show(action: RoomCompletionAction, payerIndex = 1, otherIsGuest = false) {
  return render(finishedRoom(action, payerIndex, otherIsGuest));
}

function finishedRoom(action: RoomCompletionAction, payerIndex: number, otherIsGuest: boolean, versionNo = 1) {
  return (
    <RoomFinished
      view={view}
      finished={{
        completion: {
          roomId: "room-1",
          seats: [],
          selfParticipantIndex: 0,
          action,
          bill: {
            status: "active",
            versionNo,
            title: "Bar da esquina",
            occurredOn: "2026-09-19",
            items: [],
            itemAssignments: null,
            participants: [
              {
                participantIndex: 0,
                displayName: "Alice",
                avatarUrl: null,
                isGuest: action.kind === "sign_in",
                erased: false,
              },
              { participantIndex: 1, displayName: "Caio", avatarUrl: null, isGuest: otherIsGuest, erased: false },
            ],
            shares: [4200, 4200],
            payers: [{ participantIndex: payerIndex, amountCents: 8400 }],
            totalCents: 8400,
            serviceFeeBasisPoints: 0,
            fixedFeeCents: 0,
            discountCents: 0,
          },
        },
        error: null,
        pending: false,
        actionPending: false,
        retry: () => undefined,
        runAction: () => Promise.resolve(),
      }}
      pageError={null}
      justRecorded={false}
      onBack={undefined}
    />
  );
}

const viewExpense: RoomCompletionAction = { kind: "view_expense", expenseId: "exp-1", groupId: "g1" };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadExpense.mockResolvedValue(undefined);
  mocks.loadGroup.mockResolvedValue(undefined);
  mocks.loadMissingGroupKey.mockResolvedValue(undefined);
  useAppStore.getState().reset();
  seed(caioPaid, -4200);
});

function seed(participants: Participant[], myNetCents: number) {
  useAppStore.setState({
    me,
    expenseDetails: { "exp-1": { ...detail, participants } },
    groups: {
      g1: snapshot("g1", {
        members: [member(me.id, "accepted"), namedMember("caio", "accepted", "Caio Lima")],
        balances: [balance(me.id, myNetCents), balance("caio", -myNetCents)],
      }),
    },
    groupOrder: ["g1"],
    ledgerRead: readyReads("g1"),
  });
}

describe("paying from a finished room", () => {
  it("offers somebody with an account who owes to pay their part", async () => {
    show(viewExpense);
    expect(await screen.findByRole("button", { name: /^Pagar R\$\s42,00 pra Caio$/ })).toBeInTheDocument();
  });

  it("offers nothing to a guest without an account", async () => {
    show({ kind: "sign_in" });
    await act(() => vi.dynamicImportSettled());
    expect(screen.getByRole("button", { name: "Entrar para vincular minha parte" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Pagar/ })).toBeNull();
    expect(mocks.loadExpense).not.toHaveBeenCalled();
  });

  it("has no button that can only fail for whoever was tied to a guest from before the room", async () => {
    show({ kind: "unavailable" });
    await act(() => vi.dynamicImportSettled());
    expect(screen.getByRole("region", { name: "Sua parte" })).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("offers whoever paid the bill to charge the other person", async () => {
    seed(iPaid, 4200);
    show(viewExpense, 0);
    expect(await screen.findByRole("button", { name: /^Cobrar R\$\s42,00 de Caio$/ })).toBeInTheDocument();
  });

  it("offers nothing to whoever paid when the only other person is a guest", async () => {
    seed(iPaid, 4200);
    show(viewExpense, 0, true);
    await act(() => vi.dynamicImportSettled());
    expect(screen.getByRole("button", { name: "Ver conta" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Cobrar/ })).toBeNull();
    expect(mocks.loadGroup).not.toHaveBeenCalled();
  });

  it("offers no payment while the ledger holds a newer version of the bill than the one read", async () => {
    const shown = useAppStore.getState().groups.g1;
    useAppStore.setState({ groups: { g1: { ...shown, expenseVersions: { "exp-1": 2 } } } });
    show(viewExpense);
    await act(() => vi.dynamicImportSettled());

    expect(screen.getByRole("status", { name: "Carregando saldos…" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Pagar/ })).toBeNull();
  });

  it("reads the group and bill again when the room shows a newer version, and waits for both", async () => {
    const shown = useAppStore.getState().groups.g1;
    const paid = {
      id: "p1",
      expenseId: "exp-1",
      fromId: me.id,
      toUserId: "caio",
      amountCents: 4200,
      createdAt: "2026-09-19T13:00:00Z",
    };
    useAppStore.setState({ groups: { g1: { ...shown, payments: [paid], expenseVersions: { "exp-1": 1 } } } });
    const { rerender } = show(viewExpense);
    expect(await screen.findByText("Você já pagou sua parte")).toBeInTheDocument();
    await waitFor(() => {
      expect(mocks.loadExpense).toHaveBeenCalledOnce();
      expect(mocks.loadGroup).toHaveBeenCalledOnce();
    });
    mocks.loadExpense.mockClear();
    mocks.loadGroup.mockClear();

    rerender(finishedRoom(viewExpense, 1, false, 2));

    expect(mocks.loadExpense).toHaveBeenCalledExactlyOnceWith("exp-1");
    expect(mocks.loadGroup).toHaveBeenCalledExactlyOnceWith("g1");
    expect(screen.queryByText("Você já pagou sua parte")).toBeNull();
    expect(screen.getByRole("status", { name: "Carregando saldos…" })).toBeInTheDocument();

    const biaPaid = [person(0, me.id, me.name, 0), person(1, "bia", "Bia Ramos", 8400)];
    act(() => {
      useAppStore.setState({
        expenseDetails: {
          "exp-1": { ...detail, expense: { ...detail.expense, currentVersionNo: 2 }, participants: biaPaid },
        },
      });
    });
    expect(screen.getByRole("status", { name: "Carregando saldos…" })).toBeInTheDocument();

    act(() => {
      useAppStore.setState({
        groups: {
          g1: snapshot("g1", {
            members: [member(me.id, "accepted"), namedMember("bia", "accepted", "Bia Ramos")],
            balances: [balance(me.id, -4200), balance("bia", 4200)],
            expenseVersions: { "exp-1": 2 },
          }),
        },
      });
    });
    expect(screen.getByRole("button", { name: /^Pagar R\$\s42,00 pra Bia$/ })).toBeInTheDocument();
    expect(mocks.loadGroup).toHaveBeenCalledTimes(1);
  });

  it("waits for the group key before it reads the bill, and shows the wait", async () => {
    const key = Promise.withResolvers<void>();
    mocks.loadMissingGroupKey.mockReturnValue(key.promise);
    show(viewExpense);

    await waitFor(() => expect(mocks.loadMissingGroupKey).toHaveBeenCalledExactlyOnceWith("g1"));
    expect(screen.getByRole("status", { name: "Carregando saldos…" })).toBeInTheDocument();
    expect(mocks.loadExpense).not.toHaveBeenCalled();
    expect(mocks.loadGroup).not.toHaveBeenCalled();

    key.resolve();
    expect(await screen.findByRole("button", { name: /^Pagar R\$\s42,00 pra Caio$/ })).toBeInTheDocument();
    expect(mocks.loadExpense).toHaveBeenCalledExactlyOnceWith("exp-1");
    expect(mocks.loadGroup).toHaveBeenCalledExactlyOnceWith("g1");
  });

  it("offers another try when the group key could not be read", async () => {
    mocks.loadMissingGroupKey.mockRejectedValueOnce(new RequestError("group_locked"));
    show(viewExpense);
    expect(await screen.findByRole("alert")).toHaveTextContent("As chaves deste grupo ainda não chegaram.");
    const again = Promise.withResolvers<void>();
    mocks.loadMissingGroupKey.mockReturnValue(again.promise);

    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(screen.getByRole("button", { name: "Tentando…" })).toBeInTheDocument();

    again.resolve();
    expect(await screen.findByRole("button", { name: /^Pagar R\$\s42,00 pra Caio$/ })).toBeInTheDocument();
  });

  it("reads the group itself when nothing has read it yet", async () => {
    useAppStore.setState({ groups: {}, groupOrder: [], ledgerRead: {} });
    show(viewExpense);
    await waitFor(() => expect(mocks.loadGroup).toHaveBeenCalledWith("g1"));
  });
});
