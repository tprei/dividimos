import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import toast from "react-hot-toast";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { balance, me, member, namedMember, readyReads, snapshot } from "@/test/store-fixtures";
import { useGuestCorrection } from "./use-guest-correction";

const mocks = vi.hoisted(() => ({ voidSettlement: vi.fn(), recordSettlement: vi.fn(), save: vi.fn() }));

vi.mock("react-hot-toast", () => ({ default: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));
vi.mock("@/settlements/application/save-payment", () => ({
  voidSettlement: mocks.voidSettlement, recordSettlement: mocks.recordSettlement,
}));
vi.mock("@/ledger/application/write-intent", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  newVoidIntent: (input: { groupId: string; settlementId: string }) => ({ kind: "void_settlement", ...input }),
}));

const guest = (id: string, displayName: string) => ({ id, displayName, expenseId: "boat", billCount: 1 });
const guestRow = (participantId: string, netCents: number) => ({ kind: "guest" as const, participantId, netCents });
const paid = (fromId: string, toUserId: string) => ({
  id: `${fromId}-paid`, expenseId: null, fromId, toUserId, amountCents: 5000, createdAt: "2026-12-20T10:00:00Z",
});

/** Each guest's part of the boat is R$ 50,00, and they paid it. */
function publish(payments: ReturnType<typeof paid>[]) {
  const guests = [guest("joao", "João"), guest("lu", "Lu")].filter(({ id }) => payments.some(({ fromId }) => fromId === id));
  act(() => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", {
          members: [member(me.id, "accepted"), namedMember("caio", "accepted", "Caio Lima")],
          guests,
          balances: [],
          expenseBalances: { boat: [balance(me.id, 5000), ...guests.map(({ id }) => guestRow(id, -5000))] },
          payments,
        }),
      },
      ledgerRead: readyReads("g1"),
    });
  });
}

function EditScreen({ shares }: { shares: Record<string, number> }) {
  const { settleGuests, guestCorrectionDialog } = useGuestCorrection();
  const save = async () => {
    const ids = Object.keys(shares);
    const participants = ids.map((guestId) => ({ kind: "guest" as const, guestId, displayName: guestId }));
    const payload = { items: [], participants, shares: Object.values(shares), payers: [], itemAssignments: null };
    if (await settleGuests({ groupId: "g1", expenseId: "boat", payload })) mocks.save();
  };
  return (
    <>
      <button type="button" onClick={() => void save()}>Salvar alterações</button>
      {guestCorrectionDialog}
    </>
  );
}

async function saveWith(shares: Record<string, number>) {
  const user = userEvent.setup();
  render(<EditScreen shares={shares} />);
  await user.click(screen.getByRole("button", { name: "Salvar alterações" }));
  return user;
}

const dialogNamed = async (name: string) => within(await screen.findByRole("alertdialog", { name }));

beforeEach(() => {
  vi.resetAllMocks();
  useAppStore.getState().reset();
});

describe("saving a bill that guests already paid", () => {
  it("goes ahead without asking while nobody gets money back", async () => {
    publish([paid("joao", me.id)]);
    await saveWith({ joao: 5000 });
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("shows the correction running, and saves only when it is done", async () => {
    const undo = Promise.withResolvers<void>();
    mocks.voidSettlement.mockReturnValueOnce(undo.promise);
    publish([paid("joao", me.id)]);
    const user = await saveWith({ joao: 3000 });
    const dialog = await dialogNamed("João já pagou mais que isso");

    await user.click(dialog.getByRole("button", { name: "Corrigir e salvar" }));
    expect(dialog.getByRole("button", { name: "Corrigindo…" })).toHaveAttribute("aria-busy", "true");
    expect(dialog.getByRole("button", { name: "Cancelar" })).toBeDisabled();
    expect(mocks.save).not.toHaveBeenCalled();

    await act(async () => undo.resolve());
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(mocks.recordSettlement).toHaveBeenCalledOnce();
  });

  it("tells what is missing after a failure in between, and records it before the next save", async () => {
    mocks.recordSettlement.mockRejectedValueOnce(new RequestError("network"));
    publish([paid("joao", me.id)]);
    const user = await saveWith({ joao: 3000 });
    const dialog = await dialogNamed("João já pagou mais que isso");
    await user.click(dialog.getByRole("button", { name: "Corrigir e salvar" }));
    expect(dialog.getByRole("alert")).toHaveTextContent(/Falta registrar o pagamento de R\$\s30,00\.$/);
    await user.click(dialog.getByRole("button", { name: "Cancelar" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(mocks.save).not.toHaveBeenCalled();

    publish([]);
    mocks.recordSettlement.mockRejectedValueOnce(new RequestError("network"));
    await user.click(screen.getByRole("button", { name: "Salvar alterações" }));
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/Falta registrar o pagamento de R\$\s30,00\.$/));
    expect(mocks.save).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Salvar alterações" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(mocks.voidSettlement).toHaveBeenCalledOnce();
    expect(new Set(mocks.recordSettlement.mock.calls.map(([{ operationId }]) => operationId)).size).toBe(1);
  });

  it("asks about two guests at once", async () => {
    publish([paid("joao", me.id), paid("lu", me.id)]);
    const user = await saveWith({ joao: 3000, lu: 1000 });
    const dialog = await dialogNamed("João e Lu já pagaram mais que isso");
    expect(dialog.getByText(/^Com essa mudança João .* Devolva R\$\s20,00/)).toBeInTheDocument();
    expect(dialog.getByText(/^Com essa mudança Lu .* Devolva R\$\s40,00/)).toBeInTheDocument();

    await user.click(dialog.getByRole("button", { name: "Corrigir e salvar" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(mocks.recordSettlement.mock.calls.map(([{ from, amountCents }]) => [from.id, amountCents]))
      .toEqual([["joao", 3000], ["lu", 1000]]);
  });

  it("points to whoever has the money when it is not the viewer", async () => {
    publish([paid("joao", "caio"), paid("lu", me.id)]);
    await saveWith({ joao: 3000, lu: 1000 });
    const dialog = await dialogNamed("João já pagou mais que isso");

    expect(dialog.getByText(
      /^Com essa mudança João devia só R\$\s30,00, e já pagou R\$\s50,00 pra Caio\. Peça pra quem recebeu corrigir o pagamento antes\.$/,
    )).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Corrigir e salvar" })).toBeDisabled();
    expect(dialog.getByRole("button", { name: "Fechar" })).toBeEnabled();
  });
});
