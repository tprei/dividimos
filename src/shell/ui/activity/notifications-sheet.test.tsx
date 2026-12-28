import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as framerMotion from "framer-motion";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NotificationsSheet } from "./notifications-sheet";
import { generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import { randomBytes } from "@/keys/infrastructure/hash";
import { generateEncryptionKeyPair, importDecryptionKey } from "@/keys/infrastructure/key-wrapping";
import { generateIdentityKeyPair, importSigningKey } from "@/keys/infrastructure/signing";
import type { UnlockedAccount } from "@/keys/infrastructure/key-storage";
import { loadActivity } from "@/shell/application/load-activity";
import type { DeviceApprovalRow } from "@/keys/infrastructure/device-approval-rpc";
import { useAppStore } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import type { GroupEvent } from "@/conversations/domain/message";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { Me, Person } from "@/people/domain/person";
import { acceptInvitation, declineInvitation } from "@/groups/application/answer-invitation";
import type { MutationAck } from "@/ledger/domain/mutation-ack";

vi.mock("@/shell/application/load-activity", () => ({
  loadActivity: vi.fn(),
}));

vi.mock("@/groups/application/answer-invitation", () => ({
  acceptInvitation: vi.fn(),
  declineInvitation: vi.fn(),
  readInvitationNetForConsent: vi.fn(() => Promise.resolve(0)),
}));

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    onClick,
  }: {
    children: React.ReactNode;
    href: string;
    onClick?: () => void;
  }) => (
    <a href={href} onClick={onClick}>
      {children}
    </a>
  ),
}));


const me: Me = {
  id: "user-1",
  handle: "alice",
  name: "Alice Souza",
  avatarUrl: null,
  isBot: false,
  email: "alice@example.com",
  onboarded: true,
  notificationPreferences: {},
};

const carol: Person = {
  id: "user-2",
  handle: "carol",
  name: "Carol Souza",
  avatarUrl: null,
  isBot: false,
};

let account: UnlockedAccount;

beforeAll(async () => {
  const identity = await generateIdentityKeyPair();
  const encryption = await generateEncryptionKeyPair();
  account = {
    userId: me.id,
    generation: 1,
    identityPublicRaw: identity.publicRaw,
    encryptionPublicRaw: encryption.publicRaw,
    signingKey: await importSigningKey(identity.privatePkcs8),
    decryptionKey: await importDecryptionKey(encryption.privatePkcs8),
    selfDataKey: await importAeadKey(generateSymmetricKeyBytes()),
    receiptDigestKey: randomBytes(32),
    vendorDataKey: await importAeadKey(generateSymmetricKeyBytes()),
  };
});

function memberOf(
  groupId: string,
  user: Person | Me,
  status: "invited" | "accepted",
  invitedBy: string | null,
): GroupSnapshot["members"][number] {
  return {
    groupId,
    userId: user.id,
    status,
    invitedBy,
    acceptedAt: status === "accepted" ? "2026-01-01T00:00:00Z" : null,
    user,
  };
}

function snapshot(id = "g1"): GroupSnapshot {
  return {
    group: {
      id,
      kind: "group",
      name: "Churrasco do mês",
      creatorId: me.id,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00Z",
    },
    dmState: "normal",
    dmCounterparty: null,
    members: [],
    balances: [],
    guests: [],
    settlements: [],
    recentExpenses: [],
    expenseCount: 0,
    lastEventId: 9,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: "2026-09-18T12:00:00.000Z",
    pairwiseEdges: [],
    archivedAt: null,
    financialHistorySharedAt: null,
    formerGuests: [],
    formerMembers: [],
  };
}

