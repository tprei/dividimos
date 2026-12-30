import {
  AT,
  ME_ID,
  OTHER_ID,
  SECOND_ID,
  bindServer,
  cleanupMutationRace,
  resetMutationRace,
  sealPeerExpense,
  sealPeerSettlement,
  seedServer,
  setupMutationRaceKeys,
  startSession,
  uuid,
  type Server,
} from "@/test/encrypted-mutations-race-test-support";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import toast from "react-hot-toast";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadGroup } from "@/groups/application/load-group";
import type { SealedGroupLedgerMetadata } from "@/groups/infrastructure/group-metadata-wire";
import { rotateGroupIfRequired } from "@/keys/application/rotate-group-key";
import type { Person } from "@/people/domain/person";
import { rpc } from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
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
const ROSANGELA: Person = {
  id: OTHER_ID,
  handle: "rosangela",
  name: "Rosângela Prates",
  avatarUrl: null,
  isBot: false,
};
const CAIO: Person = { id: SECOND_ID, handle: "caio", name: "Caio Veloso", avatarUrl: null, isBot: false };
const NETWORK_MESSAGE = "Não deu para falar com o servidor. Tente de novo.";

type Delivery = "answered" | "answer_lost" | "never_sent" | "never_answered";
type Viewer = "accepted" | "out" | "invited_again";

const group: { deliveries: Delivery[]; departed: boolean; viewer: Viewer; readsLost: boolean; requests: number } = {
  deliveries: [],
  departed: false,
  viewer: "accepted",
  readsLost: false,
  requests: 0,
};

function departOnServer(server: Server): void {
  group.departed = true;
  server.lastSeq += 1;
  server.eventSeq += 1;
  server.facts.push({
    kind: "membership",
    seq: server.lastSeq,
    groupId: GROUP_ID,
    userId: OTHER_ID,
    change: "departed",
    createdAt: AT,
  });
}

async function removeOnServer(server: Server): Promise<unknown> {
  group.requests += 1;
  const delivery = group.deliveries.shift() ?? "answered";
  if (delivery === "never_sent") throw new RequestError("network");
  if (delivery === "never_answered") return new Promise(() => undefined);
  if (group.departed || group.viewer !== "accepted") throw new RequestError("not_a_member");
  departOnServer(server);
  if (delivery === "answer_lost") throw new RequestError("network");
  return { groupId: GROUP_ID, ledgerVersion: server.lastSeq, eventId: null };
}

function asInvitedViewer(metadata: SealedGroupLedgerMetadata): SealedGroupLedgerMetadata {
  return {
    ...metadata,
    group: { ...metadata.group, ledgerVersion: 0 },
    members: metadata.members.map((member) =>
      member.userId === ME_ID
        ? { ...member, status: "invited", invitedBy: CAIO.id, acceptedAt: null }
        : { ...member, userId: CAIO.id, user: CAIO },
    ),
    lastEventId: 0,
    lastActivityAt: null,
    financialHistorySharedAt: null,
  };
}

function withRosangela(metadata: SealedGroupLedgerMetadata): SealedGroupLedgerMetadata {
  if (group.requests > 0 && group.viewer === "invited_again") return asInvitedViewer(metadata);
  const members = metadata.members.map((member) =>
    member.userId === OTHER_ID ? { ...member, user: ROSANGELA } : member,
  );
  if (!group.departed) return { ...metadata, members };
  return { ...metadata, members: members.filter(({ userId }) => userId !== OTHER_ID), formerMembers: [ROSANGELA] };
}

async function openSettledGroup(): Promise<Server> {
  const server = await seedServer({ groupId: GROUP_ID, expenseId: uuid(3, 1) });
  await sealPeerExpense({ server, expenseId: uuid(3, 2), totalCents: 618_775, authorId: uuid(1, 1) });
  await sealPeerSettlement({ server, settlementId: uuid(4, 1), amountCents: 314_387, authorId: OTHER_ID });
  await startSession(server);
  bindServer(server);
  const answer = vi.mocked(rpc).getMockImplementation();
  if (answer === undefined) throw new Error("the fake server is not bound");
  vi.mocked(rpc).mockImplementation(async (name, args, decode) => {
    if (name === "list_open_assignment_rooms") return [];
    if (name === "remove_member") return removeOnServer(server);
    if (group.requests > 0 && group.readsLost) throw new RequestError("network");
    if (group.requests > 0 && group.viewer === "out") throw new RequestError("not_a_member");
    return answer(
      name,
      args,
      name === "get_group_ledger_metadata" ? (raw) => decode(withRosangela(raw as SealedGroupLedgerMetadata)) : decode,
    );
  });
  await loadGroup(GROUP_ID);
  window.history.replaceState(null, "", `/app/groups/${GROUP_ID}?tab=membros`);
  render(<GroupDetailContent groupId={GROUP_ID} />);
  return server;
}

