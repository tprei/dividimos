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
import { createExpense, editExpense } from "@/expenses/application/save-expense";
import { newEditIntent } from "@/ledger/application/write-intent";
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

const enabled = (name: RegExp) =>
  waitFor(() => {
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
      participants: [
        { kind: "user", userId: ME_ID },
        { kind: "guest", guestId: null, displayName: "Dona Nair" },
      ],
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
  expect(
    await screen.findByText("Não deu para falar com o servidor. Tente de novo.", {}, PATIENCE),
  ).toBeInTheDocument();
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
  expect(balances.map(({ kind, netCents }) => ({ kind, netCents }))).toEqual(
    expect.arrayContaining([
      { kind: "guest", netCents: -4_348 },
      { kind: "user", netCents: 9_348 },
      { kind: "user", netCents: -5_000 },
    ]),
  );
});

it("records what the guest owes now when an earlier receipt never arrived and the bill got cheaper since", async () => {
  const groupId = uuid(2, 18);
  const bill = uuid(3, 932);
  const server = await seedServer({ groupId, expenseId: uuid(3, 973), memberIds: [ME_ID, OTHER_ID] });
  await startSession(server);
  await createExpense({
    groupId,
    clientId: bill,
    header: headerFor(18_932),
    payload: {
      items: [],
      participants: [
        { kind: "user", userId: ME_ID },
        { kind: "guest", guestId: null, displayName: "Seu Valdir" },
      ],
      shares: [9_466, 9_466],
      payers: [{ participantIndex: 0, amountCents: 18_932 }],
      itemAssignments: null,
    },
  });
  await awaitProjectionRefreshes();
  useAppStore.setState({ hydrated: true });

  let offline = true;
  bindServer(server, {
    onRpc: (fn) => {
      if (offline && fn === "append_settlement") throw new RequestError("network");
    },
  });
  render(<DashboardContent />);

  fireEvent.click(await enabled(/^Seu Valdir, te deve R\$\s94,66/));
  fireEvent.click(await enabled(/^Recebi do convidado$/));
  fireEvent.click(await enabled(/^Registrar R\$\s94,66$/));
  expect(
    await screen.findByText("Não deu para falar com o servidor. Tente de novo.", {}, PATIENCE),
  ).toBeInTheDocument();
  fireEvent.click(await enabled(/^Fechar diálogo$/));
  await waitFor(() => expect(screen.queryByTestId("group-payment-sheet")).not.toBeInTheDocument(), PATIENCE);
  offline = false;
  await awaitProjectionRefreshes();
  expect(server.settlements.size).toBe(0);

  const [valdir] = useAppStore.getState().groups[groupId].guests;
  await editExpense(
    newEditIntent({
      groupId,
      expenseId: bill,
      expectedVersionNo: 1,
      header: headerFor(15_178),
      payload: {
        items: [],
        participants: [
          { kind: "user", userId: ME_ID },
          { kind: "guest", guestId: valdir.id, displayName: "Seu Valdir" },
        ],
        shares: [7_589, 7_589],
        payers: [{ participantIndex: 0, amountCents: 15_178 }],
        itemAssignments: null,
      },
    }),
  );
  await awaitProjectionRefreshes();

  fireEvent.click(await enabled(/^Seu Valdir, te deve R\$\s75,89/));
  fireEvent.click(await enabled(/^Recebi do convidado$/));
  fireEvent.click(await enabled(/^Registrar R\$\s75,89$/));
  await waitFor(() => expect(toastSuccess).toHaveBeenCalledExactlyOnceWith("Pagamento registrado"), PATIENCE);

  expect(server.settlements.size).toBe(1);
  const balances = balancesOf(await foldServer(server));
  expect(balances.map(({ participantId, netCents }) => [participantId, netCents]).sort()).toEqual(
    [
      [ME_ID, 5_000],
      [OTHER_ID, -5_000],
    ].sort(),
  );
});
