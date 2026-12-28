import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExpenseDetail, Participant } from "@/ledger/domain/expense-record";
import type { RoomCompletionAction, RoomView } from "@/rooms/domain/room";
import { useAppStore } from "@/store/app-store";
import { balance, me, member, namedMember, readyReads, snapshot } from "@/test/store-fixtures";
import { RoomFinished } from "./room-finished";
import "./room-payment";

const mocks = vi.hoisted(() => ({ loadExpense: vi.fn(), loadGroup: vi.fn() }));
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
  },
  versions: [],
  participants: caioPaid,
  group: { id: "g1", name: "Viagem", kind: "group" },
};

function show(action: RoomCompletionAction, payerIndex = 1, otherIsGuest = false) {
  return render(
    <RoomFinished
      view={view}
      finished={{
        completion: {
          roomId: "room-1",
          selfParticipantIndex: 0,
          action,
          bill: {
            status: "active",
            versionNo: 1,
            title: "Bar da esquina",
            occurredOn: "2026-09-19",
            items: [],
            itemAssignments: null,
            participants: [
              { participantIndex: 0, displayName: "Alice", avatarUrl: null, isGuest: action.kind === "sign_in", erased: false },
              { participantIndex: 1, displayName: "Caio", avatarUrl: null, isGuest: otherIsGuest, erased: false },
            ],
            shares: [4200, 4200],
            payers: [{ participantIndex: payerIndex, amountCents: 8400 }],
            totalCents: 8400,
            serviceFeeBasisPoints: 0,
            fixedFeeCents: 0,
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
    />,
  );
}

const viewExpense: RoomCompletionAction = { kind: "view_expense", expenseId: "exp-1", groupId: "g1" };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadExpense.mockResolvedValue(undefined);
  mocks.loadGroup.mockResolvedValue(undefined);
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

  it("reads the group itself when nothing has read it yet", async () => {
    useAppStore.setState({ groups: {}, groupOrder: [], ledgerRead: {} });
    show(viewExpense);
    await waitFor(() => expect(mocks.loadGroup).toHaveBeenCalledWith("g1"));
  });
});
