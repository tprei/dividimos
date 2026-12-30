import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useSyncExternalStore, type ReactNode } from "react";
import { GroupDetailContent } from "./group-detail-content";
import { panHandlersOf } from "@/test/pan-handlers";
import { LOCKED_GROUP_TITLE } from "@/keys/ui/locked-group-notice";
import { MONEY_READ_LABEL } from "@/groups/ui/money-read-state";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { rotateGroupIfRequired } from "@/keys/application/rotate-group-key";
import type * as KeyringRotationModule from "@/keys/application/rotate-group-key";
import { loadGroup } from "@/groups/application/load-group";
import { loadOpenRooms } from "@/rooms/application/load-rooms";
import { readInvitationNetForConsent } from "@/groups/application/answer-invitation";
import toast from "react-hot-toast";
import { useAppStore } from "@/store/app-store";
import { groupReadKey } from "@/store/read-keys";
import { useKeyStore } from "@/keys/application/keys-store";
import type { OpenRoom, OpenedRoomSummary } from "@/rooms/domain/room";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { LedgerReadStatus } from "@/ledger/domain/read-status";
import type { Me } from "@/people/domain/person";

const routerMock = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  prefetch: vi.fn(),
  back: vi.fn(),
}));

const URL_CHANGE = "test:urlchange";

function subscribeToUrl(notify: () => void) {
  window.addEventListener("popstate", notify);
  window.addEventListener(URL_CHANGE, notify);
  return () => {
    window.removeEventListener("popstate", notify);
    window.removeEventListener(URL_CHANGE, notify);
  };
}

function useLocationSearchParams() {
  return new URLSearchParams(useSyncExternalStore(subscribeToUrl, () => window.location.search));
}

vi.mock("next/navigation", () => ({
  useRouter: () => routerMock,
  useSearchParams: () => useLocationSearchParams(),
}));

/** Next syncs history.pushState/replaceState into useSearchParams; so does this. */
function syncHistoryWithSearchParams() {
  for (const method of ["pushState", "replaceState"] as const) {
    const original = window.history[method].bind(window.history);
    vi.spyOn(window.history, method).mockImplementation((data, unused, url) => {
      original(data, unused, url);
      window.dispatchEvent(new Event(URL_CHANGE));
    });
  }
}

function pullDown(target: HTMLElement, travel: number) {
  act(() => {
    fireEvent.touchStart(target, { touches: [{ identifier: 1, clientX: 100, clientY: 100 }] });
  });
  act(() => {
    fireEvent.touchMove(target, { touches: [{ identifier: 1, clientX: 100, clientY: 100 + travel }] });
  });
  act(() => {
    fireEvent.touchEnd(target);
  });
}

const { mockAccept, mockDecline } = vi.hoisted(() => ({
  mockAccept: vi.fn(),
  mockDecline: vi.fn(),
}));

vi.mock("react-hot-toast", () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/groups/application/load-group", () => ({
  loadGroup: vi.fn(),
}));
vi.mock("@/rooms/application/load-rooms", () => ({
  loadOpenRooms: vi.fn(),
}));
vi.mock("@/expenses/application/load-expenses", () => ({
  loadMoreExpenses: vi.fn(),
}));

vi.mock("@/keys/application/rotate-group-key", async (importOriginal) => ({
  ...(await importOriginal<typeof KeyringRotationModule>()),
  rotateGroupIfRequired: vi.fn(async () => true),
}));

vi.mock("@/keys/infrastructure/passkey", () => ({ supportsPasskeyBackup: () => true }));
vi.mock("@/keys/application/back-up-account", () => ({ listPasskeyBackups: vi.fn(async () => []), createPasskeyBackup: vi.fn() }));

vi.mock("@/groups/application/find-person", () => ({
  findPersonByHandle: vi.fn(),
}));
vi.mock("@/groups/application/share-invite-link", () => ({
  createInviteLink: vi.fn(),
  deactivateInviteLink: vi.fn(),
}));
vi.mock("@/groups/application/delete-group", () => ({
  deleteGroup: vi.fn(),
}));
vi.mock("@/groups/application/remove-member", () => ({
  removeMember: vi.fn(),
}));
vi.mock("@/groups/application/leave-group", () => ({
  leaveGroup: vi.fn(),
}));
vi.mock("@/groups/application/answer-invitation", () => ({
  acceptInvitation: mockAccept,
  declineInvitation: mockDecline,
  readInvitationNetForConsent: vi.fn().mockResolvedValue(0),
}));
vi.mock("@/groups/application/invite-member", () => ({
  inviteMember: vi.fn(),
}));

const enterRoomMock = vi.hoisted(() => vi.fn());

vi.mock("@/rooms/application/enter-group-room", () => ({
  enterGroupRoom: enterRoomMock,
}));

