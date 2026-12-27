import {
  ME_ID,
  OTHER_ID,
  awaitProjectionRefreshes,
  bindServer,
  cleanupMutationRace,
  foldServer,
  headerFor,
  resetMutationRace,
  seedServer,
  setupMutationRaceKeys,
  startSession,
  uuid,
} from "@/test/encrypted-mutations-race-test-support";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { createExpense } from "@/expenses/application/save-expense";
import { balancesOf } from "@/ledger/domain/group-balances";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { DashboardContent } from "./dashboard-content";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/app",
}));
const toastSuccess = vi.hoisted(() => vi.fn());
vi.mock("react-hot-toast", () => ({
  default: Object.assign(vi.fn(), { error: vi.fn(), success: toastSuccess, dismiss: vi.fn() }),
}));

const PATIENCE = { timeout: 15_000 };

const enabled = (name: RegExp) => waitFor(() => {
  const button = screen.getByRole("button", { name });
  expect(button).toBeEnabled();
  return button;
}, PATIENCE);

beforeAll(setupMutationRaceKeys);
beforeEach(async () => {
  await resetMutationRace();
  toastSuccess.mockReset();
  vi.stubGlobal("navigator", { ...navigator, onLine: true });
});
afterEach(cleanupMutationRace);

it("stores a guest's half once when its answer is lost and the next try finds the session expired", async () => {
  const groupId = uuid(2, 7);
  const server = await seedServer({ groupId, expenseId: uuid(3, 71), memberIds: [ME_ID, OTHER_ID] });
  await startSession(server);
  await createExpense({
    groupId,
    clientId: uuid(3, 72),
    header: headerFor(17_392),
    payload: {
      items: [],
      participants: [{ kind: "user", userId: ME_ID }, { kind: "guest", guestId: null, displayName: "Dona Nair" }],
      shares: [8_696, 8_696],
      payers: [{ participantIndex: 0, amountCents: 17_392 }],
      itemAssignments: null,
    },
  });
  await awaitProjectionRefreshes();
  useAppStore.setState({ hydrated: true });

  const signal = Promise.withResolvers<void>();
  let lost = false;
  let sessionExpired = false;
  bindServer(server, {
    onRpc: async (fn) => {
      if (lost && fn === "get_group_ledger_metadata") await signal.promise;
      if (sessionExpired && fn === "get_ledger_since") throw new RequestError("unauthenticated");
    },
    onAnswer: (fn) => {
      if (fn !== "append_settlement" || lost) return;
      lost = true;
      throw new RequestError("network");
    },
  });
  render(<DashboardContent />);

  fireEvent.click(await enabled(/^Dona Nair, te deve R\$\s86,96/));
  fireEvent.click(await enabled(/^Recebi do convidado$/));
  fireEvent.click(await enabled(/^Metade R\$\s43,48$/));
  fireEvent.click(await enabled(/^Registrar R\$\s43,48$/));
  expect(await screen.findByText("Não deu para falar com o servidor. Tente de novo.", {}, PATIENCE)).toBeInTheDocument();
  expect(server.settlements.size).toBe(1);

  sessionExpired = true;
  fireEvent.click(await enabled(/^Registrar R\$\s43,48$/));
  expect(await screen.findByText("Sua sessão expirou. É preciso entrar de novo.", {}, PATIENCE)).toBeInTheDocument();
  sessionExpired = false;

  fireEvent.click(await enabled(/^Registrar R\$\s43,48$/));
  await waitFor(() => expect(screen.queryByTestId("group-payment-sheet")).not.toBeInTheDocument(), PATIENCE);
  signal.resolve();

  expect(toastSuccess).toHaveBeenCalledExactlyOnceWith("Pagamento registrado");
  expect(server.settlements.size).toBe(1);
  const balances = balancesOf(await foldServer(server));
  expect(balances.map(({ kind, netCents }) => ({ kind, netCents }))).toEqual(expect.arrayContaining([
    { kind: "guest", netCents: -4_348 },
    { kind: "user", netCents: 9_348 },
    { kind: "user", netCents: -5_000 },
  ]));
});
