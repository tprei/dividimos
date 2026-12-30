import {
  AT,
  ME_ID,
  OTHER_ID,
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
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import toast from "react-hot-toast";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { setDraftOwner } from "@/expenses/application/draft-owner";
import { useDraftStore } from "@/expenses/application/draft-store";
import { createExpense } from "@/expenses/application/save-expense";
import "@/expenses/ui/wizard/type-step";
import { readGroup } from "@/groups/application/read-group";
import type { ExpenseHeader, ExpensePayload } from "@/ledger/domain/expense-record";
import { balancesOf } from "@/ledger/domain/group-balances";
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
const FIRST_BILL = uuid(3, 339);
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

const guest = (displayName: string) => ({ kind: "guest" as const, guestId: null, displayName });

function moqueca(
  totalCents: number,
  fees: Pick<ExpenseHeader, "serviceFeeBasisPoints" | "fixedFeeCents">,
): ExpenseHeader {
  return {
    occurredOn: "2026-12-19",
    title: "Moqueca",
    merchantName: null,
    expenseType: "itemized",
    totalCents,
    discountCents: 0,
    ...fees,
  };
}

async function record(header: ExpenseHeader, payload: ExpensePayload) {
  const server = await seedServer({ groupId: GROUP, expenseId: FIRST_BILL });
  await startSession(server);
  useAppStore.setState({ bootstrapStatus: "ready" });
  await createExpense({ groupId: GROUP, clientId: BILL, header, payload });
  await awaitProjectionRefreshes();
  return server;
}

function claimOnServer(server: Server, claimedName: string) {
  const claimed = useAppStore.getState().groups[GROUP].guests.find(({ displayName }) => displayName === claimedName);
  if (claimed === undefined) throw new Error(`${claimedName} is not a guest of the recorded bill`);
  server.lastSeq += 1;
  server.eventSeq += 1;
  server.facts.push({
    kind: "guest_claim",
    seq: server.lastSeq,
    groupId: GROUP,
    guestId: claimed.id,
    userId: OTHER_ID,
    createdAt: AT,
  });
}

async function claim(server: Server, claimedName: string) {
  claimOnServer(server, claimedName);
  await readGroup(GROUP);
}

async function recordAndClaim(claimedName: string, header: ExpenseHeader, payload: ExpensePayload) {
  const server = await record(header, payload);
  await claim(server, claimedName);
  return server;
}

async function edit(change: (user: UserEvent) => Promise<void>) {
  vi.mocked(toast.error).mockClear();
  mocks.router.replace.mockClear();
  const user = userEvent.setup();
  const { unmount } = render(<NewBillPage />);
  await change(user);
  await user.click(screen.getByRole("button", { name: "Salvar alterações" }));
  await waitFor(
    () => expect(vi.mocked(toast.error).mock.calls.length + mocks.router.replace.mock.calls.length).toBeGreaterThan(0),
    { timeout: 15_000 },
  );
  expect(vi.mocked(toast.error).mock.calls).toEqual([]);
  expect(mocks.router.replace).toHaveBeenCalledWith(`/app/bill/${BILL}`);
  await awaitProjectionRefreshes();
  unmount();
}

async function putTheirAccountOnTheBill(user: UserEvent) {
  await user.click(await screen.findByRole("button", { name: /^Divide/ }));
  await user.click(screen.getByRole("button", { name: "Outra pessoa" }));
  await user.click(screen.getByRole("button", { name: "Adicionar Amigo" }));
}

async function rename(user: UserEvent) {
  await user.click(await screen.findByRole("button", { name: /^Mudar Moqueca,/ }));
  await user.type(screen.getByRole("textbox", { name: "Nome da conta" }), " da praia");
  await user.click(screen.getByRole("button", { name: "OK" }));
}

async function netsByName(server: Server) {
  const state = await foldServer(server);
  const names = new Map([[ME_ID, "Eu"], [OTHER_ID, "Amigo"], ...state.guestLabels]);
  return Object.fromEntries(
    balancesOf(state).map(({ participantId, netCents }) => [names.get(participantId), netCents]),
  );
}

it("saves the bill with the account of the second of three guests, who shared one dish and its service fee", async () => {
  const server = await recordAndClaim("Miguinho", moqueca(10_186, { serviceFeeBasisPoints: 1000, fixedFeeCents: 0 }), {
    items: [{ description: "Moqueca", quantityMilliunits: 1000, unitPriceCents: 9_260, totalPriceCents: 9_260 }],
    itemAssignments: [0, 1, 2, 3].map((participantIndex) => ({ itemIndex: 0, participantIndex, amountCents: 2_315 })),
    participants: [{ kind: "user", userId: ME_ID }, guest("Nando"), guest("Miguinho"), guest("Zuleica")],
    shares: [2_547, 2_547, 2_546, 2_546],
    payers: [{ participantIndex: 0, amountCents: 10_186 }],
  });
  const nets = { Eu: 12_639, Amigo: -7_546, Nando: -2_547, Zuleica: -2_546 };
  expect(await netsByName(server)).toEqual(nets);

  await edit(putTheirAccountOnTheBill);

  expect(server.expenses.get(BILL)?.versions.at(-1)).toMatchObject({
    versionNo: 2,
    participantUserIds: [ME_ID, OTHER_ID].sort(),
  });
  expect(await netsByName(server)).toEqual(nets);

  await edit(rename);

  expect(server.expenses.get(BILL)?.versions).toHaveLength(3);
  expect(useAppStore.getState().expenses[BILL].title).toBe("Moqueca da praia");
  expect(await netsByName(server)).toEqual(nets);
});

const facesIn = (list: string) =>
  within(screen.getByRole("list", { name: list })).getAllByRole("button", { name: /^(Amigo|Miguinho)/ });

const recordInHalves = () =>
  record(
    {
      occurredOn: "2026-12-19",
      title: "Moqueca",
      merchantName: null,
      expenseType: "single_amount",
      totalCents: 7_307,
      serviceFeeBasisPoints: 0,
      fixedFeeCents: 0,
      discountCents: 0,
    },
    {
      items: [],
      itemAssignments: null,
      participants: [{ kind: "user", userId: ME_ID }, guest("Miguinho")],
      shares: [3_654, 3_653],
      payers: [{ participantIndex: 0, amountCents: 7_307 }],
      splitMethod: "equal",
    },
  );

it("charges somebody once when they claim the guest after their account went on the bill", async () => {
  const server = await recordInHalves();

  await edit(async (user) => {
    await putTheirAccountOnTheBill(user);
    expect(facesIn("Quem consumiu")).toHaveLength(2);
    await act(() => claim(server, "Miguinho"));
    await waitFor(() => expect(facesIn("Quem consumiu")).toHaveLength(1));
  });

  expect(server.expenses.get(BILL)?.versions).toHaveLength(2);
  expect(await netsByName(server)).toEqual({ Eu: 8_653, Amigo: -8_653 });
});

it("charges somebody once when the claim happened between two visits to the edit", async () => {
  const server = await recordInHalves();
  const user = userEvent.setup();
  const { unmount } = render(<NewBillPage />);
  await putTheirAccountOnTheBill(user);
  unmount();
  await claim(server, "Miguinho");

  await edit(async (again) => {
    await again.click(await screen.findByRole("button", { name: "Manter rascunho" }));
    await again.click(await screen.findByRole("button", { name: /^Divide/ }));
    await waitFor(() => expect(facesIn("Quem consumiu")).toHaveLength(1));
  });

  expect(server.expenses.get(BILL)?.versions).toHaveLength(2);
  expect(await netsByName(server)).toEqual({ Eu: 8_653, Amigo: -8_653 });
});

it("does not save somebody twice when this phone has not heard of their claim", async () => {
  const server = await recordInHalves();

  await edit(async (user) => {
    await putTheirAccountOnTheBill(user);
    claimOnServer(server, "Miguinho");
    await user.click(screen.getByRole("button", { name: "Salvar alterações" }));
    await waitFor(() => expect(facesIn("Quem consumiu")).toHaveLength(1), { timeout: 15_000 });
    expect(toast.error).toHaveBeenCalledWith("Tem gente repetida nessa conta.");
    expect(server.expenses.get(BILL)?.versions).toHaveLength(1);
    vi.mocked(toast.error).mockClear();
  });

  expect(server.expenses.get(BILL)?.versions).toHaveLength(2);
  expect(await netsByName(server)).toEqual({ Eu: 8_653, Amigo: -8_653 });
});

it("does not send a failed save again as it was once somebody in it claimed the guest", async () => {
  const server = await recordInHalves();
  server.rejectIds.add(`edit:${BILL}:2`);

  await edit(async (user) => {
    await putTheirAccountOnTheBill(user);
    await user.click(screen.getByRole("button", { name: "Salvar alterações" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1), { timeout: 15_000 });
    await awaitProjectionRefreshes();
    claimOnServer(server, "Miguinho");
    await user.click(await screen.findByRole("button", { name: "Salvar alterações" }));
    await waitFor(() => expect(facesIn("Quem consumiu")).toHaveLength(1), { timeout: 15_000 });
    expect(toast.error).toHaveBeenLastCalledWith("Tem gente repetida nessa conta.");
    expect(server.expenses.get(BILL)?.versions).toHaveLength(1);
    vi.mocked(toast.error).mockClear();
  });

  expect(server.expenses.get(BILL)?.versions).toHaveLength(2);
  expect(await netsByName(server)).toEqual({ Eu: 8_653, Amigo: -8_653 });
});

it("charges somebody once for a dish that was divided before they claimed the guest", async () => {
  const server = await record(moqueca(7_307, { serviceFeeBasisPoints: 0, fixedFeeCents: 0 }), {
    items: [{ description: "Moqueca", quantityMilliunits: 1000, unitPriceCents: 7_307, totalPriceCents: 7_307 }],
    itemAssignments: [
      { itemIndex: 0, participantIndex: 0, amountCents: 3_654 },
      { itemIndex: 0, participantIndex: 1, amountCents: 3_653 },
    ],
    participants: [{ kind: "user", userId: ME_ID }, guest("Miguinho")],
    shares: [3_654, 3_653],
    payers: [{ participantIndex: 0, amountCents: 7_307 }],
  });

  await edit(async (user) => {
    await putTheirAccountOnTheBill(user);
    await user.click(screen.getByRole("button", { name: "Tudo igual pra todos" }));
    expect(facesIn("Quem participou")).toHaveLength(2);
    await act(() => claim(server, "Miguinho"));
    await waitFor(() => expect(facesIn("Quem participou")).toHaveLength(1));
  });

  expect(server.expenses.get(BILL)?.versions).toHaveLength(2);
  expect(await netsByName(server)).toEqual({ Eu: 8_653, Amigo: -8_653 });
});

it("keeps charging the delivery to someone without an item when the second guest's account goes on the bill", async () => {
  const server = await recordAndClaim("Miguinho", moqueca(8_446, { serviceFeeBasisPoints: 0, fixedFeeCents: 1_001 }), {
    items: [
      { description: "Moqueca", quantityMilliunits: 1000, unitPriceCents: 4_830, totalPriceCents: 4_830 },
      { description: "Pirão", quantityMilliunits: 1000, unitPriceCents: 2_615, totalPriceCents: 2_615 },
    ],
    itemAssignments: [
      { itemIndex: 0, participantIndex: 1, amountCents: 4_830 },
      { itemIndex: 1, participantIndex: 2, amountCents: 2_615 },
    ],
    participants: [{ kind: "user", userId: ME_ID }, guest("Nando"), guest("Miguinho")],
    shares: [334, 5_164, 2_948],
    payers: [{ participantIndex: 0, amountCents: 8_446 }],
  });
  const nets = { Eu: 13_112, Amigo: -7_948, Nando: -5_164 };
  expect(await netsByName(server)).toEqual(nets);

  await edit(putTheirAccountOnTheBill);

  expect(server.expenses.get(BILL)?.versions).toHaveLength(2);
  expect(await netsByName(server)).toEqual(nets);
});
