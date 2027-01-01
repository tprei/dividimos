import {
  AT,
  ME_ID,
  OTHER_ID,
  awaitProjectionRefreshes,
  cleanupMutationRace,
  foldServer,
  resetMutationRace,
  sealPeerSettlement,
  seedServer,
  setupMutationRaceKeys,
  startSession,
  uuid,
  type Server,
} from "@/test/encrypted-mutations-race-test-support";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import toast from "react-hot-toast";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { setDraftOwner } from "@/expenses/application/draft-owner";
import { useDraftStore } from "@/expenses/application/draft-store";
import { createExpense, editExpense } from "@/expenses/application/save-expense";
import "@/expenses/ui/wizard/type-step";
import { loadGroup } from "@/groups/application/load-group";
import { newEditIntent } from "@/ledger/application/write-intent";
import type { ParticipantRef } from "@/ledger/domain/expense-record";
import { balancesOf } from "@/ledger/domain/group-balances";
import { receiveFromGuest } from "@/settlements/application/receive-from-guest";
import { useAppStore } from "@/store/app-store";
import NewBillPage from "./page";

const mocks = vi.hoisted(() => ({
  search: new URLSearchParams(),
  router: { push: vi.fn(), replace: vi.fn() },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => mocks.router,
  useSearchParams: () => mocks.search,
}));
vi.mock("react-hot-toast", () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const GROUP = uuid(2, 254);
const BILL = uuid(3, 497);

beforeAll(setupMutationRaceKeys);
beforeEach(async () => {
  await resetMutationRace();
  localStorage.clear();
  useDraftStore.getState().reset();
  setDraftOwner(ME_ID);
  mocks.search = new URLSearchParams(`edit=${BILL}`);
});
afterEach(cleanupMutationRace);

/** I paid for the boat, split evenly between me and the guests, and João already paid me his part. */
async function boatPaidByJoao(totalCents = 10_000, guestNames = ["João"], paidCents?: number) {
  const participants: ParticipantRef[] = [
    { kind: "user", userId: ME_ID },
    ...guestNames.map((displayName) => ({ kind: "guest" as const, guestId: null, displayName })),
  ];
  const share = totalCents / participants.length;
  const server = await seedServer({ groupId: GROUP, expenseId: uuid(3, 339) });
  await startSession(server);
  useAppStore.setState({ bootstrapStatus: "ready" });
  await createExpense({
    groupId: GROUP,
    clientId: BILL,
    ...boat(
      totalCents,
      participants,
      participants.map(() => share),
    ),
  });
  await awaitProjectionRefreshes();
  const { guests } = useAppStore.getState().groups[GROUP];
  const idOf = (name: string) => guests.find(({ displayName }) => displayName === name)?.id ?? "";
  const joao = idOf("João");
  await receiveFromGuest({
    groupId: GROUP,
    guestId: joao,
    creditorId: ME_ID,
    amountCents: paidCents ?? share,
    allowOverpay: false,
  });
  await awaitProjectionRefreshes();
  return { server, joao, idOf };
}

const boat = (totalCents: number, participants: ParticipantRef[], shares: number[]) => ({
  header: {
    occurredOn: "2026-12-19",
    title: "Barco",
    merchantName: null,
    expenseType: "single_amount" as const,
    totalCents,
    serviceFeeBasisPoints: 0,
    fixedFeeCents: 0,
    discountCents: 0,
  },
  payload: {
    items: [],
    itemAssignments: null,
    participants,
    shares,
    payers: [{ participantIndex: 0, amountCents: totalCents }],
    splitMethod: "equal" as const,
  },
});

interface Lowered {
  title?: RegExp;
  total?: string;
  /** A member who joins the bill in the same edit. */
  adding?: string;
}

async function lowerTheBill(
  user: UserEvent,
  { title = /^João já pagou R\$\s50,00$/, total = "60", adding }: Lowered = {},
) {
  render(<NewBillPage />);
  await user.click(await screen.findByRole("button", { name: /^Mudar Barco,/ }));
  const field = screen.getByRole("textbox", { name: "Valor total" });
  await user.clear(field);
  await user.type(field, total);
  if (adding) {
    await user.click(screen.getByRole("button", { name: /^Divide/ }));
    await user.click(await screen.findByRole("button", { name: "Outra pessoa" }));
    await user.click(await screen.findByRole("button", { name: `Adicionar ${adding}` }));
  }
  await user.click(screen.getByRole("button", { name: "Salvar alterações" }));
  return within(await screen.findByRole("alertdialog", { name: title }));
}

/** Somebody in the group takes the guest's place by account, and this phone hears about it. */
async function claim(server: Server, guestId: string, userId: string) {
  server.lastSeq += 1;
  server.facts.push({ kind: "guest_claim", seq: server.lastSeq, groupId: GROUP, guestId, userId, createdAt: AT });
  await act(() => loadGroup(GROUP));
}

const paymentsIn = async (server: Server) =>
  [...(await foldServer(server)).settlements.values()].map(({ amountCents, voided }) => [amountCents, voided]);

it("gives a guest back what a lowered bill no longer asks, and saves it with their payment corrected", async () => {
  const { server, joao } = await boatPaidByJoao();
  const user = userEvent.setup();
  const dialog = await lowerTheBill(user);
  expect(dialog.getByText("Você devolve").closest("div")).toHaveTextContent(/20,00/);

  await user.click(dialog.getByRole("button", { name: "Salvar" }));
  await waitFor(() => expect(mocks.router.replace).toHaveBeenCalledWith(`/app/bill/${BILL}`), { timeout: 15_000 });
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
  expect(mocks.router.replace).not.toHaveBeenCalled();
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
  await waitFor(() => expect(mocks.router.replace).toHaveBeenCalledWith(`/app/bill/${BILL}`), { timeout: 15_000 });
  await awaitProjectionRefreshes();
  expect(await paymentsIn(server)).toEqual([
    [4_000, true],
    [2_000, false],
  ]);
  const state = await foldServer(server);
  expect(state.expenses.get(BILL)?.current?.money?.shares).toEqual([2_000, 2_000, 2_000]);
  expect(balancesOf(state).find(({ participantId }) => participantId === joao)?.netCents ?? 0).toBe(0);
});

it("corrects no payment, and shows the other version, when the bill was saved on another phone meanwhile", async () => {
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
  expect(dialog.getByText("Amigo devolve").closest("div")).toHaveTextContent(/15,00/);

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
  await user.click(dialog.getByRole("button", { name: "Corrigir minha parte" }));

  expect(await screen.findByText(/^Esta conta mudou enquanto você editava$/)).toBeInTheDocument();
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(await paymentsIn(server)).toEqual([
    [2_500, false],
    [2_500, false],
  ]);
  expect(server.expenses.get(BILL)?.versions).toHaveLength(2);
});
