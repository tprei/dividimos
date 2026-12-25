import { resetKeysTest, respondWith } from "@/test/keys-test-support";
import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleMembershipBroadcast } from "@/account/application/live-broadcasts";
import { startUp } from "@/account/application/start-up";
import type { MemberStatus } from "@/groups/domain/group";
import type { SealedGroupLedgerMetadata } from "@/groups/infrastructure/group-metadata-wire";
import type { Person } from "@/people/domain/person";
import { rpc } from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { G1, ME, OTHER } from "@/test/keys-test-fixtures";
import { ConversationPageClient } from "./conversation-page-client";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(),
}));

const UNAVAILABLE = "Essa conversa não está disponível";
const DECLINED = "Essa pessoa não está aceitando conversas suas.";
const WAITING = "Aguardando @jurema.s aceitar o convite";
const INVITE = "@jurema.s quer conversar com você.";
const PATIENCE = { timeout: 15_000 };

const nilton: Person = { id: ME, handle: "nilton_b", name: "Nilton Barros", avatarUrl: null, isBot: false };
const jurema: Person = { id: OTHER, handle: "jurema.s", name: "Jurema Salles", avatarUrl: null, isBot: false };

function conversationStartedBy(host: Person): SealedGroupLedgerMetadata {
  const member = (user: Person) => {
    const status: MemberStatus = user.id === host.id ? "accepted" : "invited";
    return {
      groupId: G1,
      userId: user.id,
      status,
      invitedBy: status === "invited" ? host.id : null,
      acceptedAt: status === "accepted" ? "2026-12-20T21:14:08.000Z" : null,
      user,
    };
  };
  return {
    group: {
      id: G1,
      kind: "dm",
      creatorId: host.id,
      dmUserA: ME,
      dmUserB: OTHER,
      ledgerVersion: 0,
      createdAt: "2026-12-20T21:14:08.000Z",
    },
    dmCounterparty: jurema,
    dmState: "normal",
    members: [member(nilton), member(jurema)],
    lastEventId: 1,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: "2026-12-20T21:14:08.000Z",
    archivedAt: null,
    financialHistorySharedAt: null,
    formerMembers: [],
    profile: null,
  };
}

let serverGroups: SealedGroupLedgerMetadata[] = [];

function serverChangesTo(groups: SealedGroupLedgerMetadata[]) {
  serverGroups = groups;
  act(() => handleMembershipBroadcast({ group_id: G1 }));
}

async function openConversation(groups: SealedGroupLedgerMetadata[]) {
  serverGroups = groups;
  await startUp();
  render(<ConversationPageClient counterpartyId={OTHER} />);
}

describe("a new conversation that is declined while its screen is open", () => {
  beforeEach(async () => {
    await resetKeysTest();
    useAppStore.getState().reset();
    useAppStore.setState({ hydrated: true });
    respondWith({
      bootstrap_ledger: () => ({
        me: { ...nilton, email: "nilton@example.com", onboarded: true, notificationPreferences: {} },
        groups: serverGroups,
        serverTime: "2026-12-20T21:20:00.000Z",
      }),
      get_user_blocks: () => [],
      list_hosted_assignment_rooms: () => [],
      list_my_open_assignment_rooms: () => [],
      get_or_create_dm: () => {
        throw new RequestError("network");
      },
    });
  });

  it("tells the friend who was waiting, instead of loading forever", async () => {
    await openConversation([conversationStartedBy(nilton)]);
    expect(await screen.findByText(WAITING)).toBeInTheDocument();

    serverChangesTo([]);

    expect(await screen.findByText(UNAVAILABLE, undefined, PATIENCE)).toBeInTheDocument();
    expect(screen.getByText(DECLINED)).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Carregando mensagens" })).not.toBeInTheDocument();
  });

  it("closes an invite declined on another phone without starting the conversation over", async () => {
    await openConversation([conversationStartedBy(jurema)]);
    expect(await screen.findByText(INVITE)).toBeInTheDocument();

    serverChangesTo([]);

    expect(await screen.findByText(UNAVAILABLE, undefined, PATIENCE)).toBeInTheDocument();
    expect(screen.queryByText(DECLINED)).not.toBeInTheDocument();
    expect(rpc).not.toHaveBeenCalledWith("get_or_create_dm", expect.anything(), expect.anything());
  });

  it("does not offer to try again after a lost signal, because that would undo the decline", async () => {
    await openConversation([]);
    expect(await screen.findByRole("button", { name: "Tentar novamente" })).toBeInTheDocument();
    serverChangesTo([conversationStartedBy(jurema)]);
    expect(await screen.findByText(INVITE)).toBeInTheDocument();

    serverChangesTo([]);

    expect(await screen.findByText(UNAVAILABLE, undefined, PATIENCE)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tentar novamente" })).not.toBeInTheDocument();
  });

  it("opens the conversation again when the friend changes their mind", async () => {
    await openConversation([conversationStartedBy(nilton)]);
    serverChangesTo([]);
    expect(await screen.findByText(UNAVAILABLE, undefined, PATIENCE)).toBeInTheDocument();

    serverChangesTo([conversationStartedBy(jurema)]);

    expect(await screen.findByText(INVITE)).toBeInTheDocument();
  });
});
