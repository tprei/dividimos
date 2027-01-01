import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import toast from "react-hot-toast";
import type { ExpenseHeader } from "@/ledger/domain/expense-record";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { router } from "@/test/next-navigation";
import { balance, me, member, namedMember, readyReads, snapshot } from "@/test/store-fixtures";
import { useGuestCorrection } from "./use-guest-correction";
import { expenseHeader } from "@/test/fixtures";

const mocks = vi.hoisted(() => ({ correct: vi.fn(), save: vi.fn(), read: vi.fn(), otherVersion: vi.fn() }));
vi.mock("react-hot-toast");
vi.mock("@/groups/application/load-group", () => ({ loadGroup: mocks.read }));
vi.mock("@/settlements/application/correct-payments", () => ({ correctPayments: mocks.correct }));

const guest = (id: string, displayName: string) => ({ id, displayName, expenseId: "boat", billCount: 1 });
const guestRow = (participantId: string, netCents: number) => ({ kind: "guest" as const, participantId, netCents });
const paid = (fromId: string, toUserId: string, amountCents = 5000) => ({
  id: `${fromId}-paid-${toUserId}`,
  expenseId: null,
  fromId,
  toUserId,
  amountCents,
  createdAt: "2026-12-20T10:00:00Z",
});

/** Each guest's part of the boat is R$ 50,00. What they did not pay of it is still a debt. */
function publish(payments: ReturnType<typeof paid>[]) {
  const guests = [guest("joao", "João"), guest("lu", "Lu")].filter(({ id }) =>
    payments.some(({ fromId }) => fromId === id),
  );
  const paidBy = (id: string) =>
    payments.filter(({ fromId }) => fromId === id).reduce((sum, { amountCents }) => sum + amountCents, 0);
  act(() => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", {
          members: [member(me.id, "accepted"), namedMember("caio", "accepted", "Caio Lima")],
          guests,
          balances: guests.map(({ id }) => guestRow(id, paidBy(id) - 5000)),
          expenseBalances: { boat: [balance(me.id, 5000), ...guests.map(({ id }) => guestRow(id, -5000))] },
          payments,
        }),
      },
      ledgerRead: readyReads("g1"),
    });
  });
}

const boat: ExpenseHeader = expenseHeader({ occurredOn: "2026-12-19", title: "Barco", totalCents: 10_000 });

/** What the draft divides at this moment. */
const draft = { shares: {} as Record<string, number> };

function readBill() {
  const participants = Object.keys(draft.shares).map((guestId) => ({
    kind: "guest" as const,
    guestId,
    displayName: guestId,
  }));
  const payload = { items: [], participants, shares: Object.values(draft.shares), payers: [], itemAssignments: null };
  const bill = { groupId: "g1", expenseId: "boat", versionNo: 3, header: boat, payload };
  return { ...bill, save: mocks.save, onOtherVersion: mocks.otherVersion };
}

function EditScreen() {
  const { ask, correction } = useGuestCorrection();
  const save = () => {
    if (!ask(readBill)) mocks.save();
  };
  return (
    <>
      <button type="button" onClick={save}>
        Salvar alterações
      </button>
      {correction}
    </>
  );
}

async function saveWith(shares: Record<string, number>) {
  const user = userEvent.setup();
  draft.shares = shares;
  render(<EditScreen />);
  await user.click(screen.getByRole("button", { name: "Salvar alterações" }));
  return user;
}

const dialogNamed = async (name: RegExp) => within(await screen.findByRole("alertdialog", { name }));

/** What the person agreed to when they confirmed. */
const agreedTo = (...changes: { paymentId: string; keptCents: number }[]) => expect.objectContaining({ changes });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.correct.mockResolvedValue("corrected");
  mocks.save.mockResolvedValue(true);
  mocks.read.mockResolvedValue(undefined);
  useAppStore.getState().reset();
});

