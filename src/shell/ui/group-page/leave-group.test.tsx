import {
  ME_ID,
  OTHER_ID,
  bindServer,
  cleanupMutationRace,
  resetMutationRace,
  sealPeerExpense,
  sealPeerSettlement,
  seedServer,
  setupMutationRaceKeys,
  startSession,
  uuid,
} from "@/test/encrypted-mutations-race-test-support";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import toast from "react-hot-toast";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadGroup } from "@/groups/application/load-group";
import { rpc } from "@/shared/backend/rpc";
import type { SealedGroupLedgerMetadata } from "@/groups/infrastructure/group-metadata-wire";
import { RequestError, type RequestErrorCode } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { GroupDetailContent } from "./group-detail-content";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("react-hot-toast", () => ({ default: { success: vi.fn(), error: vi.fn() } }));

const GROUP_ID = uuid(2, 1);
const PATIENCE = { timeout: 15_000 };
const UNAVAILABLE = "Esse grupo não está mais disponível";

type LeaveOutcome = "answered" | "answer_lost" | RequestErrorCode;

const house: {
  left: boolean;
  outcomes: LeaveOutcome[];
  lostReads: number;
  leaveRequests: number;
  answer: Promise<void>;
  invitedAgain: boolean;
  readsAnswered: number;
  readDelivery: Promise<void>;
} = {
  left: false,
  outcomes: [],
  lostReads: 0,
  leaveRequests: 0,
  answer: Promise.resolve(),
  invitedAgain: false,
  readsAnswered: 0,
  readDelivery: Promise.resolve(),
};

async function leaveOnServer(): Promise<unknown> {
  house.leaveRequests += 1;
  await house.answer;
  if (house.left) throw new RequestError("not_a_member");
  const outcome = house.outcomes.shift() ?? "answered";
  if (outcome !== "answered" && outcome !== "answer_lost") throw new RequestError(outcome);
  house.left = true;
  if (outcome === "answer_lost") throw new RequestError("network");
  return { groupId: GROUP_ID, ledgerVersion: 9, eventId: null };
}

function invitedAgain(metadata: SealedGroupLedgerMetadata): SealedGroupLedgerMetadata {
  return {
    ...metadata,
    members: metadata.members.map((member) =>
      member.userId === ME_ID ? { ...member, status: "invited", invitedBy: OTHER_ID, acceptedAt: null } : member,
    ),
  };
}

async function openRentGroup(): Promise<void> {
  const server = await seedServer({ groupId: GROUP_ID, expenseId: uuid(3, 1) });
  await sealPeerExpense({ server, expenseId: uuid(3, 2), totalCents: 204_413, authorId: ME_ID });
  await sealPeerSettlement({ server, settlementId: uuid(4, 1), amountCents: 107_206, authorId: OTHER_ID });
  await startSession(server);
  bindServer(server);
  const answer = vi.mocked(rpc).getMockImplementation();
  if (answer === undefined) throw new Error("the fake server is not bound");
  vi.mocked(rpc).mockImplementation(async (name, args, decode) => {
    if (name === "list_open_assignment_rooms") return [];
    if (name === "leave_group") return leaveOnServer();
    if (house.left && house.lostReads > 0) {
      house.lostReads -= 1;
      throw new RequestError("network");
    }
    if (house.left) throw new RequestError("not_a_member");
    const value = await answer(
      name,
      args,
      house.invitedAgain && name === "get_group_ledger_metadata"
        ? (raw) => decode(invitedAgain(raw as SealedGroupLedgerMetadata))
        : decode,
    );
    if (name === "get_group_ledger_metadata") {
      house.readsAnswered += 1;
      await house.readDelivery;
    }
    return value;
  });
  const { groups } = useAppStore.getState();
  const held = groups[GROUP_ID];
  useAppStore.setState({
    hydrated: true,
    groups: { ...groups, [GROUP_ID]: { ...held, group: { ...held.group, creatorId: OTHER_ID } } },
  });
  window.history.replaceState(null, "", `/app/groups/${GROUP_ID}?view=info`);
  render(<GroupDetailContent groupId={GROUP_ID} />);
}

async function confirmLeaving() {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Sair do grupo" }));
  const question = await screen.findByRole("alertdialog", { name: "Sair de Viagem?" });
  await user.click(within(question).getByRole("button", { name: "Sair do grupo" }));
  return user;
}

beforeAll(setupMutationRaceKeys);
beforeEach(async () => {
  await resetMutationRace();
  Object.assign(house, {
    left: false,
    outcomes: [],
    lostReads: 0,
    leaveRequests: 0,
    answer: Promise.resolve(),
    invitedAgain: false,
    readsAnswered: 0,
    readDelivery: Promise.resolve(),
  });
});
afterEach(() => {
  cleanupMutationRace();
  window.history.replaceState(null, "", "/");
});