function dmInvitation(): GroupSnapshot {
  return {
    group: {
      id: "dm-1",
      kind: "dm",
      name: "",
      creatorId: "user-2",
      dmUserA: "user-1",
      dmUserB: "user-2",
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00Z",
    },
    dmState: "normal",
    dmCounterparty: carol,
    members: [memberOf("dm-1", me, "invited", "user-2"), memberOf("dm-1", carol, "accepted", null)],
    balances: [],
    guests: [],
    settlements: [],
    recentExpenses: [],
    expenseCount: 0,
    lastEventId: 0,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: "2026-09-18T12:00:00.000Z",
    pairwiseEdges: [],
    archivedAt: null,
    financialHistorySharedAt: null,
    formerGuests: [],
    formerMembers: [],
  };
}

function groupInvitation(): GroupSnapshot {
  return {
    ...snapshot("g2"),
    group: { ...snapshot("g2").group, name: "Viagem" },
    members: [memberOf("g2", me, "invited", "user-2"), memberOf("g2", carol, "accepted", null)],
  };
}

function event(id: number, createdAt: string, expenseTitle: string): GroupEvent {
  return {
    id,
    groupId: "g1",
    actorId: null,
    kind: "expense_created",
    expenseId: null,
    settlementId: null,
    subjectUserId: null,
    payload: {},
    createdAt,
    actor: null,
    expenseTitle,
  };
}

function rowFor(text: string): HTMLElement {
  const row = screen.getByText(text).closest("li");
  expect(row).not.toBeNull();
  return row as HTMLElement;
}

function renderSheet(invitations: GroupSnapshot[] = [], approvals: DeviceApprovalRow[] = []) {
  const user = userEvent.setup();
  const onOpenApproval = vi.fn();
  // A real mounted anchor: the popover positions against the bell exactly as
  // the dashboard does.
  const anchor = document.createElement("button");
  anchor.textContent = "trigger";
  document.body.appendChild(anchor);
  render(
    <NotificationsSheet
      open
      onOpenChange={vi.fn()}
      invitations={invitations}
      approvals={approvals}
      onOpenApproval={onOpenApproval}
      meId={me.id}
      anchor={anchor}
    />,
  );
  return { user, onOpenApproval };
}

