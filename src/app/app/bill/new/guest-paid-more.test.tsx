import {
  ME_ID,
  awaitProjectionRefreshes,
  cleanupMutationRace,
  foldServer,
  resetMutationRace,
  seedServer,
  setupMutationRaceKeys,
  startSession,
  uuid,
  type Server,
} from "@/test/encrypted-mutations-race-test-support";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import toast from "react-hot-toast";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { setDraftOwner } from "@/expenses/application/draft-owner";
import { useDraftStore } from "@/expenses/application/draft-store";
import { createExpense } from "@/expenses/application/save-expense";
import "@/expenses/ui/wizard/type-step";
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

/** The boat costs R$ 100,00 for me and João, and he already paid me his half. */
async function boatPaidByJoao(): Promise<{ server: Server; joao: string }> {
  const server = await seedServer({ groupId: GROUP, expenseId: uuid(3, 339) });
  await startSession(server);
  useAppStore.setState({ bootstrapStatus: "ready" });
  await createExpense({
    groupId: GROUP,
    clientId: BILL,
    header: {
      occurredOn: "2026-12-19", title: "Barco", merchantName: null, expenseType: "single_amount",
      totalCents: 10_000, serviceFeeBasisPoints: 0, fixedFeeCents: 0, discountCents: 0,
    },
    payload: {
      items: [],
      itemAssignments: null,
      participants: [{ kind: "user", userId: ME_ID }, { kind: "guest", guestId: null, displayName: "João" }],
      shares: [5_000, 5_000],
      payers: [{ participantIndex: 0, amountCents: 10_000 }],
      splitMethod: "equal",
    },
  });
  await awaitProjectionRefreshes();
  const joao = useAppStore.getState().groups[GROUP].guests[0].id;
  await receiveFromGuest({ groupId: GROUP, guestId: joao, creditorId: ME_ID, amountCents: 5_000, allowOverpay: false });
  await awaitProjectionRefreshes();
  return { server, joao };
}

async function lowerTheBill(user: UserEvent) {
  render(<NewBillPage />);
  await user.click(await screen.findByRole("button", { name: /^Mudar Barco,/ }));
  const total = screen.getByRole("textbox", { name: "Valor total" });
  await user.clear(total);
  await user.type(total, "60");
  await user.click(screen.getByRole("button", { name: "Salvar alterações" }));
  return within(await screen.findByRole("alertdialog", { name: "João já pagou mais que isso" }));
}

const paymentsIn = async (server: Server) =>
  [...(await foldServer(server)).settlements.values()].map(({ amountCents, voided }) => [amountCents, voided]);

it("gives a guest back what a lowered bill no longer asks, and saves it with their payment corrected", async () => {
  const { server, joao } = await boatPaidByJoao();
  const user = userEvent.setup();
  const dialog = await lowerTheBill(user);
  expect(dialog.getByText(
    /^Com essa mudança João devia só R\$\s30,00, e já te pagou R\$\s50,00\. Devolva R\$\s20,00 e corrija o pagamento\.$/,
  )).toBeInTheDocument();

  await user.click(dialog.getByRole("button", { name: "Corrigir e salvar" }));
  await waitFor(() => expect(mocks.router.replace).toHaveBeenCalledWith(`/app/bill/${BILL}`), { timeout: 15_000 });
  await awaitProjectionRefreshes();

  expect(toast.error).not.toHaveBeenCalled();
  expect(await paymentsIn(server)).toEqual([[5_000, true], [3_000, false]]);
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
