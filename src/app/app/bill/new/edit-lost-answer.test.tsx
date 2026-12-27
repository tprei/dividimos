import {
  ME_ID,
  OTHER_ID,
  awaitProjectionRefreshes,
  bindServer,
  cleanupMutationRace,
  resetMutationRace,
  seedServer,
  setupMutationRaceKeys,
  startSession,
  uuid,
} from "@/test/encrypted-mutations-race-test-support";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import toast from "react-hot-toast";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { setDraftOwner } from "@/expenses/application/draft-owner";
import { useDraftStore } from "@/expenses/application/draft-store";
import "@/expenses/ui/wizard/type-step";
import { RequestError } from "@/shared/kernel/request-error";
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

const GROUP = uuid(2, 57);
const BILL = uuid(3, 57);

beforeAll(setupMutationRaceKeys);
beforeEach(async () => {
  await resetMutationRace();
  localStorage.clear();
  useDraftStore.getState().reset();
  setDraftOwner(ME_ID);
  mocks.search = new URLSearchParams(`edit=${BILL}`);
});
afterEach(cleanupMutationRace);

async function changeTotal(user: UserEvent, amount: string) {
  await user.click(await screen.findByRole("button", { name: /^Mudar Conta 10000,/ }));
  const total = screen.getByRole("textbox", { name: "Valor total" });
  await user.clear(total);
  await user.type(total, amount);
  await user.click(screen.getByRole("button", { name: "OK" }));
}

const save = (user: UserEvent) => user.click(screen.getByRole("button", { name: "Salvar alterações" }));

it("stores the total corrected after a save whose answer was lost, instead of blaming the person for it", async () => {
  const server = await seedServer({ groupId: GROUP, expenseId: BILL });
  await startSession(server);
  useAppStore.setState({ bootstrapStatus: "ready" });
  const user = userEvent.setup();
  render(<NewBillPage />);

  await changeTotal(user, "234,18");
  let losing = true;
  bindServer(server, {
    actorId: ME_ID,
    onAnswer: (fn) => {
      if (fn !== "append_expense_version" || !losing) return;
      losing = false;
      throw new RequestError("network");
    },
  });
  await save(user);
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Não deu para falar com o servidor. Tente de novo."));
  await awaitProjectionRefreshes();
  expect(server.expenses.get(BILL)?.versions).toHaveLength(2);

  await changeTotal(user, "213,48");
  await save(user);

  await waitFor(() => expect(mocks.router.replace).toHaveBeenCalledWith(`/app/bill/${BILL}`));
  expect(screen.queryByText(/enquanto você editava/)).not.toBeInTheDocument();
  await awaitProjectionRefreshes();
  expect(server.expenses.get(BILL)?.versions).toHaveLength(3);
  expect(useAppStore.getState().expenses[BILL]).toMatchObject({ versionNo: 3, totalCents: 21_348 });
  expect(useAppStore.getState().groups[GROUP].balances).toEqual([
    { kind: "user", participantId: ME_ID, netCents: 10_674 },
    { kind: "user", participantId: OTHER_ID, netCents: -10_674 },
  ]);
});