describe("NotificationsSheet", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(framerMotion, "useReducedMotion").mockReturnValue(true);
    useAppStore.getState().reset();
    useKeyStore.getState().reset();
    useKeyStore.setState({ account });
    useAppStore.setState({
      me,
      groups: { g1: snapshot() },
      activity: {
        items: [
          event(9, "2026-09-18T12:00:00.000Z", "Pizza"),
          event(8, "2026-09-17T12:00:00.000Z", "Cinema"),
        ],
        oldestId: 8,
        complete: true,
        readIds: [],
        dismissedIds: [],
      },
      reads: { activity: { status: "ready" } },
    });
    vi.mocked(loadActivity).mockResolvedValue(undefined);
  });

  it("puts device approval first and opens it explicitly", async () => {
    const row: DeviceApprovalRow = {
      id: "a-device", deviceLabel: "Chrome", createdAt: "2026-09-18T12:00:00.000Z",
      expiresAt: "2026-09-18T12:10:00.000Z", commitment: new Uint8Array(32),
      approverNonce: null, ephemeralPublicKey: null, requesterNonce: null,
    };
    const { user, onOpenApproval } = renderSheet([], [row]);
    const approval = within(screen.getAllByRole("listitem")[0]).getByRole("button", {
      name: "Novo aparelho quer acessar suas contas",
    });
    expect(onOpenApproval).not.toHaveBeenCalled();
    await user.click(approval);
    expect(onOpenApproval).toHaveBeenCalledExactlyOnceWith(row);
  });

  it("puts the unread dot on the face, and nothing where there is nothing unread", () => {
    useAppStore.setState((state) => ({
      activityViewedAt: { [me.id]: "2026-09-01T00:00:00.000Z" },
      activity: { ...state.activity, readIds: [8] },
    }));
    renderSheet();

    const dot = within(rowFor("Alguém adicionou Pizza")).getByRole("img", { name: "Não lida" });
    expect(dot.parentElement).toHaveTextContent("CM");
    expect(within(rowFor("Alguém adicionou Cinema")).queryByRole("img", { name: "Não lida" })).toBeNull();
  });

  it("discards a row: it leaves the preview and stops counting as unread", async () => {
    const { user } = renderSheet();

    await user.click(within(rowFor("Alguém adicionou Pizza")).getByRole("button", { name: "Descartar" }));

    await waitFor(() => expect(screen.queryByText("Alguém adicionou Pizza")).not.toBeInTheDocument());
    expect(useAppStore.getState().activity.dismissedIds).toEqual([9]);
    expect(useAppStore.getState().activity.readIds).toEqual([9]);
    expect(screen.getByText("Alguém adicionou Cinema")).toBeInTheDocument();
  });

  // The swipe-revealed action is a separate element from the inline one; both
  // must discard, not just dismiss.
  it("discards through the action revealed behind a swipeable row", async () => {
    vi.spyOn(framerMotion, "useReducedMotion").mockReturnValue(false);
    const { user } = renderSheet();

    await user.click(within(rowFor("Alguém adicionou Cinema")).getByRole("button", { name: "Descartar" }));

    await waitFor(() => expect(screen.queryByText("Alguém adicionou Cinema")).not.toBeInTheDocument());
    expect(useAppStore.getState().activity.dismissedIds).toEqual([8]);
    expect(useAppStore.getState().activity.readIds).toEqual([8]);
  });

  it("discards every visible row at once", async () => {
    const { user } = renderSheet();

    await user.click(screen.getByRole("button", { name: "Descartar todas" }));

    await waitFor(() => expect(screen.getByText("Nenhuma notificação")).toBeInTheDocument());
    expect(useAppStore.getState().activity.dismissedIds).toEqual([9, 8]);
    expect(useAppStore.getState().activity.readIds).toEqual([9, 8]);
    expect(screen.queryByRole("button", { name: "Descartar todas" })).not.toBeInTheDocument();
  });

  // The button discards everything loaded, so it must not vanish just because
  // invitations fill the five preview slots and no event row renders.
  it("keeps Descartar todas while invitations fill the whole preview", async () => {
    const { user } = renderSheet([
      snapshot("g2"),
      snapshot("g3"),
      snapshot("g4"),
      snapshot("g5"),
      snapshot("g6"),
    ]);

    expect(screen.queryByText("Alguém adicionou Pizza")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Descartar todas" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Descartar todas" }));

    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Descartar todas" })).not.toBeInTheDocument(),
    );
    expect(useAppStore.getState().activity.dismissedIds).toEqual([9, 8]);
    expect(useAppStore.getState().activity.readIds).toEqual([9, 8]);
  });

  it("discards all loaded events, not just the five preview rows", async () => {
    useAppStore.setState((state) => ({
      activity: {
        ...state.activity,
        items: [9, 8, 7, 6, 5, 4, 3].map((id, index) =>
          event(id, `2026-09-${18 - index}T12:00:00.000Z`, `Conta ${id}`),
        ),
      },
    }));
    const { user } = renderSheet();

    await user.click(screen.getByRole("button", { name: "Descartar todas" }));

    await waitFor(() => expect(screen.getByText("Nenhuma notificação")).toBeInTheDocument());
    expect(useAppStore.getState().activity.dismissedIds).toEqual([9, 8, 7, 6, 5, 4, 3]);
    expect(useAppStore.getState().activity.readIds).toEqual([9, 8, 7, 6, 5, 4, 3]);
  });

  // Keyboard activation reaches the revealed action as a click with detail 0,
  // the one path the tap-to-click stub cannot fake on its own; it must discard
  // once, not once per handler.
  it("discards exactly once on keyboard activation behind a swipeable row", async () => {
    vi.spyOn(framerMotion, "useReducedMotion").mockReturnValue(false);
    const dismissEvent = vi.spyOn(useAppStore.getState(), "dismissEvent");
    renderSheet();

    const button = within(rowFor("Alguém adicionou Cinema")).getByRole("button", { name: "Descartar" });
    fireEvent.click(button, { detail: 0 });

    await waitFor(() => expect(screen.queryByText("Alguém adicionou Cinema")).not.toBeInTheDocument());
    expect(dismissEvent).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().activity.dismissedIds).toEqual([8]);
    expect(useAppStore.getState().activity.readIds).toEqual([8]);
  });

  it("renders a DM invitation with the counterparty name and conversation copy", () => {
    renderSheet([dmInvitation()]);

    expect(screen.getByRole("link", { name: /Carol Souza/ })).toHaveAttribute("href", "/app/conversations/user-2");
    expect(screen.getByText("Quer conversar com você")).toBeInTheDocument();
  });

  it("accepts a DM invitation through the shared action", async () => {
    vi.mocked(acceptInvitation).mockResolvedValueOnce({ groupId: "dm-1", ledgerVersion: 1, eventId: null });
    const { user } = renderSheet([dmInvitation()]);

    await user.click(screen.getByRole("button", { name: "Aceitar convite para conversa com Carol Souza" }));

    await waitFor(() => expect(acceptInvitation).toHaveBeenCalledWith("dm-1"));
    expect(declineInvitation).not.toHaveBeenCalled();
  });

  it("asks before declining and shows Recusando… until the server answers", async () => {
    const declined = Promise.withResolvers<MutationAck>();
    vi.mocked(declineInvitation).mockReturnValueOnce(declined.promise);
    const invitation = dmInvitation();
    useAppStore.setState((state) => ({ groups: { ...state.groups, [invitation.group.id]: invitation } }));
    const { user } = renderSheet([invitation]);

    await user.click(screen.getByRole("button", { name: "Recusar convite para conversa com Carol Souza" }));
    const question = await screen.findByRole("alertdialog", { name: "Recusar a conversa com Carol Souza?" });
    expect(declineInvitation).not.toHaveBeenCalled();
    await user.click(within(question).getByRole("button", { name: "Recusar convite" }));

    expect(await within(question).findByRole("button", { name: "Recusando…" })).toHaveAttribute("aria-busy", "true");
    expect(declineInvitation).toHaveBeenCalledWith("dm-1");

    declined.resolve({ groupId: "dm-1", ledgerVersion: 1, eventId: null });
    await waitFor(() => expect(question).not.toBeInTheDocument());
  });

  it("shows a loading placeholder, not the empty copy, while activity loads", () => {
    useAppStore.setState((state) => ({
      activity: { ...state.activity, items: [] },
      reads: { activity: { status: "loading" } },
    }));

    renderSheet();

    expect(screen.getByRole("status", { name: "Carregando" })).toBeInTheDocument();
    expect(screen.queryByText("Nenhuma notificação")).not.toBeInTheDocument();
  });

  it("shows Tentando… on retry while activity reloads", async () => {
    useAppStore.setState((state) => ({
      activity: { ...state.activity, items: [] },
      reads: { activity: { status: "error", code: "network" } },
    }));
    const reload = Promise.withResolvers<void>();
    vi.mocked(loadActivity).mockReturnValueOnce(reload.promise);
    const { user } = renderSheet();

    await user.click(screen.getByRole("button", { name: "Tentar de novo" }));

    expect(screen.getByRole("button", { name: "Tentando…" })).toBeDisabled();

    reload.resolve();
    await screen.findByRole("button", { name: "Tentar de novo" });
  });

  it("keeps the group invitation copy for groups", () => {
    renderSheet([groupInvitation()]);

    expect(screen.getByText("Viagem")).toBeInTheDocument();
    expect(screen.getByText(/^Convite /)).toBeInTheDocument();
    expect(screen.queryByText("Quer conversar com você")).not.toBeInTheDocument();
  });
});
