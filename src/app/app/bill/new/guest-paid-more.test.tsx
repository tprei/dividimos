import {
  AT,
  ME_ID,
  OTHER_ID,
  awaitProjectionRefreshes,
  cleanupMutationRace,
  foldServer,
  resetMutationRace,
  sealPeerSettlement,
  setupMutationRaceKeys,
  uuid,
  type Server,
} from "@/test/encrypted-mutations-race-test-support";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import toast from "react-hot-toast";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { setDraftOwner } from "@/expenses/application/draft-owner";
import { useDraftStore } from "@/expenses/application/draft-store";
import { editExpense } from "@/expenses/application/save-expense";
import "@/expenses/ui/wizard/type-step";
import { loadGroup } from "@/groups/application/load-group";
import { newEditIntent } from "@/ledger/application/write-intent";
import type { ParticipantRef } from "@/ledger/domain/expense-record";
import { balancesOf } from "@/ledger/domain/group-balances";
import { isRefundBill } from "@/ledger/domain/refund-bill";
import { rpc } from "@/shared/backend/rpc";
import { router } from "@/test/next-navigation";
import { BILL, GROUP, boat, boatPaidByJoao, lowerTheBill, paymentsIn } from "@/test/paid-boat";
vi.mock("react-hot-toast");

beforeAll(setupMutationRaceKeys);
beforeEach(async () => {
  await resetMutationRace();
  localStorage.clear();
  useDraftStore.getState().reset();
  setDraftOwner(ME_ID);
  window.history.replaceState(null, "", `?edit=${BILL}`);
});
afterEach(cleanupMutationRace);

/** Somebody in the group takes the guest's place by account, and this phone hears about it. */
async function claim(server: Server, guestId: string, userId: string) {
  server.lastSeq += 1;
  server.facts.push({ kind: "guest_claim", seq: server.lastSeq, groupId: GROUP, guestId, userId, createdAt: AT });
  await act(() => loadGroup(GROUP));
}

it("gives a guest back what a lowered bill no longer asks, and saves it with their payment corrected", async () => {
  const { server, joao } = await boatPaidByJoao();
  const user = userEvent.setup();
  const dialog = await lowerTheBill(user);
  expect(dialog.getByText("Você devolve").closest("div")).toHaveTextContent(/20,00/);

  await user.click(dialog.getByRole("button", { name: "Salvar" }));
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith(`/app/bill/${BILL}`), { timeout: 15_000 });
  await awaitProjectionRefreshes();

  expect(toast.error).not.toHaveBeenCalled();
  expect(await paymentsIn(server)).toEqual([
    [5_000, true],
    [3_000, false],
  ]);
  const state = await foldServer(server);
  expect(state.expenses.get(BILL)?.versions.map(({ valid }) => valid)).toEqual([true, true]);
  expect(balancesOf(state).find(({ participantId }) => participantId === joao)?.netCents ?? 0).toBe(0);
});

it("leaves the bill and the payment as they were when the answer is no", async () => {
  const { server } = await boatPaidByJoao();
  const user = userEvent.setup();
  const dialog = await lowerTheBill(user);

  await user.click(dialog.getByRole("button", { name: "Cancelar" }));

  await waitFor(() => expect(screen.getByRole("button", { name: "Salvar alterações" })).toBeEnabled());
  expect(toast.error).not.toHaveBeenCalled();
  expect(router.replace).not.toHaveBeenCalled();
  expect(await paymentsIn(server)).toEqual([[5_000, false]]);
  expect(server.expenses.get(BILL)?.versions).toHaveLength(1);
});