describe("saving a bill that guests already paid", () => {
  it("goes ahead without asking while nobody gets money back", async () => {
    publish([paid("joao", me.id)]);
    await saveWith({ joao: 5000 });
    expect(mocks.save).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("saves the bill and the corrected payment together, and shows it running", async () => {
    const saved = Promise.withResolvers<boolean>();
    mocks.save.mockReturnValueOnce(saved.promise);
    publish([paid("joao", me.id)]);
    const user = await saveWith({ joao: 3000 });
    const dialog = await dialogNamed(/^João já pagou R\$\s50,00$/);

    await user.click(dialog.getByRole("button", { name: "Salvar" }));
    expect(dialog.getByRole("button", { name: "Salvando…" })).toHaveAttribute("aria-busy", "true");
    expect(dialog.getByRole("button", { name: "Cancelar" })).toBeDisabled();
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith(agreedTo({ paymentId: "joao-paid-user-1", keptCents: 3000 }));

    await act(async () => saved.resolve(true));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(mocks.correct).not.toHaveBeenCalled();
  });

  it("asks again with the numbers of then when the bill could not be saved", async () => {
    mocks.save.mockResolvedValueOnce(false);
    publish([paid("joao", me.id)]);
    const user = await saveWith({ joao: 3000 });
    await user.click((await dialogNamed(/^João já pagou/)).getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());

    publish([paid("joao", me.id, 4000)]);
    await user.click(screen.getByRole("button", { name: "Salvar alterações" }));
    const again = await dialogNamed(/^João já pagou R\$\s40,00$/);
    expect(again.getByText("Você devolve").closest("div")).toHaveTextContent(/10,00/);
  });

  it("shows the new numbers and asks again when they changed while the bill was being saved", async () => {
    const read = Promise.withResolvers<void>();
    mocks.save.mockRejectedValueOnce(new RequestError("refund_changed"));
    mocks.read.mockReturnValueOnce(read.promise);
    publish([paid("joao", me.id)]);
    const user = await saveWith({ joao: 3000 });
    const dialog = await dialogNamed(/^João já pagou R\$\s50,00$/);
    await user.click(dialog.getByRole("button", { name: "Salvar" }));
    expect(await dialog.findByRole("button", { name: "Salvando…" })).toHaveAttribute("aria-busy", "true");
    expect(mocks.read).toHaveBeenCalledExactlyOnceWith("g1");

    publish([paid("joao", me.id, 4000)]);
    await act(async () => read.resolve());
    const again = await dialogNamed(/^João já pagou R\$\s40,00$/);
    expect(again.getByRole("alert")).toHaveTextContent("As contas mudaram agora. Confira de novo.");
    expect(again.getByText("Você devolve").closest("div")).toHaveTextContent(/10,00/);
    expect(mocks.save).toHaveBeenCalledOnce();

    await user.click(again.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(mocks.save).toHaveBeenLastCalledWith(agreedTo({ paymentId: "joao-paid-user-1", keptCents: 3000 }));
  });

  it("closes and says so, without saving, when nobody gets money back anymore", async () => {
    mocks.save.mockRejectedValueOnce(new RequestError("refund_changed"));
    mocks.read.mockImplementationOnce(async () => publish([paid("joao", me.id, 2000)]));
    publish([paid("joao", me.id)]);
    const user = await saveWith({ joao: 3000 });
    await user.click((await dialogNamed(/^João já pagou/)).getByRole("button", { name: "Salvar" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(toast.error).toHaveBeenCalledExactlyOnceWith("As contas mudaram agora. Confira de novo.");
    expect(mocks.save).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "Salvar alterações" }));
    expect(mocks.save).toHaveBeenCalledTimes(2);
  });

  it("asks again, without saving, when the bill changed while the question was open", async () => {
    publish([paid("joao", me.id)]);
    const user = await saveWith({ joao: 2000, lu: 2000 });
    const dialog = await dialogNamed(/^João já pagou R\$\s50,00$/);
    expect(dialog.getByText("Você devolve").closest("div")).toHaveTextContent(/30,00/);

    draft.shares = { joao: 4000 };
    await user.click(dialog.getByRole("button", { name: "Salvar" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("As contas mudaram agora. Confira de novo.");
    expect(dialog.getByText("Você devolve").closest("div")).toHaveTextContent(/10,00/);
    expect(mocks.save).not.toHaveBeenCalled();

    await user.click(dialog.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(mocks.save).toHaveBeenCalledWith(agreedTo({ paymentId: "joao-paid-user-1", keptCents: 4000 }));
  });

  it("says what the guest paid in the whole group, not only in the payment being corrected", async () => {
    publish([paid("joao", me.id, 2000), paid("joao", "caio", 3000)]);
    await saveWith({ joao: 4000 });
    const dialog = await dialogNamed(/^João já pagou R\$\s50,00$/);
    const amountOf = (label: string) => dialog.getByText(label).closest("div")?.querySelector("dd")?.textContent;
    expect(amountOf("Você devolve")).toMatch(/10,00/);
    expect(amountOf("Pagamento fica em")).toMatch(/40,00/);
  });

  it.each([
    [200, false],
    [201, true],
  ])("takes the refund of %i payments in one write only up to the server's limit", async (count, locked) => {
    // João paid his R$ 50,00 in one centavo payments, and this bill no longer asks anything of him.
    const oneCent = Array.from({ length: count }, (_, place) => ({
      ...paid("joao", me.id, 1),
      id: `cent-${place}`,
    }));
    publish(oneCent);
    await saveWith({ joao: 0 });
    const dialog = await dialogNamed(/^João já pagou/);
    const save = dialog.getByRole("button", { name: "Salvar" });
    const why = "São pagamentos demais pra corrigir de uma vez. Desfaça alguns deles antes.";
    expect(save.hasAttribute("disabled")).toBe(locked);
    expect(dialog.queryByText(why) !== null).toBe(locked);
  });

  describe("when somebody else also received the money", () => {
    const biggerRefund = { joao: 1000 };

    it("corrects the viewer's part first, and then sends them to who has the rest", async () => {
      const written = Promise.withResolvers<"corrected">();
      mocks.correct.mockReturnValueOnce(written.promise);
      publish([paid("joao", me.id, 2500), paid("joao", "caio", 2500)]);
      const user = await saveWith(biggerRefund);
      const dialog = await dialogNamed(/^João já pagou/);
      expect(dialog.getByText("Você devolve").closest("div")).toHaveTextContent(/25,00/);
      expect(dialog.getByText("Caio devolve").closest("div")).toHaveTextContent(/15,00/);
      expect(dialog.getByText("Pagamento fica em").closest("div")).toHaveTextContent(/10,00/);

      await user.click(dialog.getByRole("button", { name: "Corrigir minha parte" }));
      expect(dialog.getByRole("button", { name: "Corrigindo…" })).toHaveAttribute("aria-busy", "true");
      const mine = agreedTo({ paymentId: "joao-paid-user-1", keptCents: 0 });
      expect(mocks.correct).toHaveBeenCalledExactlyOnceWith("g1", mine, { expenseId: "boat", versionNo: 3 });

      publish([paid("joao", "caio", 2500)]);
      await act(async () => written.resolve("corrected"));
      const next = await dialogNamed(/^João já pagou R\$\s25,00$/);
      expect(next.getByRole("button", { name: "Falar com Caio" })).toBeEnabled();
      expect(next.queryByText("Você devolve")).not.toBeInTheDocument();
      expect(mocks.save).not.toHaveBeenCalled();
    });

    it("saves the bill when the other person corrected theirs meanwhile", async () => {
      publish([paid("joao", me.id, 2500), paid("joao", "caio", 2500)]);
      mocks.correct.mockImplementationOnce(async () => {
        publish([paid("joao", "caio", 1000)]);
        return "corrected";
      });
      const user = await saveWith(biggerRefund);
      await user.click((await dialogNamed(/^João já pagou/)).getByRole("button", { name: "Corrigir minha parte" }));
      await waitFor(() => expect(mocks.save).toHaveBeenCalledExactlyOnceWith(undefined));
    });

    it("corrects nothing when the bill changed while the question was open", async () => {
      publish([paid("joao", me.id, 2500), paid("joao", "caio", 2500)]);
      const user = await saveWith(biggerRefund);
      const dialog = await dialogNamed(/^João já pagou/);
      draft.shares = { joao: 2000 };
      await user.click(dialog.getByRole("button", { name: "Corrigir minha parte" }));
      expect(await dialog.findByRole("alert")).toHaveTextContent("As contas mudaram agora. Confira de novo.");
      expect(dialog.getByText("Caio devolve").closest("div")).toHaveTextContent(/5,00/);
      expect(mocks.correct).not.toHaveBeenCalled();
      expect(mocks.save).not.toHaveBeenCalled();
    });

    it("closes and shows the other version when somebody else saved the bill meanwhile", async () => {
      mocks.correct.mockResolvedValueOnce("bill_changed");
      publish([paid("joao", me.id, 2500), paid("joao", "caio", 2500)]);
      const user = await saveWith(biggerRefund);
      await user.click((await dialogNamed(/^João já pagou/)).getByRole("button", { name: "Corrigir minha parte" }));
      await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
      expect(mocks.otherVersion).toHaveBeenCalledOnce();
      expect(mocks.save).not.toHaveBeenCalled();
    });

    it("says so when the viewer's part could not be corrected, and leaves the bill alone", async () => {
      mocks.correct.mockRejectedValueOnce(new RequestError("network"));
      publish([paid("joao", me.id, 2500), paid("joao", "caio", 2500)]);
      const user = await saveWith(biggerRefund);
      const dialog = await dialogNamed(/^João já pagou/);
      await user.click(dialog.getByRole("button", { name: "Corrigir minha parte" }));

      expect(await dialog.findByRole("alert")).toBeInTheDocument();
      expect(dialog.getByRole("button", { name: "Corrigir minha parte" })).toBeEnabled();
      expect(mocks.save).not.toHaveBeenCalled();
    });

    it("lets the viewer go first when each of two guests paid somebody else", async () => {
      publish([paid("joao", "caio"), paid("lu", me.id)]);
      const user = await saveWith({ joao: 3000, lu: 1000 });
      const dialog = await dialogNamed(/^João e Lu já pagaram$/);
      await user.click(dialog.getByRole("button", { name: "Corrigir minha parte" }));
      const mine = agreedTo({ paymentId: "lu-paid-user-1", keptCents: 1000 });
      expect(mocks.correct).toHaveBeenCalledExactlyOnceWith("g1", mine, { expenseId: "boat", versionNo: 3 });
    });
  });

  it("asks about two guests at once, and undoes a payment with nothing left", async () => {
    publish([paid("joao", me.id), paid("lu", me.id)]);
    const user = await saveWith({ joao: 3000, lu: 0 });
    const dialog = await dialogNamed(/^João e Lu já pagaram$/);
    const paidRow = dialog.getByText("Lu já pagou").closest("li");
    expect(paidRow).toHaveTextContent(/50,00.*Você devolve.*50,00$/);
    expect(paidRow).not.toHaveTextContent("Pagamento fica em");

    await user.click(dialog.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith(
      agreedTo({ paymentId: "joao-paid-user-1", keptCents: 3000 }, { paymentId: "lu-paid-user-1", keptCents: 0 }),
    );
  });

  it("sends the viewer to whoever has the money, and corrects nothing", async () => {
    publish([paid("joao", "caio")]);
    const user = await saveWith({ joao: 3000 });
    const dialog = await dialogNamed(/^João já pagou/);
    expect(dialog.getByText("Caio devolve").closest("div")).toHaveTextContent(/20,00/);

    await user.click(dialog.getByRole("button", { name: "Falar com Caio" }));
    expect(router.push).toHaveBeenCalledWith("/app/conversations/caio");
    expect(mocks.correct).not.toHaveBeenCalled();
    expect(mocks.save).not.toHaveBeenCalled();
  });
});
