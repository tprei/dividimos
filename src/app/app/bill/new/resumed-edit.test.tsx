import {
  ME_ID,
  awaitProjectionRefreshes,
  bindServer,
  cleanupMutationRace,
  foldServer,
  resetMutationRace,
  setupMutationRaceKeys,
  type Server,
} from "@/test/encrypted-mutations-race-test-support";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import toast from "react-hot-toast";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { setDraftOwner } from "@/expenses/application/draft-owner";
import { useDraftStore } from "@/expenses/application/draft-store";
import { editExpense } from "@/expenses/application/save-expense";
import { readGroup } from "@/groups/application/read-group";
import "@/expenses/ui/wizard/type-step";
import { newEditIntent, newVoidIntent } from "@/ledger/application/write-intent";
import { receiveFromGuest } from "@/settlements/application/receive-from-guest";
import { voidSettlement } from "@/settlements/application/save-payment";
import { startNewSession } from "@/shared/backend/session";
import { RequestError } from "@/shared/kernel/request-error";
import { router } from "@/test/next-navigation";
import NewBillPage from "./page";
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

const SEND = "append_corrected_expense_version";

/** João paid R$ 50,00 of the boat, I lower it to R$ 60,00 and confirm, the write is cut off, and I leave. */
async function leaveAfterCutOffSave(cut: "the request" | "the answer") {
  const { server, joao } = await boatPaidByJoao();
  const user = userEvent.setup();
  const dialog = await lowerTheBill(user);
  let cutting = true;
  const cutOnce = (fn: string) => {
    if (fn !== SEND || !cutting) return;
    cutting = false;
    throw new RequestError("network");
  };
  bindServer(server, {
    actorId: ME_ID,
    ...(cut === "the request" ? { onRpc: cutOnce } : { onAnswer: cutOnce }),
  });
  await user.click(dialog.getByRole("button", { name: "Salvar" }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledOnce());
  await act(awaitProjectionRefreshes);
  screen.getByRole("button", { name: "Salvar alterações" });
  return { server, user, joao };
}

/** The wizard opened again on the draft kept on the device, with nothing of the last one left in memory. */
async function resume(server: Server, user: UserEvent) {
  cleanup();
  // A new session drops what the app held in memory about its writes, as a reload does.
  startNewSession();
  vi.mocked(toast.error).mockClear();
  const sends: string[] = [];
  bindServer(server, { actorId: ME_ID, onRpc: (fn) => void (fn.startsWith("append_") && sends.push(fn)) });
  render(<NewBillPage />);
  await user.click(await screen.findByRole("button", { name: "Manter rascunho" }));
  await screen.findByRole("button", { name: "Salvar alterações" });
  return sends;
}

const save = (user: UserEvent) => user.click(screen.getByRole("button", { name: "Salvar alterações" }));

/** The first save is still on its way when I leave, and lands as the save made after resuming is being sent. */
async function leaveWithSaveStillOnItsWay() {
  const { server } = await boatPaidByJoao();
  const user = userEvent.setup();
  const dialog = await lowerTheBill(user);
  const held = Promise.withResolvers<void>();
  const landed = Promise.withResolvers<void>();
  bindServer(server, {
    actorId: ME_ID,
    onRpc: (fn) => (fn === SEND ? held.promise : undefined),
    onAnswer: (fn) => void (fn === SEND && landed.resolve()),
  });
  await user.click(dialog.getByRole("button", { name: "Salvar" }));
  await waitFor(() => expect(useDraftStore.getState().expense?.sentEdit).toHaveLength(1));
  const sends = await resume(server, user);
  // The app the person left still shows the save it was sending, until the ledger is read again.
  await act(() => readGroup(GROUP));
  bindServer(server, {
    actorId: ME_ID,
    onRpc: async (fn) => {
      if (!fn.startsWith("append_")) return;
      sends.push(fn);
      held.resolve();
      await landed.promise;
    },
  });
  return { server, user, sends };
}

async function changeTotal(user: UserEvent, amount: string) {
  await user.click(screen.getByRole("button", { name: /^Mudar Barco,/ }));
  const total = screen.getByRole("textbox", { name: "Valor total" });
  await user.clear(total);
  await user.type(total, amount);
  await user.click(screen.getByRole("button", { name: "OK" }));
}

it("says the bill was already saved, and asks nothing, when only the answer was lost", async () => {
  const { server, user } = await leaveAfterCutOffSave("the answer");
  const sends = await resume(server, user);

  await save(user);

  await waitFor(() => expect(router.replace).toHaveBeenCalledWith(`/app/bill/${BILL}`));
  expect(toast).toHaveBeenCalledExactlyOnceWith("Essa conta já estava salva. Confira os valores.");
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(sends).toEqual([]);
  expect(await paymentsIn(server)).toEqual([
    [5_000, true],
    [3_000, false],
  ]);
  expect(server.expenses.get(BILL)?.versions).toHaveLength(2);
});

it("counts on the corrected payment when the draft changed after the save that landed", async () => {
  const { server, user } = await leaveAfterCutOffSave("the answer");
  await resume(server, user);

  await changeTotal(user, "40");
  await save(user);

  const dialog = within(await screen.findByRole("alertdialog", { name: /^João já pagou R\$\s30,00$/ }));
  expect(dialog.getByText("Você devolve").closest("div")).toHaveTextContent(/10,00/);
  await user.click(dialog.getByRole("button", { name: "Salvar" }));
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith(`/app/bill/${BILL}`), { timeout: 15_000 });
  await act(awaitProjectionRefreshes);
  expect(await paymentsIn(server)).toEqual([
    [5_000, true],
    [3_000, true],
    [2_000, false],
  ]);
  expect((await foldServer(server)).expenses.get(BILL)?.versions.map(({ valid }) => valid)).toEqual([true, true, true]);
});

