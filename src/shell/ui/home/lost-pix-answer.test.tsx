import {
  ME_ID,
  OTHER_ID,
  bindServer,
  cleanupMutationRace,
  foldServer,
  resetMutationRace,
  sealPeerExpense,
  seedServer,
  setupMutationRaceKeys,
  startSession,
  uuid,
} from "@/test/encrypted-mutations-race-test-support";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { balancesOf } from "@/ledger/domain/group-balances";
import type * as PixKeysModule from "@/settlements/application/pix-keys";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { DashboardContent } from "./dashboard-content";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/app",
}));
vi.mock("@/settlements/application/pix-keys", async (importOriginal) => ({
  ...(await importOriginal<typeof PixKeysModule>()),
  openPixCode: async () => (cents: number) => `pix-${cents}`,
}));
const toastError = vi.hoisted(() => vi.fn());
vi.mock("react-hot-toast", () => ({
  default: Object.assign(vi.fn(), { error: toastError, success: vi.fn(), dismiss: vi.fn() }),
}));

const PATIENCE = { timeout: 15_000 };

const enabled = (name: RegExp, container: HTMLElement = document.body) =>
  waitFor(() => {
    const button = within(container).getByRole("button", { name });
    expect(button).toBeEnabled();
    return button;
  }, PATIENCE);

beforeAll(setupMutationRaceKeys);
beforeEach(async () => {
  await resetMutationRace();
  toastError.mockReset();
  vi.stubGlobal("navigator", {
    ...navigator,
    onLine: true,
    clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
  });
});
afterEach(cleanupMutationRace);

it("stores one half when Início asks again about a Pix whose answer was lost", async () => {
  const groupId = uuid(2, 1);
  const server = await seedServer({ groupId, expenseId: uuid(3, 1), memberIds: [OTHER_ID, ME_ID] });
  await sealPeerExpense({ server, expenseId: uuid(3, 2), totalCents: 4_904, authorId: OTHER_ID });
  await startSession(server);
  useAppStore.setState({ hydrated: true });

  const signal = Promise.withResolvers<void>();
  let lost = false;
  bindServer(server, {
    onRpc: async (fn) => {
      if (lost && fn === "get_group_ledger_metadata") await signal.promise;
    },
    onAnswer: (fn) => {
      if (fn !== "append_settlement" || lost) return;
      lost = true;
      throw new RequestError("network");
    },
  });
  render(<DashboardContent />);

  fireEvent.click(await enabled(/^Amigo, você deve R\$\s74,52/));
  fireEvent.click(await enabled(/^Pagar via Pix$/));
  fireEvent.click(await enabled(/^Metade R\$\s37,26$/));
  fireEvent.click(await enabled(/^Copiar Pix de R\$\s37,26$/));
  fireEvent.click(await enabled(/^Já paguei$/, screen.getByRole("dialog")));
  await waitFor(
    () =>
      expect(toastError).toHaveBeenCalledWith("Não deu para falar com o servidor. Tente de novo.", expect.anything()),
    PATIENCE,
  );
  expect(server.settlements.size).toBe(1);

  await enabled(/^Já paguei$/, screen.getByRole("dialog"));
  fireEvent.keyDown(document.body, { key: "Escape", code: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

  expect(await screen.findByText(/^Pagou R\$\s37,26 pra Amigo\?$/)).toBeInTheDocument();
  fireEvent.click(await enabled(/^Já paguei$/));
  fireEvent.click(await enabled(/^Já paguei$/, await screen.findByRole("dialog")));
  signal.resolve();

  expect(await screen.findByRole("dialog", { name: "Pagamento registrado" }, PATIENCE)).toBeInTheDocument();
  expect(server.settlements.size).toBe(1);
  expect(balancesOf(await foldServer(server))).toEqual([
    { kind: "user", participantId: ME_ID, netCents: -3726 },
    { kind: "user", participantId: OTHER_ID, netCents: 3726 },
  ]);
});