vi.mock("@/shared/device/haptics", () => ({
  haptics: {
    tap: vi.fn(),
    impact: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    selectionChanged: vi.fn(),
  },
}));


vi.mock("@/settlements/ui/balances/group-settlement-view", () => ({
  GroupSettlementView: ({ unread }: { unread: ReactNode }) => unread ?? <div data-testid="settlement-stub" />,
}));

const inviteModalProps: Array<{ open: boolean; groupId: string; groupName: string }> = [];

vi.mock("@/groups/ui/invite/group-invite-modal", () => ({
  GroupInviteModal: (props: { open: boolean; groupId: string; groupName: string }) => {
    inviteModalProps.push(props);
    return props.open ? <div data-testid="invite-modal-stub" /> : null;
  },
}));

const me: Me = {
  id: "user-1",
  handle: "alice",
  name: "Alice",
  avatarUrl: null,
  isBot: false,
  email: "alice@example.com",
  onboarded: true,
  notificationPreferences: {},
};

const groupId = "g1";

const READY: LedgerReadStatus = { kind: "ready", lastSeq: 1 };
const FAILED: LedgerReadStatus = { kind: "error", code: "network" };
const LOCKED: LedgerReadStatus = { kind: "locked", blockedAtSeq: 3 };
const STALE: LedgerReadStatus = { kind: "stale", lastSeq: 1 };

function snapshot(): GroupSnapshot {
  return {
    group: {
      id: groupId,
      kind: "group",
      name: "Viagem",
      creatorId: "user-1",
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00Z",
    },
    dmState: "normal",
    dmCounterparty: null,
    members: [
      {
        groupId,
        userId: "user-1",
        status: "accepted",
        invitedBy: null,
        acceptedAt: null,
        user: { id: "user-1", handle: "alice", name: "Alice", avatarUrl: null, isBot: false },
      },
      {
        groupId,
        userId: "user-2",
        status: "accepted",
        invitedBy: null,
        acceptedAt: null,
        user: { id: "user-2", handle: "carol", name: "Carol Souza", avatarUrl: null, isBot: false },
      },
      {
        groupId,
        userId: "user-3",
        status: "invited",
        invitedBy: "user-1",
        acceptedAt: null,
        user: { id: "user-3", handle: "dave", name: "Dave Lima", avatarUrl: null, isBot: false },
      },
    ],
    balances: [
      { kind: "user", participantId: "user-1", netCents: -5000 },
      { kind: "user", participantId: "user-2", netCents: 5000 },
    ],
    guests: [{ id: "guest-1", displayName: "Bruno", expenseId: "e1", billCount: 1 }],
    settlements: [],
    recentExpenses: [
      {
        id: "e1",
        groupId,
        creatorId: "user-1",
        status: "active",
        occurredOn: "2026-09-01",
        createdAt: "2026-09-01T12:00:00Z",
        versionNo: 1,
        title: "Jantar",
        merchantName: null,
        expenseType: "single_amount",
        totalCents: 12000,
        myShareCents: 4000,
        myPaidCents: 0,
        participantCount: 3,
      },
    ],
    expenseCount: 0,
    lastEventId: 1,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: "2026-01-02T00:00:00Z",
    pairwiseEdges: [],
    archivedAt: null,
    formerGuests: [],
    formerMembers: [],
    financialHistorySharedAt: null,
  };
}

function seedInvitation() {
  useAppStore.setState({
    hydrated: true,
    me: { ...me, id: "user-3", handle: "dave", name: "Dave Lima", email: "dave@example.com" },
    groups: { [groupId]: snapshot() },
    groupOrder: [groupId],
  });
}

function seedLoaded() {
  const snap = snapshot();
  useAppStore.setState({
    hydrated: true,
    me,
    groups: { [groupId]: snap },
    groupOrder: [groupId],
    ledgerRead: { [groupId]: READY },
    expenseLists: {
      [groupId]: { ids: ["e1"], cursor: null, complete: true, total: null },
    },
    expenses: Object.fromEntries(
      snap.recentExpenses.map((e) => [e.id, e]),
    ),
  });
}

function openRoom(
  id: string,
  overrides: Partial<OpenedRoomSummary & { joined: boolean }> = {},
): OpenRoom {
  return {
    id,
    groupId: "g1",
    status: "open",
    revision: 1,
    locked: false,
    title: `Conta ${id}`,
    occurredOn: "2026-09-20",
    totalCents: 12345,
    host: { id: "user-2", handle: "carol", name: "Carol Souza", avatarUrl: null, isBot: false },
    createdAt: "2026-09-21T12:00:00Z",
    itemCount: 2,
    ownedItemCount: 0,
    claimers: [],
    expenseId: null,
    joined: false,
    ...overrides,
  };
}