it("asks the same question again when the save never arrived", async () => {
  const { server, user } = await leaveAfterCutOffSave("the request");
  await resume(server, user);

  await save(user);

  const dialog = within(await screen.findByRole("alertdialog", { name: /^João já pagou R\$\s50,00$/ }));
  expect(dialog.getByText("Você devolve").closest("div")).toHaveTextContent(/20,00/);
  expect(toast).not.toHaveBeenCalled();
  expect(server.expenses.get(BILL)?.versions).toHaveLength(1);
});

it("sends nothing when the draft changed while it was checking", async () => {
  const { server, user } = await leaveAfterCutOffSave("the request");
  const sends = await resume(server, user);
  const read = Promise.withResolvers<void>();
  bindServer(server, {
    actorId: ME_ID,
    onRpc: (fn) => {
      if (fn.startsWith("append_")) sends.push(fn);
      return fn === "get_ledger_since" ? read.promise : undefined;
    },
  });

  await save(user);
  act(() => useDraftStore.getState().updateExpense({ totalAmountInput: 4_000 }));
  await act(async () => read.resolve());

  await waitFor(() => expect(screen.getByRole("button", { name: "Salvar alterações" })).toBeEnabled());
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(sends).toEqual([]);
});

it("stays busy while it checks, asks nothing before the answer and sends nothing when the read fails", async () => {
  const { server, user } = await leaveAfterCutOffSave("the request");
  await resume(server, user);
  const read = Promise.withResolvers<void>();
  const calls: string[] = [];
  bindServer(server, {
    actorId: ME_ID,
    onRpc: (fn) => {
      calls.push(fn);
      return fn === "get_ledger_since" ? read.promise : undefined;
    },
  });

  await save(user);

  expect(screen.getByRole("button", { name: "Salvando…" })).toHaveAttribute("aria-busy", "true");
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  await act(async () => read.reject(new RequestError("network")));
  expect(toast.error).toHaveBeenCalledExactlyOnceWith("Não deu para falar com o servidor. Tente de novo.");
  expect(screen.getByRole("button", { name: "Salvar alterações" })).toBeEnabled();
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(calls.filter((fn) => fn.startsWith("append_"))).toEqual([]);
});

/** Another phone of mine saves a version of the boat, from the one given. */
async function saveElsewhere(server: Server, expectedVersionNo: number, totalCents: number, joao: string) {
  bindServer(server, { actorId: ME_ID });
  const { header, payload } = boat(
    totalCents,
    [
      { kind: "user", userId: ME_ID },
      { kind: "guest", guestId: joao, displayName: "João" },
    ],
    [totalCents / 2, totalCents / 2],
  );
  await editExpense(newEditIntent({ groupId: GROUP, expenseId: BILL, expectedVersionNo, header, payload }));
  await awaitProjectionRefreshes();
}

it("does not call the save done when another phone saved the same bill with other payments", async () => {
  const { server, user, joao } = await leaveAfterCutOffSave("the request");
  bindServer(server, { actorId: ME_ID });
  const [paymentId] = (await foldServer(server)).settlements.keys();
  await voidSettlement(newVoidIntent({ groupId: GROUP, settlementId: paymentId }));
  await receiveFromGuest({
    groupId: GROUP,
    guestId: joao,
    creditorId: ME_ID,
    amountCents: 2_000,
    allowOverpay: false,
  });
  await awaitProjectionRefreshes();
  await saveElsewhere(server, 1, 6_000, joao);
  const sends = await resume(server, user);

  await save(user);

  expect(await screen.findByText(/enquanto você editava$/)).toBeInTheDocument();
  expect(toast).not.toHaveBeenCalled();
  expect(router.replace).not.toHaveBeenCalled();
  expect(useDraftStore.getState().expense?.id).toBe(BILL);
  expect(sends).toEqual([]);
  expect(await paymentsIn(server)).toEqual([
    [5_000, true],
    [2_000, false],
  ]);
});

