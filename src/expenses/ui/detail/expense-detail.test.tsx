import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import toast from "react-hot-toast";
import { ExpenseDetail } from "./expense-detail";
import { RequestError } from "@/shared/kernel/request-error";
import { createGuestClaimToken } from "@/groups/application/claim-guest";
import { loadExpense } from "@/expenses/application/load-expenses";
import { useAppStore } from "@/store/app-store";
import { expenseReadKey } from "@/store/read-keys";
import { useKeyStore } from "@/keys/application/keys-store";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { ExpenseDetail as ExpenseDetailType, ExpenseVersion } from "@/ledger/domain/expense-record";
import type { Me } from "@/people/domain/person";
import { restoreExpense } from "@/expenses/application/save-expense";
import { router } from "@/test/next-navigation";
import { makeUnlockedAccount } from "@/test/unlocked-account";
import { signedInUser, person, acceptedMembers, snapshot as sharedSnapshot } from "@/test/store-fixtures";
import {
  expensePayload,
  changeSummary,
  makeExpenseVersion,
  makeUserParticipant,
  makeGuestParticipant,
  makeExpenseDetail,
} from "@/test/fixtures";

vi.mock("react-hot-toast");

vi.mock("@/expenses/application/load-expenses", () => ({
  loadExpense: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/expenses/application/save-expense", () => ({
  restoreExpense: vi.fn().mockResolvedValue({
    groupId: "g1",
    ledgerVersion: 2,
    eventId: 1,
  }),
  expenseGroupId: vi.fn(async () => "g1"),
}));

vi.mock("@/groups/application/claim-guest", () => ({ createGuestClaimToken: vi.fn() }));

const me: Me = signedInUser({ id: "user-1", handle: "alice", name: "Alice" });

function snapshot(): GroupSnapshot {
  return sharedSnapshot("g1", {
    group: { name: "Viagem", creatorId: "user-1" },
    members: acceptedMembers(
      "g1",
      person({ id: "user-1", handle: "alice", name: "Alice" }),
      person({ id: "user-2", handle: "carol", name: "Carol Souza" }),
    ),
    lastEventId: 1,
  });
}

function billVersion(fields: Pick<ExpenseVersion, "totalCents"> & Partial<ExpenseVersion>): ExpenseVersion {
  return makeExpenseVersion({
    expenseId: "e1",
    occurredOn: "2026-09-01",
    merchantName: "Restaurante Mar",
    expenseType: "single_amount",
    serviceFeeBasisPoints: 0,
    payload: expensePayload({
      participants: [
        { kind: "user", userId: "user-1" },
        { kind: "guest", guestId: "guest-1", displayName: "Bruno" },
      ],
      shares: [7000, 5000],
      payers: [{ participantIndex: 0, amountCents: 12000 }],
    }),
    ...fields,
  });
}

function makeDetail(status: "active" | "deleted" = "active"): ExpenseDetailType {
  const carolsRename = billVersion({
    versionNo: 2,
    authorId: "user-2",
    createdAt: "2026-09-02T12:00:00Z",
    title: "Jantar",
    totalCents: 12000,
    changeSummary: changeSummary({ title: ["Almoço", "Jantar"], totalCents: null }),
  });
  return makeExpenseDetail({
    expense: {
      id: "e1",
      groupId: "g1",
      creatorId: "user-1",
      status,
      createdAt: "2026-09-01T12:00:00Z",
      deletedAt: status === "deleted" ? "2026-09-02T12:00:00Z" : null,
      deletedBy: status === "deleted" ? "user-1" : null,
    },
    current: carolsRename,
    versions: [billVersion({ versionNo: 1, authorId: "user-1", title: "Almoço", totalCents: 12000 }), carolsRename],
    participants: [
      makeUserParticipant(0, 7000, 12000, person({ id: "user-1", handle: "alice", name: "Alice" })),
      makeGuestParticipant(1, 5000, {
        id: "guest-1",
        displayName: "Bruno",
        claimLinkGeneration: 0,
      }),
    ],
    group: { name: "Viagem" },
  });
}

function signedInToGroup() {
  return { hydrated: true, me, groups: { g1: snapshot() }, groupOrder: ["g1"] };
}

function seedStore(status: "active" | "deleted" = "active", assignmentRoom?: { id: string; hostUserId: string }) {
  useAppStore.setState({
    ...signedInToGroup(),
    expenseDetails: { e1: makeDetail(status) },
    assignmentRoomsByExpenseId: assignmentRoom ? { e1: assignmentRoom } : {},
  });
}

function openBill() {
  return render(<ExpenseDetail expenseId="e1" onDelete={vi.fn()} />);
}

