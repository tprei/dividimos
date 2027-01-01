import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import toast from "react-hot-toast";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GroupSnapshot } from "@/groups/domain/group";
import { useKeyStore } from "@/keys/application/keys-store";
import type { PaymentRecord } from "@/ledger/domain/settlement-record";
import { currentSession } from "@/shared/backend/session";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { balance, me, member, namedMember, readyReads, snapshot } from "@/test/store-fixtures";
import { makeUnlockedAccount } from "@/test/unlocked-account";
import { useDeleteBill } from "./use-delete-bill";

const mocks = vi.hoisted(() => ({
  voidSettlement: vi.fn(),
  deleteExpense: vi.fn(),
  loadGroup: vi.fn(),
}));

vi.mock("react-hot-toast");
vi.mock("@/settlements/application/save-payment", () => ({ voidSettlement: mocks.voidSettlement }));
vi.mock("@/expenses/application/save-expense", () => ({ deleteExpense: mocks.deleteExpense }));
vi.mock("@/groups/application/load-group", () => ({ loadGroup: mocks.loadGroup }));

const members = [
  member(me.id, "accepted"),
  namedMember("bia", "accepted", "Bia Ramos"),
  namedMember("caio", "accepted", "Caio Lima"),
];

function payment(fromId: string, toUserId: string, createdAt: string): PaymentRecord {
  return { id: `${fromId}-${toUserId}`, expenseId: "teste", fromId, toUserId, amountCents: 3000, createdAt };
}

const caioPaidMe = payment("caio", me.id, "2026-12-20T10:00:00Z");
const biaPaidMe = payment("bia", me.id, "2026-12-20T11:00:00Z");
const caioPaidBia = payment("caio", "bia", "2026-12-20T10:00:00Z");

function publish(payments: PaymentRecord[] | undefined, overrides: Partial<GroupSnapshot> = {}) {
  act(() => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", { members, payments, ...overrides }) },
      groupOrder: ["g1"],
      ledgerRead: readyReads("g1"),
    });
  });
}

function BillScreen({ billId = "teste" }: { billId?: string }) {
  const { askToDelete, deleteBillDialog } = useDeleteBill();
  return (
    <>
      <button type="button" onClick={() => askToDelete({ id: billId, groupId: "g1", title: "Teste" })}>
        Abrir
      </button>
      {deleteBillDialog}
    </>
  );
}

async function askToDelete(billId?: string) {
  const user = userEvent.setup();
  const { unmount } = render(<BillScreen billId={billId} />);
  await user.click(screen.getByRole("button", { name: "Abrir" }));
  return { user, unmount, dialog: within(await screen.findByRole("alertdialog", { name: "Excluir “Teste”?" })) };
}

beforeEach(async () => {
  mocks.loadGroup.mockResolvedValue(undefined);
  useAppStore.getState().reset();
  useKeyStore.getState().setAccount(await makeUnlockedAccount(me.id));
});