async function askToRemove(user: UserEvent) {
  await user.click(await screen.findByRole("button", { name: "Mais opções para Rosângela Prates" }));
  await user.click(await screen.findByRole("button", { name: "Remover do grupo" }));
  return screen.findByRole("alertdialog", { name: "Remover Rosângela Prates do grupo?" });
}

async function confirmRemoval() {
  const user = userEvent.setup();
  const question = await askToRemove(user);
  const remove = () => user.click(within(question).getByRole("button", { name: "Remover" }));
  await remove();
  return { question, remove };
}

async function expectRemoved() {
  await waitFor(() => expect(screen.queryByRole("button", { name: "Removendo…" })).not.toBeInTheDocument(), PATIENCE);
  expect(screen.queryByRole("alert")?.textContent).toBeUndefined();
  expect(toast.success).toHaveBeenCalledExactlyOnceWith("Membro removido");
  await waitFor(() => expect(screen.queryByText("@rosangela")).not.toBeInTheDocument(), PATIENCE);
  expect(screen.getByText("@eu")).toBeInTheDocument();
  expect(rotateGroupIfRequired).toHaveBeenCalledExactlyOnceWith(GROUP_ID);
}

beforeAll(setupMutationRaceKeys);
beforeEach(async () => {
  await resetMutationRace();
  Object.assign(group, { deliveries: [], departed: false, viewer: "accepted", readsLost: false, requests: 0 });
});
afterEach(() => {
  cleanupMutationRace();
  window.history.replaceState(null, "", "/");
});

describe("removing someone from the members list", () => {
  it("says the person was removed when the server took the request but its answer was lost", async () => {
    group.deliveries = ["answer_lost"];
    await openSettledGroup();

    await confirmRemoval();

    await expectRemoved();
    expect(group.requests).toBe(1);
  });

  it("says the person was removed on the second tap when the server took the first and then went quiet", async () => {
    group.deliveries = ["answer_lost"];
    group.readsLost = true;
    await openSettledGroup();

    const { question, remove } = await confirmRemoval();
    expect(await within(question).findByRole("alert", {}, PATIENCE)).toHaveTextContent(NETWORK_MESSAGE);
    group.readsLost = false;
    await remove();

    await expectRemoved();
    expect(group.requests).toBe(2);
  });

  it("takes the person off the list when they left the group just before", async () => {
    const server = await openSettledGroup();
    const user = userEvent.setup();
    const question = await askToRemove(user);
    departOnServer(server);

    await user.click(within(question).getByRole("button", { name: "Remover" }));

    await expectRemoved();
  });

  it("gives the question back when the request never gets an answer", async () => {
    group.deliveries = ["never_answered"];
    await openSettledGroup();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });

    const { question, remove } = await confirmRemoval();
    await waitFor(() => expect(group.requests).toBe(1), PATIENCE);
    await vi.advanceTimersByTimeAsync(15_000);

    expect(await within(question).findByRole("alert")).toHaveTextContent(NETWORK_MESSAGE);
    expect(toast.success).not.toHaveBeenCalled();
    await remove();
    await expectRemoved();
  });

  it("keeps the person when the request never reached the server, and removes them on the next tap", async () => {
    group.deliveries = ["never_sent"];
    await openSettledGroup();

    const { question, remove } = await confirmRemoval();
    expect(await within(question).findByRole("alert", {}, PATIENCE)).toHaveTextContent(NETWORK_MESSAGE);
    expect(toast.success).not.toHaveBeenCalled();
    expect(rotateGroupIfRequired).not.toHaveBeenCalled();
    expect(screen.getByText("@rosangela")).toBeInTheDocument();
    await remove();

    await expectRemoved();
  });

  it("does not claim a removal when it is the viewer who is no longer in the group", async () => {
    await openSettledGroup();
    group.viewer = "out";

    await confirmRemoval();

    expect(await screen.findByText("Você não faz parte desse grupo.", {}, PATIENCE)).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
    expect(rotateGroupIfRequired).not.toHaveBeenCalled();
  });

  it("shows the invite instead of claiming a removal when the viewer was taken out and invited again", async () => {
    await openSettledGroup();
    group.viewer = "invited_again";

    await confirmRemoval();

    expect(await screen.findByRole("button", { name: "Aceitar" }, PATIENCE)).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
    expect(rotateGroupIfRequired).not.toHaveBeenCalled();
  });
});