beforeEach(() => {
  vi.restoreAllMocks();
  useAppStore.getState().reset();
  useKeyStore.getState().reset();
  inviteModalProps.length = 0;
  vi.clearAllMocks();
  window.history.replaceState(null, "", `/app/groups/${groupId}`);
  syncHistoryWithSearchParams();
  vi.mocked(loadGroup).mockResolvedValue(undefined);
});

describe("GroupDetailContent", () => {
  it("keeps the members and hides balances and expenses while the group is locked", () => {
    seedLoaded();
    useKeyStore.setState({ lockedGroupIds: [groupId] });

    render(<GroupDetailContent groupId={groupId} />);

    expect(screen.getByRole("heading", { name: "Acesso pendente" })).toBeInTheDocument();
    expect(screen.getByText("Por segurança, este aparelho ainda não tem acesso. Peça pra alguém do grupo abrir o Dividimos.")).toBeInTheDocument();
    expect(screen.queryByRole("radiogroup", { name: "Seções do grupo" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("settlement-stub")).not.toBeInTheDocument();
    expect(screen.getAllByText("Carol Souza").length).toBeGreaterThan(0);
  });

  it("reveals the balances once the group key arrives", () => {
    seedLoaded();
    useKeyStore.setState({ lockedGroupIds: [groupId] });
    render(<GroupDetailContent groupId={groupId} />);

    act(() => {
      useKeyStore.setState({ lockedGroupIds: [] });
    });

    expect(screen.getByTestId("settlement-stub")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Acesso pendente" })).not.toBeInTheDocument();
  });

  it("holds Saldos and the open rooms until the group's money is ready, and shows cached expenses in Contas while it loads", async () => {
    seedLoaded();
    useAppStore.setState({
      ledgerRead: { [groupId]: { kind: "stale", lastSeq: 1 } },
      openAssignmentRoomsByGroupId: { [groupId]: [openRoom("room-1")] },
    });
    const user = userEvent.setup();
    render(<GroupDetailContent groupId={groupId} />);

    expect(screen.getByText(MONEY_READ_LABEL.loading)).toBeInTheDocument();
    expect(screen.queryByTestId("settlement-stub")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Conta room-1/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "Contas" }));
    expect(screen.getByText("Jantar")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Conta room-1/ })).not.toBeInTheDocument();

    act(() => {
      useAppStore.setState({ ledgerRead: { [groupId]: READY } });
    });

    expect(screen.getByRole("button", { name: /Conta room-1/ })).toBeInTheDocument();
  });

  it("holds the Contas list for a group with no painted expenses while it loads", async () => {
    seedLoaded();
    useAppStore.setState({
      ledgerRead: { [groupId]: { kind: "stale", lastSeq: 1 } },
      expenseLists: {},
      expenses: {},
    });
    const user = userEvent.setup();
    render(<GroupDetailContent groupId={groupId} />);

    await user.click(screen.getByRole("radio", { name: "Contas" }));
    expect(screen.getByText(MONEY_READ_LABEL.loading)).toBeInTheDocument();
    expect(screen.queryByText("Jantar")).not.toBeInTheDocument();
  });

  it("reopens the money from the Saldos tab once the retried group read succeeds", async () => {
    seedLoaded();
    useAppStore.setState({ ledgerRead: { [groupId]: FAILED } });
    vi.mocked(loadGroup).mockImplementationOnce(async () => {
      useAppStore.setState({ ledgerRead: { [groupId]: READY } });
    });
    const user = userEvent.setup();
    render(<GroupDetailContent groupId={groupId} />);

    expect(screen.queryByTestId("settlement-stub")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(loadGroup).toHaveBeenCalledExactlyOnceWith(groupId);
    expect(screen.getByTestId("settlement-stub")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tentar de novo" })).not.toBeInTheDocument();
  });

  it("keeps the tabs and shows the locked notice in Saldos while the group's ledger read is locked", () => {
    seedLoaded();
    useAppStore.setState({ ledgerRead: { [groupId]: LOCKED } });
    render(<GroupDetailContent groupId={groupId} />);

    expect(screen.getByRole("radiogroup", { name: "Seções do grupo" })).toBeInTheDocument();
    expect(screen.getByText(LOCKED_GROUP_TITLE)).toBeInTheDocument();
    expect(screen.queryByTestId("settlement-stub")).not.toBeInTheDocument();
  });

  it("offers a backup passkey only in the solo group the user just created", async () => {
    seedLoaded();
    useKeyStore.getState().setBackupOfferGroupId(groupId);
    const shared = render(<GroupDetailContent groupId={groupId} />);
    await act(async () => {});
    expect(screen.queryByRole("heading", { name: "Proteja suas contas" })).not.toBeInTheDocument();
    expect(useKeyStore.getState().backupOfferGroupId).toBe(groupId);
    shared.unmount();

    const solo = snapshot();
    useAppStore.setState({ groups: { [groupId]: { ...solo, members: solo.members.slice(0, 1) } } });
    render(<GroupDetailContent groupId={groupId} />);
    expect(await screen.findByRole("heading", { name: "Proteja suas contas" })).toBeInTheDocument();
    expect(useKeyStore.getState().backupOfferGroupId).toBeNull();
  });

  it("names the member a flagged group waits on while locked, rotates only on request, and clears in place", async () => {
    seedLoaded();
    useKeyStore.setState({
      lockedGroupIds: [groupId],
      rotationRequiredGroupIds: [groupId],
      rotationBlockers: { [groupId]: { code: "recipient_has_no_keys", memberId: "user-2" } },
    });
    render(<GroupDetailContent groupId={groupId} />);

    const notice = screen.getByText("Não deu pra atualizar as chaves do grupo: Carol ainda precisa abrir o Dividimos.");
    const locked = screen.getByRole("heading", { name: "Acesso pendente" });
    expect(notice.compareDocumentPosition(locked) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(rotateGroupIfRequired).not.toHaveBeenCalled();

    await userEvent.click(await screen.findByRole("button", { name: "Tentar de novo" }));
    expect(rotateGroupIfRequired).toHaveBeenCalledExactlyOnceWith(groupId);

    act(() => {
      useKeyStore.getState().setRotationBlocker(groupId, null);
    });
    expect(screen.queryByRole("button", { name: "Tentar de novo" })).not.toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("reports an unexplained rotation failure with the sync error toast and a blocker only through the notice", async () => {
    seedLoaded();
    vi.mocked(rotateGroupIfRequired)
      .mockRejectedValueOnce(new RequestError("network"))
      .mockRejectedValueOnce(new RequestError("recipient_has_no_keys"));
    useKeyStore.setState({ rotationRequiredGroupIds: [groupId] });
    render(<GroupDetailContent groupId={groupId} />);
    await waitFor(() => expect(toast.error).toHaveBeenCalledExactlyOnceWith(requestErrorMessage(new RequestError("network"))));

    act(() => {
      useKeyStore.getState().setRotationBlocker(groupId, { code: "recipient_has_no_keys", memberId: null });
    });
    await userEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await vi.mocked(rotateGroupIfRequired).mock.results[1]?.value.catch(() => {});

    expect(screen.getByText("Não deu pra atualizar as chaves do grupo: alguém do grupo ainda precisa abrir o Dividimos.")).toBeInTheDocument();
    expect(toast.error).toHaveBeenCalledOnce();
  });

  it("shows a skeleton before hydration and does not fetch", async () => {
    const user = userEvent.setup();
    useAppStore.setState({ hydrated: false, me: null, groups: {}, groupOrder: [] });

    render(<GroupDetailContent groupId={groupId} />);

    expect(screen.getByRole("status", { name: "Carregando grupo" })).toBeInTheDocument();
    expect(screen.queryByText("Viagem")).not.toBeInTheDocument();
    expect(loadGroup).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Voltar" }));
    expect(routerMock.push).toHaveBeenCalledWith("/app/groups");
  });

  it("renders a cached group without a skeleton or a refetch", async () => {
    seedLoaded();
    const { container } = render(<GroupDetailContent groupId={groupId} />);

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Viagem" })).toBeInTheDocument();
    });
    expect(container.querySelectorAll(".animate-pulse, [class*='shimmer']")).toHaveLength(0);
    expect(loadGroup).not.toHaveBeenCalled();
    expect(loadOpenRooms).toHaveBeenCalledTimes(1);
    expect(loadOpenRooms).toHaveBeenCalledWith(groupId);
  });

  it("stops at the unavailable state when a completed read has no snapshot", () => {
    useAppStore.setState({
      hydrated: true,
      me,
      groups: {},
      groupOrder: [],
      reads: { [groupReadKey(groupId)]: { status: "ready" } },
    });

    render(<GroupDetailContent groupId={groupId} />);

    expect(
      screen.getByText("Esse grupo não está mais disponível"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Carregando grupo" })).not.toBeInTheDocument();
    expect(loadGroup).not.toHaveBeenCalled();
  });

  it("fetches the group when hydrated without a snapshot", async () => {
    useAppStore.setState({ hydrated: true, me, groups: {}, groupOrder: [] });

    render(<GroupDetailContent groupId={groupId} />);

    expect(screen.getByRole("status", { name: "Carregando grupo" })).toBeInTheDocument();
    expect(screen.queryByText("Viagem")).not.toBeInTheDocument();
    await waitFor(() => {
      expect(loadGroup).toHaveBeenCalledWith(groupId);
    });
  });

  it("shows the empty state when the group is no longer available", async () => {
    useAppStore.setState({ hydrated: true, me, groups: {}, groupOrder: [] });
    vi.mocked(loadGroup).mockRejectedValueOnce(
      new RequestError("group_not_found"),
    );

    render(<GroupDetailContent groupId={groupId} />);

    expect(
      await screen.findByText("Esse grupo não está mais disponível"),
    ).toBeInTheDocument();
  });

  it("offers a retry, not a missing-group message, when the read fails", async () => {
    useAppStore.setState({
      hydrated: true,
      me,
      groups: {},
      groupOrder: [],
      reads: { [groupReadKey(groupId)]: { status: "error", code: "network" } },
    });

    render(<GroupDetailContent groupId={groupId} />);

    expect(
      await screen.findByRole("button", { name: /Tentar novamente/ }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Esse grupo não está mais disponível")).toBeNull();
  });

  it("warns without discarding a group already on screen", async () => {
    seedLoaded();

    render(<GroupDetailContent groupId={groupId} />);
    await waitFor(() => {
      expect(screen.getAllByText("Viagem").length).toBeGreaterThan(0);
    });
  });


  it("opens the group profile in place from the header avatar", async () => {
    seedLoaded();
    useAppStore.setState((state) => ({
      groups: {
        ...state.groups,
        [groupId]: {
          ...state.groups[groupId],
          overview: { avatar: { kind: "emoji", emoji: "🍕" }, spending: null },
        },
      },
    }));

    const user = userEvent.setup();
    render(<GroupDetailContent groupId={groupId} />);

    const [avatarButton] = screen.getAllByRole("button", { name: "Ver perfil do grupo" });
    expect(within(avatarButton).getByRole("img", { name: "Viagem" })).toHaveTextContent("🍕");

    await user.click(avatarButton);

    expect(window.history.pushState).toHaveBeenCalledOnce();
    expect(window.location.search).toBe("?view=info");
    expect(screen.getByRole("heading", { name: "Viagem", level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole("radiogroup", { name: "Seções do grupo" })).not.toBeInTheDocument();
    expect(routerMock.push).not.toHaveBeenCalled();
  });

  it("opens the group profile from a deliberate pull down the top of the screen", () => {
    seedLoaded();
    render(<GroupDetailContent groupId={groupId} />);

    pullDown(screen.getByTestId("settlement-stub"), 90);
    expect(window.location.search).toBe("");

    pullDown(screen.getByTestId("settlement-stub"), 320);
    expect(window.location.search).toBe("?view=info");
    expect(screen.getByRole("button", { name: /3 pessoas/ })).toBeInTheDocument();
  });

  it("closes a deep-linked profile with a pull and stays on the group", () => {
    seedLoaded();
    window.history.replaceState(null, "", `/app/groups/${groupId}?view=info`);
    render(<GroupDetailContent groupId={groupId} />);

    const heading = screen.getByRole("heading", { name: "Viagem", level: 1 });
    pullDown(heading, 320);

    expect(window.location.pathname).toBe(`/app/groups/${groupId}`);
    expect(window.location.search).toBe("");
    expect(screen.getByRole("radio", { name: "Saldos" })).toBeInTheDocument();
    expect(routerMock.push).not.toHaveBeenCalled();
  });

  it("toggles between the group and its profile on back-to-back pulls", async () => {
    seedLoaded();
    render(<GroupDetailContent groupId={groupId} />);

    for (let round = 0; round < 3; round++) {
      pullDown(screen.getByTestId("settlement-stub"), 320);
      expect(window.location.search).toBe("?view=info");

      pullDown(screen.getByRole("heading", { name: "Viagem", level: 1 }), 320);
      await waitFor(() => expect(window.location.search).toBe(""));
    }
  });

  it("goes back through history exactly once when the profile it pushed is closed twice in a row", async () => {
    seedLoaded();
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
    const user = userEvent.setup();
    render(<GroupDetailContent groupId={groupId} />);

    await user.click(screen.getAllByRole("button", { name: "Ver perfil do grupo" })[0]);
    const voltar = screen.getByRole("button", { name: "Voltar" });
    await user.click(voltar);
    await user.click(voltar);

    expect(back).toHaveBeenCalledOnce();
    expect(window.history.replaceState).not.toHaveBeenCalled();
  });

  it("still opens the profile by pulling on the tabs after the invite panel was left open on Membros", async () => {
    seedLoaded();
    const user = userEvent.setup();
    render(<GroupDetailContent groupId={groupId} />);

    await user.click(screen.getByRole("radio", { name: "Membros" }));
    await user.click(screen.getByRole("button", { name: "Convidar" }));
    await user.click(screen.getByRole("radio", { name: "Saldos" }));

    pullDown(screen.getByRole("radio", { name: "Saldos" }), 320);

    expect(window.location.search).toBe("?view=info");
  });

  it("returns from the profile to the Membros tab through the people row", async () => {
    seedLoaded();
    window.history.replaceState(null, "", `/app/groups/${groupId}?view=info`);
    const user = userEvent.setup();
    render(<GroupDetailContent groupId={groupId} />);

    await user.click(screen.getByRole("button", { name: /3 pessoas/ }));

    expect(window.location.search).toBe("");
    expect(screen.getByRole("radio", { name: "Membros" })).toBeChecked();
  });

  it("links to the group chat with an unread count", () => {
    useAppStore.setState({
      hydrated: true,
      me,
      groups: { [groupId]: { ...snapshot(), unreadCount: 7 } },
      groupOrder: [groupId],
    });

    render(<GroupDetailContent groupId={groupId} />);

    const chatLink = screen.getByRole("link", { name: "Conversa, 7 não lidas" });
    expect(chatLink.getAttribute("href")).toBe(`/app/groups/${groupId}/chat`);
    expect(chatLink).toHaveTextContent("7");
  });

  it("enters a not-joined group room through the sync layer before navigating to it", async () => {
    seedLoaded();
    useAppStore.setState({
      openAssignmentRoomsByGroupId: { [groupId]: [openRoom("room-1")] },
    });
    const entered = Promise.withResolvers<void>();
    enterRoomMock.mockImplementationOnce(() => entered.promise);

    const user = userEvent.setup();
    render(<GroupDetailContent groupId={groupId} />);

    await user.click(screen.getByRole("button", { name: /Conta room-1/ }));

    expect(enterRoomMock).toHaveBeenCalledTimes(1);
    expect(enterRoomMock).toHaveBeenCalledWith({ groupId, roomId: "room-1" });
    expect(routerMock.push).not.toHaveBeenCalled();

    entered.resolve();
    await waitFor(() => {
      expect(routerMock.push).toHaveBeenCalledWith("/room/room-1");
    });
    expect(enterRoomMock).toHaveBeenCalledTimes(1);
  });

  it("navigates to a viewer-hosted group room without entering it", async () => {
    seedLoaded();
    useAppStore.setState({
      openAssignmentRoomsByGroupId: {
        [groupId]: [
          openRoom("room-2", {
            host: { id: "user-1", handle: "alice", name: "Alice", avatarUrl: null, isBot: false },
          }),
        ],
      },
    });

    const user = userEvent.setup();
    render(<GroupDetailContent groupId={groupId} />);

    await user.click(screen.getByRole("button", { name: /Conta room-2/ }));

    expect(routerMock.push).toHaveBeenCalledWith("/room/room-2");
    expect(enterRoomMock).not.toHaveBeenCalled();
  });

  it("does not navigate when entering resolves after leaving the screen", async () => {
    seedLoaded();
    useAppStore.setState({
      openAssignmentRoomsByGroupId: { [groupId]: [openRoom("room-1")] },
    });
    const entered = Promise.withResolvers<void>();
    enterRoomMock.mockImplementationOnce(() => entered.promise);

    const user = userEvent.setup();
    const { unmount } = render(<GroupDetailContent groupId={groupId} />);

    await user.click(screen.getByRole("button", { name: /Conta room-1/ }));
    expect(enterRoomMock).toHaveBeenCalledTimes(1);
    unmount();

    entered.resolve();
    await entered.promise;

    expect(routerMock.push).not.toHaveBeenCalled();
  });

  it("toasts and re-enables the row when entering a room fails", async () => {
    seedLoaded();
    useAppStore.setState({
      openAssignmentRoomsByGroupId: { [groupId]: [openRoom("room-1")] },
    });
    enterRoomMock.mockRejectedValueOnce(new RequestError("room_closed"));

    const user = userEvent.setup();
    render(<GroupDetailContent groupId={groupId} />);

    await user.click(screen.getByRole("button", { name: /Conta room-1/ }));

    expect(toast.error).toHaveBeenCalledWith("A escolha de itens já foi encerrada.");
    expect(routerMock.push).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Conta room-1/ })).toBeEnabled();
    });
    expect(screen.getByText("Marcar meus itens")).toBeInTheDocument();
  });

  it("hides the open rooms card from an invited viewer", () => {
    useAppStore.setState({
      hydrated: true,
      me: { ...me, id: "user-3", handle: "dave", name: "Dave Lima", email: "dave@example.com" },
      groups: { [groupId]: snapshot() },
      groupOrder: [groupId],
      openAssignmentRoomsByGroupId: { [groupId]: [openRoom("room-1")] },
    });

    render(<GroupDetailContent groupId={groupId} />);

    expect(screen.getByText(/te convidou pro grupo\./)).toHaveTextContent("Alice te convidou pro grupo.");
    expect(screen.queryByRole("region", { name: "Salas abertas" })).not.toBeInTheDocument();
    expect(screen.queryByText("Conta room-1")).not.toBeInTheDocument();
  });


  it("reveals the bills panel when the Contas tab is selected", async () => {
    seedLoaded();

    render(<GroupDetailContent groupId={groupId} />);

    expect(screen.queryByText("Jantar")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("radio", { name: "Contas" }));

    expect(screen.getByText("Jantar")).toBeInTheDocument();
  });

  it("swipes between Saldos, Contas and Membros", () => {
    seedLoaded();
    const { container } = render(<GroupDetailContent groupId={groupId} />);
    const swipe = (x: number) => {
      const pan = panHandlersOf(container);
      act(() => {
        pan.start(pan.container);
        pan.end({ x, y: 4 });
      });
    };

    swipe(-80);
    expect(screen.getByRole("radio", { name: "Contas" })).toBeChecked();
    expect(screen.getByText("Jantar")).toBeInTheDocument();

    swipe(-80);
    expect(screen.getByRole("radio", { name: "Membros" })).toBeChecked();
    expect(screen.queryByText("Jantar")).not.toBeInTheDocument();

    swipe(80);
    expect(screen.getByRole("radio", { name: "Contas" })).toBeChecked();
  });

  it("reveals the members panel when the Membros tab is selected", async () => {
    seedLoaded();

    render(<GroupDetailContent groupId={groupId} />);

    expect(screen.queryByText("Pendente")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("radio", { name: "Membros" }));

    expect(screen.getByText("Pendente")).toBeInTheDocument();
    expect(screen.getByText("Convidado")).toBeInTheDocument();
  });

  it("opens the Membros tab straight from a ?tab=membros deep link", () => {
    seedLoaded();
    window.history.replaceState(null, "", `/app/groups/${groupId}?tab=membros`);

    render(<GroupDetailContent groupId={groupId} />);

    expect(screen.getByText("Pendente")).toBeInTheDocument();
  });

  it("opens the link invite modal from the Membros tab", async () => {
    seedLoaded();

    render(<GroupDetailContent groupId={groupId} />);

    expect(screen.queryByTestId("invite-modal-stub")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("radio", { name: "Membros" }));
    await userEvent.click(
      screen.getByRole("button", { name: "Compartilhar link e QR code do grupo" }),
    );

    expect(screen.getByTestId("invite-modal-stub")).toBeInTheDocument();
    const props = inviteModalProps.at(-1)!;
    expect(props.groupId).toBe(groupId);
    expect(props.groupName).toBe("Viagem");
  });


  it("shows the invite controls to an accepted non-creator member", async () => {
    useAppStore.setState({
      hydrated: true,
      me: {
        ...me,
        id: "user-2",
        handle: "carol",
        name: "Carol Souza",
        email: "carol@example.com",
      },
      groups: { [groupId]: snapshot() },
      groupOrder: [groupId],
    });

    render(<GroupDetailContent groupId={groupId} />);

    await userEvent.click(screen.getByRole("radio", { name: "Membros" }));

    await userEvent.click(
      screen.getByRole("button", { name: "Compartilhar link e QR code do grupo" }),
    );
    expect(screen.getByTestId("invite-modal-stub")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Convidar" }));
    expect(screen.getByRole("region", { name: "Convidar pro grupo" })).toBeInTheDocument();
  });

  it("hides the invite controls from a pending invitee", () => {
    useAppStore.setState({
      hydrated: true,
      me: {
        ...me,
        id: "user-3",
        handle: "dave",
        name: "Dave Lima",
        email: "dave@example.com",
      },
      groups: { [groupId]: snapshot() },
      groupOrder: [groupId],
    });

    render(<GroupDetailContent groupId={groupId} />);

    expect(screen.getByText(/te convidou pro grupo\./)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Compartilhar link e QR code do grupo" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Convidar" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Membros" })).not.toBeInTheDocument();
  });

  it("renders pending invite view when viewer status is invited", () => {
    const snap = snapshot();
    // user-3 is invited by user-1 (Alice)
    useAppStore.setState({
      hydrated: true,
      me: {
        id: "user-3",
        handle: "dave",
        name: "Dave Lima",
        avatarUrl: null,
        isBot: false,
        email: "dave@example.com",
        onboarded: true,
        notificationPreferences: {},
      },
      groups: { [groupId]: snap },
      groupOrder: [groupId],
    });

    render(<GroupDetailContent groupId={groupId} />);

    expect(screen.getByRole("button", { name: "Aceitar" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Recusar" })).toBeInTheDocument();

    expect(screen.queryByRole("radiogroup", { name: "Seções do grupo" })).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("accepting an invitation updates state and renders tabs in place", async () => {
    const user = userEvent.setup();
    const snap = snapshot();
    const meDave = {
      id: "user-3",
      handle: "dave",
      name: "Dave Lima",
      avatarUrl: null,
      isBot: false,
      email: "dave@example.com",
      onboarded: true,
      notificationPreferences: {},
    };

    useAppStore.setState({
      hydrated: true,
      me: meDave,
      groups: { [groupId]: snap },
      groupOrder: [groupId],
    });

    mockAccept.mockImplementationOnce(async (id: string) => {
      // Simulate hook refreshing snapshot in store to status: accepted
      const current = useAppStore.getState().groups[id];
      if (current) {
        useAppStore.setState({
          groups: {
            [id]: {
              ...current,
              members: current.members.map((m) =>
                m.userId === meDave.id ? { ...m, status: "accepted" as const } : m,
              ),
            },
          },
        });
      }
    });

    render(<GroupDetailContent groupId={groupId} />);

    expect(screen.getByText(/te convidou pro grupo\./)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Aceitar" }));

    expect(mockAccept).toHaveBeenCalledWith(groupId);

    // After acceptance, full group tabs render in place
    await waitFor(() => {
      expect(screen.getByRole("radio", { name: "Saldos" })).toBeInTheDocument();
      expect(screen.getByRole("radio", { name: "Contas" })).toBeInTheDocument();
      expect(screen.getByRole("radio", { name: "Membros" })).toBeInTheDocument();
    });
    expect(screen.queryByText(/te convidou pro grupo\./)).not.toBeInTheDocument();
  });

  it("clicking Recusar opens confirmation dialog and confirming calls decline and redirects", async () => {
    const user = userEvent.setup();
    const snap = snapshot();
    useAppStore.setState({
      hydrated: true,
      me: {
        id: "user-3",
        handle: "dave",
        name: "Dave Lima",
        avatarUrl: null,
        isBot: false,
        email: "dave@example.com",
        onboarded: true,
        notificationPreferences: {},
      },
      groups: { [groupId]: snap },
      groupOrder: [groupId],
    });

    render(<GroupDetailContent groupId={groupId} />);

    // Click Recusar button on view
    await user.click(screen.getByRole("button", { name: "Recusar" }));

    // Dialog opens
    const dialog = await screen.findByRole("alertdialog", { name: "Recusar o convite pra Viagem?" });
    expect(mockDecline).not.toHaveBeenCalled();
    const confirmDeclineBtn = within(dialog).getByRole("button", { name: "Recusar convite" });
    mockDecline.mockResolvedValue(true);
    await user.click(confirmDeclineBtn);

    expect(mockDecline).toHaveBeenCalledWith(groupId);
    await waitFor(() => {
      expect(routerMock.replace).toHaveBeenCalledWith("/app/groups");
    });
  });

  it("shows Aceitando… on Aceitar while the invitation is being accepted", async () => {
    const user = userEvent.setup();
    seedInvitation();
    mockAccept.mockReturnValueOnce(new Promise(() => {}));
    render(<GroupDetailContent groupId={groupId} />);

    await user.click(screen.getByRole("button", { name: "Aceitar" }));

    const accepting = screen.getByRole("button", { name: "Aceitando…" });
    expect(accepting).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("button", { name: "Recusar" })).toBeDisabled();
  });

  it("shows Recusando… on Recusar while the invitation's consent is checked", async () => {
    const user = userEvent.setup();
    seedInvitation();
    vi.mocked(readInvitationNetForConsent).mockReturnValueOnce(new Promise(() => {}));
    render(<GroupDetailContent groupId={groupId} />);

    await user.click(screen.getByRole("button", { name: "Recusar" }));

    const declining = screen.getByRole("button", { name: "Recusando…" });
    expect(declining).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps the failed group view on screen with its retry pending while the group reloads", async () => {
    const user = userEvent.setup();
    useAppStore.setState({
      hydrated: true,
      me,
      reads: { [groupReadKey(groupId)]: { status: "error", code: "network" } },
    });
    render(<GroupDetailContent groupId={groupId} />);
    vi.mocked(loadGroup).mockImplementationOnce(() => {
      useAppStore.setState({ reads: { [groupReadKey(groupId)]: { status: "loading" } } });
      return new Promise(() => {});
    });

    await user.click(await screen.findByRole("button", { name: /Tentar novamente/ }));

    const retry = screen.getByRole("button", { name: "Tentando…" });
    expect(retry).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Carregando grupo" })).not.toBeInTheDocument();
  });

  it("shows Tentando… on the money card's retry while the group reloads", async () => {
    const user = userEvent.setup();
    seedLoaded();
    useAppStore.setState({ ledgerRead: { [groupId]: FAILED } });
    render(<GroupDetailContent groupId={groupId} />);
    vi.mocked(loadGroup).mockImplementationOnce(() => {
      useAppStore.setState({ ledgerRead: { [groupId]: STALE } });
      return new Promise(() => {});
    });

    await user.click(screen.getByRole("button", { name: "Tentar de novo" }));

    const retry = screen.getByRole("button", { name: "Tentando…" });
    expect(retry).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });
});