describe("leaving a settled group from its profile", () => {
  it("keeps the question open with its wait until the server answers", async () => {
    const answer = Promise.withResolvers<void>();
    house.answer = answer.promise;
    await openRentGroup();

    await confirmLeaving();
    await waitFor(() => expect(house.leaveRequests).toBe(1), PATIENCE);

    expect(screen.queryByText(UNAVAILABLE)).not.toBeInTheDocument();
    expect(
      within(screen.getByRole("alertdialog", { name: "Sair de Viagem?" })).getByRole("button", { name: "Saindo…" }),
    ).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();

    answer.resolve();
    await waitFor(() => expect(toast.success).toHaveBeenCalledExactlyOnceWith("Você saiu do grupo."), PATIENCE);
    expect(router.replace).toHaveBeenCalledExactlyOnceWith("/app/groups");
    expect(useAppStore.getState().groups[GROUP_ID]).toBeUndefined();
  });

  it.each<[RequestErrorCode, string]>([
    ["network", "Não deu para falar com o servidor. Tente de novo."],
    ["departure_rate_limited", "Você saiu ou removeu pessoas de muitos grupos hoje. Tente mais tarde."],
  ])("says why the person is still in the group after %s, and leaves on the next tap", async (refused, message) => {
    house.outcomes = [refused];
    await openRentGroup();

    const user = await confirmLeaving();

    const question = await screen.findByRole("alertdialog", { name: "Sair de Viagem?" });
    expect(await within(question).findByRole("alert", {}, PATIENCE)).toHaveTextContent(message);
    expect(router.replace).not.toHaveBeenCalled();
    expect(useAppStore.getState().groups[GROUP_ID]).toBeDefined();

    await user.click(within(question).getByRole("button", { name: "Sair do grupo" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledExactlyOnceWith("Você saiu do grupo."), PATIENCE);
    expect(router.replace).toHaveBeenCalledExactlyOnceWith("/app/groups");
  });

  it("says the person left when the server took the request but its answer was lost", async () => {
    house.outcomes = ["answer_lost"];
    await openRentGroup();

    await confirmLeaving();

    await waitFor(() => expect(toast.success).toHaveBeenCalledExactlyOnceWith("Você saiu do grupo."), PATIENCE);
    expect(router.replace).toHaveBeenCalledExactlyOnceWith("/app/groups");
    expect(house.leaveRequests).toBe(1);
    expect(useAppStore.getState().groups[GROUP_ID]).toBeUndefined();
  });

  it("gives the question back when the request never gets an answer", async () => {
    house.answer = new Promise(() => undefined);
    await openRentGroup();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });

    await confirmLeaving();
    await waitFor(() => expect(house.leaveRequests).toBe(1), PATIENCE);
    await vi.advanceTimersByTimeAsync(15_000);

    const question = screen.getByRole("alertdialog", { name: "Sair de Viagem?" });
    expect(await within(question).findByRole("alert")).toHaveTextContent(
      "Não deu para falar com o servidor. Tente de novo.",
    );
    expect(within(question).getByRole("button", { name: "Cancelar" })).toBeEnabled();
    expect(useAppStore.getState().groups[GROUP_ID]).toBeDefined();
  });

  it("does not bring the group back when a read answered before the leave ends after it", async () => {
    const answer = Promise.withResolvers<void>();
    const delivery = Promise.withResolvers<void>();
    house.answer = answer.promise;
    await openRentGroup();
    await confirmLeaving();
    await waitFor(() => expect(house.leaveRequests).toBe(1), PATIENCE);

    house.readsAnswered = 0;
    house.readDelivery = delivery.promise;
    const lateRead = loadGroup(GROUP_ID).catch(() => undefined);
    await waitFor(() => expect(house.readsAnswered).toBe(1), PATIENCE);
    answer.resolve();
    await waitFor(() => expect(toast.success).toHaveBeenCalledExactlyOnceWith("Você saiu do grupo."), PATIENCE);
    delivery.resolve();
    await lateRead;

    expect(useAppStore.getState().groups[GROUP_ID]).toBeUndefined();
  });

  it("shows the new invite instead of leaving when the person was removed and invited again", async () => {
    house.outcomes = ["not_a_member"];
    await openRentGroup();
    house.invitedAgain = true;

    await confirmLeaving();

    expect(await screen.findByRole("button", { name: "Aceitar" }, PATIENCE)).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("says the person left on the second tap when the server took the first and then went quiet", async () => {
    house.outcomes = ["answer_lost"];
    house.lostReads = 2;
    await openRentGroup();

    const user = await confirmLeaving();
    const question = await screen.findByRole("alertdialog", { name: "Sair de Viagem?" });
    expect(await within(question).findByRole("alert", {}, PATIENCE)).toHaveTextContent(
      "Não deu para falar com o servidor. Tente de novo.",
    );
    await user.click(within(question).getByRole("button", { name: "Sair do grupo" }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledExactlyOnceWith("Você saiu do grupo."), PATIENCE);
    expect(router.replace).toHaveBeenCalledExactlyOnceWith("/app/groups");
    expect(useAppStore.getState().groups[GROUP_ID]).toBeUndefined();
  });
});