describe("useDeleteBill", () => {
  it("keeps the deletion locked until the server kept the undo of every payment", async () => {
    const caioUndo = Promise.withResolvers<void>();
    mocks.voidSettlement.mockReturnValueOnce(caioUndo.promise).mockResolvedValueOnce(undefined);
    publish([caioPaidMe, biaPaidMe]);
    const { user, dialog } = await askToDelete();

    expect(dialog.getByRole("status")).toHaveTextContent("Falta desfazer 2 pagamentos pra excluir.");
    expect(dialog.getByRole("button", { name: "Excluir conta" })).toBeDisabled();

    await user.click(dialog.getByRole("button", { name: "Desfazer Caio pagou você" }));
    publish([biaPaidMe]);
    expect(mocks.voidSettlement).toHaveBeenCalledExactlyOnceWith({
      kind: "void_settlement",
      intentId: expect.any(String),
      accountId: me.id,
      session: currentSession(),
      groupId: "g1",
      targetId: "caio-user-1",
    });
    expect(dialog.getByRole("button", { name: "Desfazendo… Caio pagou você" })).toHaveAttribute("aria-busy", "true");
    expect(dialog.getByRole("status")).toHaveTextContent("Falta desfazer 2 pagamentos pra excluir.");

    await act(async () => caioUndo.resolve());
    expect(dialog.getByRole("status")).toHaveTextContent("Falta desfazer 1 pagamento pra excluir.");
    expect(dialog.getByText("Desfeito")).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Excluir conta" })).toBeDisabled();

    await user.click(dialog.getByRole("button", { name: "Desfazer Bia pagou você" }));
    publish([]);
    expect(dialog.getByRole("status")).toHaveTextContent("Dá pra restaurar depois.");
    expect(dialog.getByRole("button", { name: "Excluir conta" })).toBeEnabled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("shows the deletion running and closes once the bill is gone", async () => {
    const deletion = Promise.withResolvers<void>();
    mocks.deleteExpense.mockReturnValueOnce(deletion.promise);
    publish([]);
    const { user, dialog } = await askToDelete();

    await user.click(dialog.getByRole("button", { name: "Excluir conta" }));
    expect(mocks.deleteExpense).toHaveBeenCalledExactlyOnceWith({
      kind: "delete_expense",
      intentId: expect.any(String),
      accountId: me.id,
      session: currentSession(),
      groupId: "g1",
      targetId: "teste",
      corrections: expect.objectContaining({ changes: [], handedBack: [] }),
    });
    expect(dialog.getByRole("button", { name: "Excluindo…" })).toHaveAttribute("aria-busy", "true");
    expect(dialog.getByRole("button", { name: "Cancelar" })).toBeDisabled();

    await act(async () => deletion.resolve());
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(toast.success).toHaveBeenCalledExactlyOnceWith("Conta excluída");
  });

  it("counts a payment again when its undo is refused, and says why", async () => {
    mocks.voidSettlement.mockRejectedValueOnce(new RequestError("network"));
    publish([caioPaidMe]);
    const { user, dialog } = await askToDelete();

    await user.click(dialog.getByRole("button", { name: "Desfazer Caio pagou você" }));
    publish([], { undoingPayments: [caioPaidMe] });
    expect(dialog.getByRole("button", { name: "Desfazendo… Caio pagou você" })).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Excluir conta" })).toBeDisabled();

    publish([caioPaidMe]);
    expect(dialog.getByRole("alert")).toHaveTextContent("Não deu para falar com o servidor. Tente de novo.");
    expect(dialog.getByRole("button", { name: "Desfazer Caio pagou você" })).toBeEnabled();
    expect(dialog.getByRole("button", { name: "Excluir conta" })).toBeDisabled();
    expect(mocks.loadGroup).not.toHaveBeenCalled();
  });

  it("counts an undo as done when its answer was lost but the group no longer has the payment", async () => {
    mocks.voidSettlement.mockRejectedValueOnce(new RequestError("network"));
    publish([caioPaidMe]);
    const { user, dialog } = await askToDelete();

    await user.click(dialog.getByRole("button", { name: "Desfazer Caio pagou você" }));
    publish([]);
    expect(dialog.getByText("Desfeito")).toBeInTheDocument();
    expect(dialog.queryByRole("alert")).not.toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Excluir conta" })).toBeEnabled();
  });

  it("waits for whoever can undo a payment between two other people", async () => {
    publish([caioPaidBia]);
    const { dialog } = await askToDelete();

    expect(dialog.getByText(/Caio ou Bia pode desfazer/)).toBeInTheDocument();
    expect(dialog.queryByRole("button", { name: /Desfazer/ })).not.toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Excluir conta" })).toBeDisabled();

    publish([]);
    expect(dialog.getByRole("button", { name: "Excluir conta" })).toBeEnabled();
  });

  it("stays locked when reopened during an undo, and says when it finished with the question closed", async () => {
    const undo = Promise.withResolvers<void>();
    mocks.voidSettlement.mockReturnValueOnce(undo.promise);
    publish([caioPaidMe]);
    const { user, dialog } = await askToDelete();
    await user.click(dialog.getByRole("button", { name: "Desfazer Caio pagou você" }));
    publish([]);
    await user.click(dialog.getByRole("button", { name: "Cancelar" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Abrir" }));
    const reopened = within(await screen.findByRole("alertdialog"));
    expect(reopened.getByRole("button", { name: "Excluir conta" })).toBeDisabled();
    await user.click(reopened.getByRole("button", { name: "Cancelar" }));

    await act(async () => undo.resolve());
    expect(toast.success).toHaveBeenCalledExactlyOnceWith("Pagamento desfeito");
  });

  it("stays locked on another screen while an undo from the last one has no answer", async () => {
    const undo = Promise.withResolvers<void>();
    mocks.voidSettlement.mockReturnValueOnce(undo.promise);
    publish([caioPaidMe]);
    const { user, dialog, unmount } = await askToDelete();
    await user.click(dialog.getByRole("button", { name: "Desfazer Caio pagou você" }));
    publish([], { undoingPayments: [caioPaidMe] });
    unmount();

    const { dialog: next } = await askToDelete();
    expect(next.getByRole("button", { name: "Desfazendo… Caio pagou você" })).toHaveAttribute("aria-busy", "true");
    expect(next.getByRole("button", { name: "Excluir conta" })).toBeDisabled();

    await act(async () => undo.reject(new RequestError("network")));
    expect(toast.error).toHaveBeenCalledExactlyOnceWith("Não deu para falar com o servidor. Tente de novo.");
    publish([caioPaidMe]);
    expect(next.getByRole("button", { name: "Desfazer Caio pagou você" })).toBeEnabled();
    expect(next.getByRole("button", { name: "Excluir conta" })).toBeDisabled();
  });

  it.each<[reason: string, overrides: Partial<GroupSnapshot>]>([
    ["Só quem criou a sala pode excluir essa conta.", { editRefusals: { teste: "assignment_room_editor" } }],
    ["Peça pra quem criou essa conta excluir.", { editRefusals: { teste: "editor_not_allowed" } }],
    [
      "Não dá pra excluir porque Bia saiu do grupo.",
      {
        members: [members[0], members[2]],
        formerMembers: [members[1].user],
        departedMembers: [members[1].user],
        expenseBalances: { teste: [balance("bia", -3000), balance(me.id, 3000)] },
      },
    ],
  ])("offers no undo when the bill cannot be deleted anyway: %s", async (reason, overrides) => {
    publish([caioPaidMe], overrides);
    const { dialog } = await askToDelete();

    expect(dialog.getByText(reason)).toBeInTheDocument();
    expect(dialog.queryByRole("button", { name: /Desfazer/ })).not.toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Excluir conta" })).toBeDisabled();
  });

  describe("with a guest who already paid", () => {
    const joao = { id: "joao", displayName: "João", expenseId: "teste", billCount: 2 };
    const joaoRow = (netCents: number) => ({ kind: "guest" as const, participantId: "joao", netCents });
    const joaoPaid = (toUserId: string, amountCents = 5000): PaymentRecord => ({
      ...payment("joao", toUserId, "2026-12-20T10:00:00Z"),
      expenseId: null,
      amountCents,
    });
    /** João's part of this bill is R$ 30,00, and he owes R$ 20,00 for another one. */
    const withJoao = { guests: [joao], expenseBalances: { teste: [balance(me.id, 3000), joaoRow(-3000)] } };

    it("corrects the payment and deletes in one write, and changes neither when it fails", async () => {
      const deletion = Promise.withResolvers<void>();
      mocks.deleteExpense.mockReturnValueOnce(deletion.promise).mockResolvedValueOnce(undefined);
      publish([joaoPaid(me.id)], { ...withJoao, balances: [joaoRow(0)] });
      const { user, dialog } = await askToDelete();
      expect(dialog.getByText("João já pagou").closest("div")).toHaveTextContent(/50,00/);
      expect(dialog.getByText("Você devolve").closest("div")).toHaveTextContent(/30,00/);
      expect(dialog.getByRole("status")).toHaveTextContent("Dá pra restaurar depois.");

      await user.click(dialog.getByRole("button", { name: "Excluir conta" }));
      expect(dialog.getByRole("button", { name: "Excluindo…" })).toHaveAttribute("aria-busy", "true");
      const changes = [{ paymentId: "joao-user-1", keptCents: 2000 }];
      expect(mocks.deleteExpense).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ corrections: expect.objectContaining({ changes }) }),
      );

      await act(async () => deletion.reject(new RequestError("network")));
      expect(dialog.getByRole("alert")).toBeInTheDocument();
      expect(dialog.getByText("Você devolve").closest("div")).toHaveTextContent(/30,00/);

      await user.click(dialog.getByRole("button", { name: "Excluir conta" }));
      await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
      expect(mocks.deleteExpense).toHaveBeenCalledTimes(2);
    });

    it.each([
      [200, false],
      [201, true],
    ])("deletes with %i payments to correct only up to the server's limit", async (count, locked) => {
      const oneCent = Array.from({ length: count }, (_, place) => ({ ...joaoPaid(me.id, 1), id: `cent-${place}` }));
      publish(oneCent, {
        guests: [joao],
        expenseBalances: { teste: [balance(me.id, count), joaoRow(-count)] },
        balances: [joaoRow(0)],
      });
      const { dialog } = await askToDelete();

      const why = "São pagamentos demais pra mudar de uma vez. Desfaça alguns no grupo antes.";
      expect(dialog.getByRole("button", { name: "Excluir conta" }).hasAttribute("disabled")).toBe(locked);
      expect(dialog.queryByText(why) !== null).toBe(locked);
    });

    it("shows the new numbers and asks again when another bill landed meanwhile", async () => {
      const read = Promise.withResolvers<void>();
      mocks.deleteExpense.mockRejectedValueOnce(new RequestError("refund_changed"));
      mocks.loadGroup.mockReturnValueOnce(read.promise);
      publish([joaoPaid(me.id)], { ...withJoao, balances: [joaoRow(0)] });
      const { user, dialog } = await askToDelete();
      expect(dialog.getByText("Você devolve").closest("div")).toHaveTextContent(/30,00/);

      await user.click(dialog.getByRole("button", { name: "Excluir conta" }));
      expect(await dialog.findByRole("button", { name: "Excluindo…" })).toHaveAttribute("aria-busy", "true");
      publish([joaoPaid(me.id)], { ...withJoao, balances: [joaoRow(-1000)] });
      await act(async () => read.resolve());

      expect(await dialog.findByRole("alert")).toHaveTextContent("As contas mudaram agora. Confira de novo.");
      expect(dialog.getByText("Você devolve").closest("div")).toHaveTextContent(/20,00/);
      await user.click(dialog.getByRole("button", { name: "Excluir conta" }));
      const changes = [{ paymentId: "joao-user-1", keptCents: 3000 }];
      expect(mocks.deleteExpense).toHaveBeenLastCalledWith(
        expect.objectContaining({ corrections: expect.objectContaining({ changes }) }),
      );
    });

    it("sends the same request again for the same numbers, and a new one when the dialog shows others", async () => {
      mocks.deleteExpense.mockRejectedValueOnce(new RequestError("network"));
      mocks.deleteExpense.mockRejectedValueOnce(new RequestError("network"));
      publish([joaoPaid(me.id)], { ...withJoao, balances: [joaoRow(0)] });
      const { user, dialog } = await askToDelete();
      const confirm = async (times: number) => {
        await user.click(dialog.getByRole("button", { name: "Excluir conta" }));
        await waitFor(() => expect(mocks.deleteExpense).toHaveBeenCalledTimes(times));
      };
      await confirm(1);
      expect(await dialog.findByRole("alert")).toBeInTheDocument();
      await confirm(2);

      // João also owed Bia R$ 10,00, and paid her. What I give back stays the same.
      publish([joaoPaid(me.id), joaoPaid("bia", 1000)], { ...withJoao, balances: [joaoRow(0)] });
      expect(await dialog.findByText(/60,00/)).toBeInTheDocument();
      expect(dialog.getByText("Você devolve").closest("div")).toHaveTextContent(/30,00/);
      await confirm(3);

      const [[first], [repeated], [fresh]] = mocks.deleteExpense.mock.calls;
      expect(repeated).toBe(first);
      expect(fresh).not.toBe(first);
      expect(fresh.corrections.changes).toEqual(first.corrections.changes);
    });

    it("asks about the first request when its answer was lost and the group no longer has the bill", async () => {
      mocks.deleteExpense.mockRejectedValueOnce(new RequestError("network")).mockResolvedValueOnce(undefined);
      publish([joaoPaid(me.id)], { ...withJoao, balances: [joaoRow(0)], expenseVersions: { teste: 1 } });
      const { user, dialog } = await askToDelete();
      await user.click(dialog.getByRole("button", { name: "Excluir conta" }));
      expect(await dialog.findByRole("alert")).toBeInTheDocument();

      publish([joaoPaid(me.id, 2000)], { guests: [joao], balances: [joaoRow(0)], expenseVersions: {} });
      await user.click(dialog.getByRole("button", { name: "Excluir conta" }));

      await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
      const [[first], [repeated]] = mocks.deleteExpense.mock.calls;
      expect(repeated).toBe(first);
      expect(toast.success).toHaveBeenCalledExactlyOnceWith("Conta excluída");
    });

    it("gives back what somebody else received in the same write, and says who will owe", async () => {
      mocks.deleteExpense.mockResolvedValueOnce(undefined);
      // Bia paid this bill, and João paid R$ 10,00 of his R$ 30,00 to me and R$ 20,00 to her.
      publish([joaoPaid(me.id, 1000), joaoPaid("bia", 2000)], {
        guests: [joao],
        expenseBalances: { teste: [balance("bia", 3000), joaoRow(-3000)] },
        balances: [balance("bia", 1000), balance(me.id, -1000)],
      });
      const { user, dialog } = await askToDelete();
      expect(dialog.getByText("Você devolve").closest("div")).toHaveTextContent(/30,00/);
      expect(dialog.getByText("Bia te deve").closest("li")).toHaveTextContent(/20,00/);

      await user.click(dialog.getByRole("button", { name: "Excluir conta" }));
      await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
      expect(mocks.deleteExpense).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          corrections: expect.objectContaining({
            changes: [{ paymentId: "joao-user-1", keptCents: 0 }],
            handedBack: [{ guestId: "joao", cents: 2000 }],
          }),
        }),
      );
    });

    it("closes and says so, without deleting again, when nobody gets money back anymore", async () => {
      mocks.deleteExpense.mockRejectedValueOnce(new RequestError("refund_changed"));
      mocks.loadGroup.mockImplementationOnce(async () =>
        publish([joaoPaid(me.id)], { ...withJoao, balances: [joaoRow(-3000)] }),
      );
      publish([joaoPaid(me.id)], { ...withJoao, balances: [joaoRow(0)] });
      const { user, dialog } = await askToDelete();

      await user.click(dialog.getByRole("button", { name: "Excluir conta" }));

      await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
      expect(toast.error).toHaveBeenCalledExactlyOnceWith("As contas mudaram agora. Confira de novo.");
      expect(mocks.deleteExpense).toHaveBeenCalledOnce();
    });

    it("keeps a record of money given back, whose deletion would leave the guest owed again", async () => {
      const refundBill = "30000000-0000-8000-8000-000000000001";
      publish([joaoPaid("bia", 3000)], {
        guests: [joao],
        expenseBalances: { [refundBill]: [balance("bia", 3000), joaoRow(-3000)] },
        balances: [joaoRow(0)],
      });
      const { dialog } = await askToDelete(refundBill);

      expect(dialog.getByText("Não dá pra excluir porque João ficaria com dinheiro a receber.")).toBeInTheDocument();
      expect(dialog.getByRole("button", { name: "Excluir conta" })).toBeDisabled();
    });
  });

  it("stays locked while the group's payments are not known", async () => {
    publish(undefined);
    const { dialog } = await askToDelete();
    expect(dialog.getByRole("status")).toHaveTextContent("Carregando pagamentos…");
    expect(dialog.getByRole("button", { name: "Excluir conta" })).toBeDisabled();

    publish([]);
    expect(dialog.getByRole("status")).toHaveTextContent("Dá pra restaurar depois.");
    expect(dialog.getByRole("button", { name: "Excluir conta" })).toBeEnabled();
  });

  it("offers to read the group again when its payments could not be opened", async () => {
    mocks.loadGroup.mockReturnValueOnce(new Promise(() => undefined));
    publish([]);
    act(() => {
      useAppStore.setState({ ledgerRead: { g1: { kind: "error", code: "network" } } });
    });
    const { user, dialog } = await askToDelete();

    expect(dialog.getByRole("alert")).toHaveTextContent("Não deu para abrir os saldos agora.");
    expect(dialog.getByRole("button", { name: "Excluir conta" })).toBeDisabled();
    await user.click(dialog.getByRole("button", { name: "Tentar de novo" }));
    expect(mocks.loadGroup).toHaveBeenCalledExactlyOnceWith("g1");
    expect(dialog.getByRole("button", { name: "Tentando…" })).toHaveAttribute("aria-busy", "true");
  });

  it("reads the bill again and says it changed when somebody saved it during the deletion", async () => {
    const read = Promise.withResolvers<void>();
    mocks.deleteExpense.mockRejectedValueOnce(new RequestError("stale_version"));
    mocks.loadGroup.mockReturnValueOnce(read.promise);
    publish([]);
    const { user, dialog } = await askToDelete();

    await user.click(dialog.getByRole("button", { name: "Excluir conta" }));
    expect(await dialog.findByRole("button", { name: "Excluindo…" })).toHaveAttribute("aria-busy", "true");
    await act(async () => read.resolve());

    expect(await dialog.findByRole("alert")).toHaveTextContent("Essa conta mudou agora. Confira antes de excluir.");
    expect(mocks.loadGroup).toHaveBeenCalledExactlyOnceWith("g1");
    expect(mocks.deleteExpense).toHaveBeenCalledOnce();
  });

  it("says why a deletion failed even when the group could not be read again", async () => {
    mocks.deleteExpense.mockRejectedValueOnce(new RequestError("network"));
    publish([]);
    const { user, dialog } = await askToDelete();
    await user.click(dialog.getByRole("button", { name: "Excluir conta" }));
    act(() => {
      useAppStore.setState({ ledgerRead: { g1: { kind: "error", code: "network" } } });
    });

    expect(dialog.getByRole("alert")).toHaveTextContent("Não deu para falar com o servidor. Tente de novo.");
    expect(dialog.getByRole("button", { name: "Tentar de novo" })).toBeEnabled();
  });

  it("says that a deletion failed after its screen was left", async () => {
    const deletion = Promise.withResolvers<void>();
    mocks.deleteExpense.mockReturnValueOnce(deletion.promise);
    publish([]);
    const { user, dialog, unmount } = await askToDelete();
    await user.click(dialog.getByRole("button", { name: "Excluir conta" }));
    unmount();

    await act(async () => deletion.reject(new RequestError("network")));
    expect(toast.error).toHaveBeenCalledExactlyOnceWith("Não deu para falar com o servidor. Tente de novo.");
  });

  it("keeps showing who will owe while the bill leaves the balances, and why a deletion was refused", async () => {
    const deletion = Promise.withResolvers<void>();
    mocks.deleteExpense.mockReturnValueOnce(deletion.promise);
    const paidOutsideTheBill = { ...caioPaidMe, expenseId: null };
    publish([paidOutsideTheBill], {
      expenseBalances: { teste: [balance("caio", -3000), balance(me.id, 3000)] },
    });
    const { user, dialog } = await askToDelete();
    const debt = () => within(dialog.getByText("Você deve pra Caio").closest("li")!);
    expect(debt().getByText(/30,00/)).toBeInTheDocument();

    await user.click(dialog.getByRole("button", { name: "Excluir conta" }));
    publish([paidOutsideTheBill], { balances: [balance("caio", 3000), balance(me.id, -3000)], expenseBalances: {} });
    expect(debt().getByText(/30,00/)).toBeInTheDocument();

    await act(async () => deletion.reject(new RequestError("former_member_balance")));
    expect(dialog.getByRole("alert")).toHaveTextContent("Essa mudança mexe no saldo de quem saiu do grupo.");
    expect(dialog.getByRole("button", { name: "Excluir conta" })).toBeEnabled();
  });
});