function finishFirstRead() {
  act(() => {
    useAppStore.setState({ reads: { [expenseReadKey("e1")]: { status: "ready" } } });
  });
}

function receiveBill(detail: ExpenseDetailType) {
  act(() => {
    useAppStore.setState({ expenseDetails: { e1: detail } });
  });
}

function deletedBillBy(userId: string): ExpenseDetailType {
  const detail = makeDetail("deleted");
  detail.expense.deletedBy = userId;
  return detail;
}

beforeEach(async () => {
  useAppStore.getState().reset();
  useKeyStore.setState({ status: "ready", account: await makeUnlockedAccount(me.id), groupEpochs: { g1: 1 } });
  vi.mocked(loadExpense).mockResolvedValue(undefined);
  vi.mocked(createGuestClaimToken).mockResolvedValue({
    token: "gst1_token",
    linkKey: "K".repeat(43),
    expiresAt: "2099-01-01T00:00:00.000Z",
    sealedAt: { groupId: "g1", epoch: 1 },
    versionNo: 2,
  });
  window.localStorage.clear();
});

describe("ExpenseDetail", () => {
  it("shows guest row with Convidado chip and renders history sentences", () => {
    seedStore("active");
    openBill();

    expect(screen.getByText("Convidado")).toBeInTheDocument();
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    expect(screen.getByText("Alice criou a conta")).toBeInTheDocument();
    expect(screen.getByText("Carol Souza mudou o nome de “Almoço” para “Jantar”")).toBeInTheDocument();
  });

  it("names a guest who was taken off the bill in its history", () => {
    seedStore("active");
    const detail = makeDetail("active");
    const [created, edited] = detail.versions;
    const withoutBruno = {
      ...edited,
      payload: { ...edited.payload, participants: [{ kind: "user" as const, userId: "user-1" }], shares: [12000] },
      changeSummary: changeSummary({ totalCents: null, participantsRemoved: ["guest-1"] }),
    };
    useAppStore.setState({
      expenseDetails: {
        e1: {
          ...detail,
          current: withoutBruno,
          versions: [created, withoutBruno],
          participants: detail.participants.slice(0, 1),
        },
      },
    });
    openBill();

    expect(screen.getByText("Carol Souza removeu Bruno")).toBeInTheDocument();
  });

  it("leads with what the viewer lent and lists every share", () => {
    seedStore("active");
    openBill();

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
    openBill();

    const lines = screen
      .queryAllByText("Desconto")
      .map((label) => label.parentElement?.textContent.replace("\u00a0", " "));
    expect(lines).toEqual(shown);
  });

  it("says the guest is in when they enter while the invite is open, and lists their account", async () => {
    const user = userEvent.setup();
    seedStore("active");
    openBill();
    await user.click(screen.getByRole("button", { name: "Convidar Bruno" }));

    const { groups, expenseDetails } = useAppStore.getState();
    const carol = groups.g1.members[1].user;
    const [alice, bruno] = expenseDetails.e1.participants;
    act(() => {
      useAppStore.setState({
        groups: { g1: { ...groups.g1, formerGuests: [{ id: "guest-1", displayName: "Bruno", claimedBy: carol.id }] } },
        expenseDetails: {
          e1: { ...expenseDetails.e1, participants: [alice, { ...bruno, kind: "user", user: carol, guest: null }] },
        },
      });
    });

    expect(screen.getByRole("dialog", { name: "Convidar Bruno" })).toHaveTextContent("Bruno já entrou no grupo.");
    await user.keyboard("{Escape}");
    const shares = within(screen.getByRole("list", { name: "Participantes" })).getAllByRole("listitem");
    expect(shares[1]).toHaveTextContent(/Carol Souza\s*R\$\s50,00$/);
    expect(screen.queryByRole("button", { name: /^Convidar/ })).not.toBeInTheDocument();
  });

  it("opens the invite surface from the guest row and issues a link only when asked", async () => {
    const user = userEvent.setup();
    seedStore("active");
    openBill();

    await user.click(screen.getByRole("button", { name: "Convidar Bruno" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Convidar Bruno")).toBeInTheDocument();
    expect(dialog).toHaveTextContent("Parte de R$ 50,00");
    // Opening a surface must not mint a credential.
    expect(createGuestClaimToken).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("button", { name: "Gerar link" }));

    await waitFor(() => {
      expect(createGuestClaimToken).toHaveBeenCalledWith({
        guestId: "guest-1",
        groupId: "g1",
        onSend: expect.any(Function),
      });
    });
    await waitFor(() => {
      expect(loadExpense).toHaveBeenCalledWith("e1");
    });
    expect(await within(dialog).findByRole("button", { name: "Copiar link" })).toBeEnabled();
  });

  it("leads with the viewer's share when someone else paid", () => {
    seedStore("active");
    const detail = makeDetail();
    detail.participants[0].paidCents = 0;
    detail.participants[1].paidCents = 12000;
    detail.current.payload.payers = [{ participantIndex: 1, amountCents: 12000 }];
    useAppStore.setState({ expenseDetails: { e1: detail } });
    openBill();

    const summary = screen.getByRole("region", { name: "Resumo da conta" });
    expect(summary).toHaveTextContent(/Sua parte\s*R\$\s70,00/);
    expect(summary).toHaveTextContent(/Quem pagou\s*Bruno/);
  });

  it("leads with the total for someone who isn't in the bill", () => {
    seedStore("active");
    useAppStore.setState({ me: { ...me, id: "someone-else" } });
    openBill();

    expect(screen.getByRole("region", { name: "Resumo da conta" })).toHaveTextContent(/^Total da conta\s*R\$\s120,00/);
  });

  it("shows deleted banner and Restaurar button when status is deleted", () => {
    seedStore("deleted");
    openBill();

    expect(screen.getByText("Conta excluída")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Restaurar" })).toBeInTheDocument();
  });

  it("toasts once when another member deletes the bill being viewed", () => {
    seedStore("active");
    openBill();

    finishFirstRead();
    receiveBill(deletedBillBy("user-2"));

    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith("Carol Souza excluiu essa conta");
  });

  it("resolves a former member's name for the deletion toast", () => {
    seedStore("active");
    openBill();

    act(() => {
      useAppStore.setState({
        groups: {
          g1: {
            ...snapshot(),
            formerGuests: [],
            formerMembers: [person({ id: "user-9", handle: "duda", name: "Duda Lima" })],
          },
        },
        reads: { [expenseReadKey("e1")]: { status: "ready" } },
      });
    });

    receiveBill(deletedBillBy("user-9"));

    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith("Duda Lima excluiu essa conta");
  });

  it("does not toast when the first ready read delivers the cached bill as deleted", () => {
    seedStore("active");
    openBill();

    act(() => {
      useAppStore.setState({
        expenseDetails: { e1: deletedBillBy("user-2") },
        reads: { [expenseReadKey("e1")]: { status: "ready" } },
      });
    });

    expect(screen.getByText("Conta excluída")).toBeInTheDocument();
    expect(toast).not.toHaveBeenCalled();
  });

  it("does not toast the transition when the viewer deleted the bill", () => {
    seedStore("active");
    openBill();

    finishFirstRead();
    receiveBill(makeDetail("deleted"));

    expect(screen.getByText("Conta excluída")).toBeInTheDocument();
    expect(toast).not.toHaveBeenCalled();
  });

  it("does not toast when opening an already-deleted bill", () => {
    seedStore("deleted");
    openBill();

    finishFirstRead();

    expect(screen.getByText("Conta excluída")).toBeInTheDocument();
    expect(toast).not.toHaveBeenCalled();
  });

  it("does not toast again when a failed restore republishes the same deletion", () => {
    seedStore("deleted");
    openBill();

    finishFirstRead();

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
    expect(toast).not.toHaveBeenCalled();
  });

  it("marks the deletion as yours with Restaurar enabled", () => {
    seedStore("deleted");
    openBill();

    expect(screen.getByText("Você excluiu essa conta")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Restaurar" })).toBeEnabled();
  });

  it("hides Restaurar from a member who is neither creator nor participant", () => {
    const detail = makeDetail("deleted");
    detail.expense.creatorId = "user-2";
    detail.current.payload.participants = [{ kind: "user", userId: "user-2" }];
    useAppStore.setState({ expenseDetails: { e1: detail } });
    openBill();

    expect(screen.getByText("Conta excluída")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Restaurar" })).not.toBeInTheDocument();
  });

  it("asks to delete the bill from its menu", async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    seedStore("active");
    render(<ExpenseDetail expenseId="e1" onDelete={onDelete} />);

    await user.click(screen.getByRole("button", { name: "Mais opções" }));
    await user.click(screen.getByRole("button", { name: "Excluir conta" }));

    expect(onDelete).toHaveBeenCalledExactlyOnceWith({ id: "e1", groupId: "g1", title: "Jantar" });
    expect(screen.queryByText("Opções da conta")).not.toBeInTheDocument();
  });

  it("hides linked mutation actions from a nonhost party", async () => {
    const user = userEvent.setup();
    seedStore("active", { id: "room-1", hostUserId: "user-2" });
    openBill();
    await user.click(screen.getByRole("button", { name: "Mais opções" }));
    expect(screen.queryByRole("button", { name: "Editar conta" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Excluir conta" })).not.toBeInTheDocument();
  });

  it("links a room host back to the read-only board", async () => {
    const user = userEvent.setup();
    seedStore("active", { id: "room-1", hostUserId: me.id });
    openBill();

    await user.click(screen.getByRole("button", { name: "Mais opções" }));
    await user.click(screen.getByRole("button", { name: "Ver sala" }));
    expect(router.push).toHaveBeenCalledWith("/room/room-1");
    expect(screen.getByRole("button", { name: "Editar conta" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Excluir conta" })).toBeInTheDocument();
  });

  it("audits room consumption and history in keyboard-accessible tabs without losing guest actions", async () => {
    const user = userEvent.setup();
    seedStore("active", { id: "room-1", hostUserId: me.id });
    const detail = makeDetail();
    detail.current.expenseType = "itemized";
    detail.current.payload.items = [
      {
        description: "Jantar completo",
        quantityMilliunits: 1000,
        unitPriceCents: 12000,
        totalPriceCents: 12000,
      },
    ];
    detail.current.payload.itemAssignments = [
      { itemIndex: 0, participantIndex: 0, amountCents: 7000 },
      { itemIndex: 0, participantIndex: 1, amountCents: 5000 },
    ];
    useAppStore.setState({ expenseDetails: { e1: detail } });
    const { unmount } = openBill();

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
    openBill();
    expect(screen.getByRole("radio", { name: "Por pessoa" })).toBeChecked();
  });

  it("renders EmptyState when expense is not found", async () => {
    vi.mocked(loadExpense).mockRejectedValueOnce(new RequestError("expense_not_found"));

    render(<ExpenseDetail expenseId="e-missing" onDelete={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText("Essa conta não está mais disponível")).toBeInTheDocument();
    });
    expect(screen.queryByRole("status", { name: "Carregando conta" })).not.toBeInTheDocument();
  });

  it("shows the bill skeleton with a working back button while the expense loads", async () => {
    const user = userEvent.setup();
    useAppStore.setState({ ...signedInToGroup(), reads: { [expenseReadKey("e1")]: { status: "loading" } } });

    openBill();

    expect(screen.getByRole("status", { name: "Carregando conta" })).toBeInTheDocument();
    expect(screen.getByText("Total da conta")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Voltar" }));
    expect(router.back).toHaveBeenCalledOnce();
  });

  it("shows Restaurando… on Restaurar while the restore is in flight", async () => {
    const user = userEvent.setup();
    seedStore("deleted");
    vi.mocked(restoreExpense).mockImplementationOnce(() => new Promise(() => {}));
    openBill();

    await user.click(screen.getByRole("button", { name: "Restaurar" }));

    const restoring = screen.getByRole("button", { name: "Restaurando…" });
    expect(restoring).toHaveAttribute("aria-busy", "true");
    expect(restoring).toBeDisabled();
  });

  it("keeps the failed view on screen with its retry pending while the bill reloads", async () => {
    const user = userEvent.setup();
    useAppStore.setState({
      ...signedInToGroup(),
      reads: { [expenseReadKey("e1")]: { status: "error", code: "network" } },
    });
    openBill();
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

    const { rerender } = render(<ExpenseDetail expenseId="e1" onDelete={vi.fn()} />);
    expect(await screen.findByText("Essa conta não está mais disponível")).toBeInTheDocument();

    rerender(<ExpenseDetail expenseId="e2" onDelete={vi.fn()} />);
    act(() => seedStore());
    rerender(<ExpenseDetail expenseId="e1" onDelete={vi.fn()} />);

    expect(await screen.findByText("Alice criou a conta")).toBeInTheDocument();
    expect(screen.queryByText("Essa conta não está mais disponível")).not.toBeInTheDocument();
  });

  it("asks for access while the bill's group is locked and reloads once a group key opens", async () => {
    vi.mocked(loadExpense).mockClear();
    useAppStore.setState({
      expenseDetails: {},
      reads: { [expenseReadKey("e1")]: { status: "error", code: "group_locked" } },
    });
    openBill();

    expect(screen.getByText("Acesso pendente")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pedir acesso" })).toBeInTheDocument();
    expect(screen.queryByText("Não foi possível carregar")).not.toBeInTheDocument();
    expect(loadExpense).toHaveBeenCalledTimes(1);

    act(() => useKeyStore.getState().countOpenedEpoch());
    await waitFor(() => expect(loadExpense).toHaveBeenCalledTimes(2));
  });
});