it("says the bill was already saved when somebody changed it after the save landed", async () => {
  const { server, user, joao } = await leaveAfterCutOffSave("the answer");
  await saveElsewhere(server, 2, 8_000, joao);
  const sends = await resume(server, user);

  await save(user);

  await waitFor(() => expect(router.replace).toHaveBeenCalledWith(`/app/bill/${BILL}`));
  expect(toast).toHaveBeenCalledExactlyOnceWith("Essa conta já estava salva. Confira os valores.");
  expect(useDraftStore.getState().expense).toBeNull();
  expect(sends).toEqual([]);
});

it("continues from the version that landed and shows the newer one when the draft changed", async () => {
  const { server, user, joao } = await leaveAfterCutOffSave("the answer");
  await saveElsewhere(server, 2, 8_000, joao);
  await resume(server, user);

  await changeTotal(user, "70");
  await save(user);

  expect(await screen.findByText(/enquanto você editava$/)).toBeInTheDocument();
  expect(useDraftStore.getState().expense?.recordedVersionNo).toBe(2);
  expect(server.expenses.get(BILL)?.versions).toHaveLength(3);
});

it("says the bill was already saved when the first save lands just before the one confirmed again", async () => {
  const { server, user, sends } = await leaveWithSaveStillOnItsWay();

  await save(user);
  const dialog = within(await screen.findByRole("alertdialog", { name: /^João já pagou R\$\s50,00$/ }));
  await user.click(dialog.getByRole("button", { name: "Salvar" }));

  await waitFor(() => expect(router.replace).toHaveBeenCalledWith(`/app/bill/${BILL}`));
  expect(toast).toHaveBeenCalledExactlyOnceWith("Essa conta já estava salva. Confira os valores.");
  expect(screen.queryByText(/enquanto você editava$/)).not.toBeInTheDocument();
  expect(useDraftStore.getState().expense).toBeNull();
  expect(sends).toEqual([SEND]);
  expect(await paymentsIn(server)).toEqual([
    [5_000, true],
    [3_000, false],
  ]);
  expect(server.expenses.get(BILL)?.versions).toHaveLength(2);
});

it("continues from the first save when it lands late and the draft had changed", async () => {
  const { server, user } = await leaveWithSaveStillOnItsWay();

  await changeTotal(user, "40");
  await save(user);
  const first = within(await screen.findByRole("alertdialog", { name: /^João já pagou R\$\s50,00$/ }));
  await user.click(first.getByRole("button", { name: "Salvar" }));

  const again = within(await screen.findByRole("alertdialog", { name: /^João já pagou R\$\s30,00$/ }));
  expect(again.getByText("Você devolve").closest("div")).toHaveTextContent(/10,00/);
  expect(screen.queryByText(/enquanto você editava$/)).not.toBeInTheDocument();
  await user.click(again.getByRole("button", { name: "Salvar" }));
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith(`/app/bill/${BILL}`), { timeout: 15_000 });
  await act(awaitProjectionRefreshes);
  expect(await paymentsIn(server)).toEqual([
    [5_000, true],
    [3_000, true],
    [2_000, false],
  ]);
  expect((await foldServer(server)).expenses.get(BILL)?.versions.map(({ valid }) => valid)).toEqual([true, true, true]);
});

const leaveWays = {
  "the person leaves and keeps the draft": async (user: UserEvent) => {
    await user.click(screen.getByRole("button", { name: "Fechar" }));
    await user.click(screen.getByRole("button", { name: "Sair e guardar" }));
  },
  "the page goes away": async () => cleanup(),
};

it.each([
  ["the person leaves and keeps the draft", "the request"],
  ["the person leaves and keeps the draft", "the answer"],
  ["the page goes away", "the request"],
  ["the page goes away", "the answer"],
] as const)("does nothing more once %s during the check, after %s was lost", async (way, cut) => {
  const { server, user } = await leaveAfterCutOffSave(cut);
  const sends = await resume(server, user);
  const read = Promise.withResolvers<void>();
  bindServer(server, {
    actorId: ME_ID,
    onRpc: (fn) => {
      if (fn.startsWith("append_")) sends.push(fn);
      return fn === "get_ledger_since" ? read.promise : undefined;
    },
  });
  await save(user);
  await leaveWays[way](user);
  const left = useDraftStore.getState().expense;

  await act(async () => read.resolve());
  const { promise: settled, resolve: settle } = Promise.withResolvers<void>();
  setTimeout(settle, 300);
  await act(() => settled);

  expect(sends).toEqual([]);
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(toast).not.toHaveBeenCalled();
  expect(toast.error).not.toHaveBeenCalled();
  expect(router.replace).not.toHaveBeenCalled();
  expect(useDraftStore.getState().expense).toBe(left);
});
