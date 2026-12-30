import {
  AT,
  ME_ID,
  OTHER_ID,
  SECOND_ID,
  bindServer,
  cleanupMutationRace,
  resetMutationRace,
  sealPeerExpense,
  seedServer,
  setupMutationRaceKeys,
  startSession,
  uuid,
  type Server,
} from "@/test/encrypted-mutations-race-test-support";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { handleLedgerBroadcast } from "@/account/application/live-broadcasts";
import { loadGroup } from "@/groups/application/load-group";
import type { SealedGroupLedgerMetadata } from "@/groups/infrastructure/group-metadata-wire";
import type { Person } from "@/people/domain/person";
import { rpc } from "@/shared/backend/rpc";
import { useAppStore } from "@/store/app-store";
import { GroupDetailContent } from "./group-detail-content";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const GROUP = uuid(2, 275);
const PATIENCE = { timeout: 15_000 };
const IVO: Person = { id: SECOND_ID, handle: "ivo.sampaio", name: "Ivo Sampaio", avatarUrl: null, isBot: false };

let declined = false;

function ivoMoves(server: Server, change: "invited" | "departed"): void {
  server.lastSeq += 1;
  server.facts.push({
    kind: "membership",
    seq: server.lastSeq,
    groupId: GROUP,
    userId: SECOND_ID,
    change,
    createdAt: AT,
  });
}

function withIvo(metadata: SealedGroupLedgerMetadata): SealedGroupLedgerMetadata {
  const group = { ...metadata.group, creatorId: OTHER_ID };
  if (declined) return { ...metadata, group, formerMembers: [IVO] };
  return {
    ...metadata,
    group,
    members: [
      ...metadata.members,
      { groupId: GROUP, userId: SECOND_ID, status: "invited", invitedBy: OTHER_ID, acceptedAt: null, user: IVO },
    ],
  };
}

async function openHouseWithPendingInvite(): Promise<Server> {
  const server = await seedServer({ groupId: GROUP, expenseId: uuid(3, 830) });
  ivoMoves(server, "invited");
  await sealPeerExpense({ server, expenseId: uuid(3, 598), totalCents: 27_583, authorId: ME_ID, peerId: SECOND_ID });
  await startSession(server);
  bindServer(server);
  const answer = vi.mocked(rpc).getMockImplementation();
  if (answer === undefined) throw new Error("the fake server is not bound");
  vi.mocked(rpc).mockImplementation(async (name, args, decode) => {
    if (name === "list_open_assignment_rooms") return [];
    return answer(
      name,
      args,
      name === "get_group_ledger_metadata" ? (raw) => decode(withIvo(raw as SealedGroupLedgerMetadata)) : decode,
    );
  });
  await loadGroup(GROUP);
  useAppStore.setState({ hydrated: true });
  window.history.replaceState(null, "", `/app/groups/${GROUP}`);
  render(<GroupDetailContent groupId={GROUP} />);
  return server;
}

function ivoDeclines(server: Server): void {
  ivoMoves(server, "departed");
  declined = true;
  act(() => handleLedgerBroadcast(GROUP, { group_id: GROUP, ledger_version: server.lastSeq, event_id: null }));
}

beforeAll(setupMutationRaceKeys);
beforeEach(async () => {
  await resetMutationRace();
  declined = false;
});
afterEach(() => {
  cleanupMutationRace();
  window.history.replaceState(null, "", "/");
});

describe("an invite someone else sent, declined while this member has the group open", () => {
  it("stops waiting for the person in Saldos and keeps what they owe", async () => {
    const server = await openHouseWithPendingInvite();
    const mine = await screen.findByRole("region", { name: "Seus acertos" }, PATIENCE);
    expect(
      within(mine).getByLabelText(/^Aguardando o convite: Ivo Sampaio paga R\$\s137,91 para Eu$/),
    ).toBeInTheDocument();

    ivoDeclines(server);

    expect(
      await within(mine).findByLabelText(/^saiu do grupo: Ivo Sampaio paga R\$\s137,91 para Eu$/, {}, PATIENCE),
    ).toBeInTheDocument();
    expect(within(mine).queryByText("Aguardando o convite")).not.toBeInTheDocument();
  });

  it("takes the person off Membros", async () => {
    const server = await openHouseWithPendingInvite();
    await userEvent.click(await screen.findByRole("radio", { name: "Membros" }, PATIENCE));
    expect(await screen.findByText("Ivo Sampaio")).toBeInTheDocument();
    expect(screen.getByText("Pendente")).toBeInTheDocument();

    ivoDeclines(server);

    await waitFor(() => expect(screen.queryByText("Ivo Sampaio")).not.toBeInTheDocument(), PATIENCE);
    expect(screen.queryByText("Pendente")).not.toBeInTheDocument();
    expect(screen.getByText("Amigo")).toBeInTheDocument();
  });
});