it("asks again, and writes nothing, when a claim changes the bill behind the question", async () => {
  const { server, joao, idOf } = await boatPaidByJoao(12_000, ["João", "Lu"]);
  const user = userEvent.setup();
  const dialog = await lowerTheBill(user, { title: /^João já pagou R\$\s40,00$/, adding: "Amigo" });
  expect(dialog.getByText("Você devolve").closest("div")).toHaveTextContent(/25,00/);

  // Lu is the member I just added, so the R$ 60,00 are for three people, R$ 20,00 each.
  await claim(server, idOf("Lu"), OTHER_ID);
  await user.click(dialog.getByRole("button", { name: "Salvar" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("As contas mudaram agora. Confira de novo.");
  expect(server.expenses.get(BILL)?.versions).toHaveLength(1);
  expect(await paymentsIn(server)).toEqual([[4_000, false]]);

  expect(dialog.getByText("Você devolve").closest("div")).toHaveTextContent(/20,00/);
  await user.click(dialog.getByRole("button", { name: "Salvar" }));
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith(`/app/bill/${BILL}`), { timeout: 15_000 });
  await awaitProjectionRefreshes();
  expect(await paymentsIn(server)).toEqual([
    [4_000, true],
    [2_000, false],
  ]);
  const state = await foldServer(server);
  expect(state.expenses.get(BILL)?.current?.money?.shares).toEqual([2_000, 2_000, 2_000]);
  expect(balancesOf(state).find(({ participantId }) => participantId === joao)?.netCents ?? 0).toBe(0);
});

/** João paid R$ 25,00 of his R$ 50,00 to me and R$ 25,00 to Amigo, and I am about to lower the boat to R$ 20,00. */
async function joaoPaidBoth() {
  const { server, joao } = await boatPaidByJoao(10_000, ["João"], 2_500);
  await sealPeerSettlement({
    server,
    settlementId: uuid(4, 340),
    amountCents: 2_500,
    authorId: OTHER_ID,
    guestId: joao,
  });
  await act(() => loadGroup(GROUP));
  const user = userEvent.setup();
  const dialog = await lowerTheBill(user, { total: "20" });
  expect(dialog.getByText("Você devolve").closest("div")).toHaveTextContent(/40,00/);
  return { server, joao, user, dialog };
}

const refundRequests = () =>
  vi
    .mocked(rpc)
    .mock.calls.filter(([name]) => name === "append_refunded_expense_version")
    .map(([, args]) => args);

it("gives back what somebody else received on a bill of its own, and resends it all when the request is lost", async () => {
  const { server, joao, user, dialog } = await joaoPaidBoth();
  server.rejectIds.add(`append_refunded_expense_version:${BILL}`);

  await user.click(dialog.getByRole("button", { name: "Salvar" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(), { timeout: 15_000 });
  expect(server.expenses.size).toBe(2);
  await user.click(screen.getByRole("button", { name: "Salvar alterações" }));
  const again = within(await screen.findByRole("alertdialog", { name: /^João já pagou/ }));
  await user.click(again.getByRole("button", { name: "Salvar" }));
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith(`/app/bill/${BILL}`), { timeout: 15_000 });
  await awaitProjectionRefreshes();

  const [first, second, ...more] = refundRequests();
  expect(second).toEqual(first);
  expect(more).toEqual([]);
  expect(await paymentsIn(server)).toEqual([
    [2_500, true],
    [2_500, false],
  ]);
  const state = await foldServer(server);
  expect([...state.expenses.keys()].filter(isRefundBill)).toHaveLength(1);
  expect(balancesOf(state).find(({ participantId }) => participantId === joao)?.netCents ?? 0).toBe(0);
});

it("writes nothing, and shows the other version, when the bill was saved on another phone meanwhile", async () => {
  const { server, joao, user, dialog } = await joaoPaidBoth();

  const people: ParticipantRef[] = [
    { kind: "user", userId: ME_ID },
    { kind: "guest", guestId: joao, displayName: "João" },
  ];
  const other = boat(11_000, people, [5_500, 5_500]);
  await act(async () => {
    await editExpense(
      newEditIntent({ groupId: GROUP, expenseId: BILL, expectedVersionNo: 1, ...other, corrections: null }),
    );
    await awaitProjectionRefreshes();
  });
  await user.click(dialog.getByRole("button", { name: "Salvar" }));

  expect(await screen.findByText(/^Eu alterou esta conta enquanto você editava$/)).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  expect(refundRequests()).toEqual([]);
  expect(await paymentsIn(server)).toEqual([
    [2_500, false],
    [2_500, false],
  ]);
  expect(server.expenses.get(BILL)?.versions).toHaveLength(2);
});
