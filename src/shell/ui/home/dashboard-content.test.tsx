import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ScreenRefreshContext } from "@/shared/ui/screen-header-actions";
import { rememberTourFinished } from "@/account/infrastructure/onboarding-tour-storage";
import { InstallContext } from "@/shared/device/install";
import { InstallMomentContext, useInstallVisit, type InstallMoment } from "./use-install-hint";
import type { RoomSummary, OpenRoom, OpenedRoomSummary } from "@/rooms/domain/room";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { LedgerReadStatus } from "@/ledger/domain/read-status";
import type { Me } from "@/people/domain/person";
import { useAppStore } from "@/store/app-store";
import { RequestError } from "@/shared/kernel/request-error";

const mutations = vi.hoisted(() => ({
  recordSettlement: vi.fn(),
}));
vi.mock("@/rooms/application/enter-group-room", () => assignmentRooms);
vi.mock("@/settlements/application/save-payment", () => mutations);

const groupMutations = vi.hoisted(() => ({
  acceptInvitation: vi.fn(),
  declineInvitation: vi.fn(),
  sendNudge: vi.fn(),
  retryNudgeDispatch: vi.fn(),
}));
vi.mock("@/settlements/application/nudge", () => groupMutations);
vi.mock("@/groups/application/answer-invitation", () => groupMutations);

const assignmentRooms = vi.hoisted(() => ({
  enterGroupRoom: vi.fn(),
}));

type ToastMessage = string | ((t: { id: string }) => ReactNode);
const toastError = vi.fn<(message: ToastMessage) => void>();
const toastSuccess = vi.fn();
vi.mock("react-hot-toast", () => ({
  default: {
    error: (message: ToastMessage) => toastError(message),
    success: (message: string) => toastSuccess(message),
    loading: vi.fn(),
    dismiss: vi.fn(),
  },
}));

const pixProps = vi.hoisted(() => ({
  current: null as Record<string, unknown> | null,
}));
vi.mock("@/settlements/ui/pay/pix-qr-modal", () => ({
  PixQrModal: (props: Record<string, unknown>) => {
    pixProps.current = props;
    return <div data-testid="pix-modal" />;
  },
}));

const quickProps = vi.hoisted(() => ({
  current: null as { onChargeConfirmed?: () => void } | null,
}));
vi.mock("@/settlements/ui/charge/quick-charge-modal", () => ({
  QuickChargeModal: (props: { onChargeConfirmed?: () => void }) => {
    quickProps.current = props;
    return <div data-testid="quick-charge-modal" />;
  },
}));

const passkeySupport = vi.hoisted(() => vi.fn<() => boolean>());
vi.mock("@/keys/infrastructure/passkey", () => ({ supportsPasskeyBackup: passkeySupport }));
const accountBackups = vi.hoisted(() => ({
  listPasskeyBackups: vi.fn<() => Promise<{ id: string; createdAt: string }[]>>(),
  createPasskeyBackup: vi.fn(),
}));
vi.mock("@/keys/application/back-up-account", () => accountBackups);

vi.mock("@/shell/ui/home/prompt-row", () => ({ PromptRow: () => <div data-testid="notification-row" /> }));

const router = vi.hoisted(() => ({
  push: vi.fn(),
  prefetch: vi.fn(),
  replace: vi.fn(),
  back: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/app",
}));

vi.mock("@/shared/backend/rpc", () => ({
  getSupabase: () => ({
    auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }) },
  }),
  rpc: vi.fn(),
}));

vi.mock("@/account/application/sign-in-listener", () => ({
  attachAuthListener: () => () => {},
}));

vi.mock("@/account/application/start-up", () => ({
  startUpWhenVisible: () => () => {},
  startUp: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/account/application/live-updates", () => ({
  startLiveUpdates: () => () => {},
}));

vi.mock("@/notifications/application/native-push", () => ({
  invalidateNativeRegistration: vi.fn(),
  registerNativePushToken: vi.fn(),
}));

vi.mock("@/notifications/infrastructure/push-consent", () => ({
  hasNativePushConsent: () => false,
}));

vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string } & React.ComponentProps<"a">) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { DashboardContent } from "./dashboard-content";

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

const carol = { id: "user-2", handle: "carol", name: "Carol Souza", avatarUrl: null, isBot: false };
const dave = { id: "user-3", handle: "dave", name: "Dave Lima", avatarUrl: null, isBot: false };
const meWithPixKey: Me = { ...me };
const READY: LedgerReadStatus = { kind: "ready", lastSeq: 1 };
const FAILED: LedgerReadStatus = { kind: "error", code: "network" };
const LOCKED: LedgerReadStatus = { kind: "locked", blockedAtSeq: 3 };
type SnapshotOverrides = Omit<Partial<GroupSnapshot>, "group"> & {
  group?: Partial<GroupSnapshot["group"]>;
};

function snapshot(overrides: SnapshotOverrides = {}): GroupSnapshot {
  const base: GroupSnapshot = {
    group: {
      id: "g1",
      kind: "group",
      name: "Jantar",
      creatorId: me.id,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00Z",
    },
    dmState: "normal",
    dmCounterparty: null,
    members: [
      { groupId: "g1", userId: me.id, status: "accepted", invitedBy: null, acceptedAt: null, user: me },
      { groupId: "g1", userId: carol.id, status: "accepted", invitedBy: null, acceptedAt: null, user: carol },
      { groupId: "g1", userId: dave.id, status: "accepted", invitedBy: null, acceptedAt: null, user: dave },
    ],
    balances: [],
    guests: [],
    settlements: [],
    recentExpenses: [],
    expenseCount: 0,
    lastEventId: 0,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: "2026-01-02T00:00:00Z",
    pairwiseEdges: [],
    archivedAt: null,
    formerMembers: [],
    formerGuests: [],
    financialHistorySharedAt: null,
  };
  return { ...base, ...overrides, group: { ...base.group, ...overrides.group } };
}

function invitedDmSnapshot(): GroupSnapshot {
  return snapshot({
    group: {
      id: "g-dm",
      kind: "dm",
      name: "",
      creatorId: carol.id,
      dmUserA: me.id,
      dmUserB: carol.id,
    },
    dmState: "normal",
    dmCounterparty: carol,
    members: [
      { groupId: "g-dm", userId: me.id, status: "invited", invitedBy: carol.id, acceptedAt: null, user: me },
      {
        groupId: "g-dm",
        userId: carol.id,
        status: "accepted",
        invitedBy: null,
        acceptedAt: "2026-01-01T00:00:00Z",
        user: carol,
      },
    ],
  });
}

function invitedGroupSnapshot(): GroupSnapshot {
  return snapshot({
    members: [
      { groupId: "g1", userId: me.id, status: "invited", invitedBy: carol.id, acceptedAt: null, user: me },
      {
        groupId: "g1",
        userId: carol.id,
        status: "accepted",
        invitedBy: null,
        acceptedAt: "2026-01-01T00:00:00Z",
        user: carol,
      },
    ],
  });
}

function seedStore(snapshots: GroupSnapshot[], user: Me = me) {
  const groups = Object.fromEntries(snapshots.map((item) => [item.group.id, item]));
  useAppStore.setState({
    hydrated: true,
    me: user,
    groups,
    groupOrder: snapshots.map((item) => item.group.id),
    ledgerRead: Object.fromEntries(snapshots.map((item) => [item.group.id, READY])),
  });
}

function openRoom(overrides: Partial<OpenedRoomSummary & { joined: boolean }> = {}): OpenRoom {
  return {
    id: "room-1",
    groupId: "g1",
    status: "open",
    revision: 1,
    locked: false,
    title: "Conta do churrasco",
    occurredOn: "2026-09-20",
    totalCents: 12000,
    host: carol,
    createdAt: "2026-09-20T12:00:00Z",
    itemCount: 4,
    ownedItemCount: 1,
    claimers: [],
    expenseId: null,
    joined: false,
    ...overrides,
  };
}

function hostedRoom(overrides: Partial<OpenedRoomSummary> = {}): RoomSummary {
  return {
    id: "hosted-1",
    groupId: "g1",
    status: "open",
    revision: 1,
    locked: false,
    title: "Conta hospedada",
    occurredOn: "2026-09-20",
    totalCents: 8000,
    host: me,
    createdAt: "2026-09-21T12:00:00Z",
    itemCount: 4,
    ownedItemCount: 2,
    claimers: [],
    expenseId: null,
    ...overrides,
  };
}

const INSTALL_HINT = "Abra o Dividimos direto da tela inicial";

const NEXT_DAY_MS = 24 * 60 * 60 * 1000;

function MobileDashboard({
  start,
  settled = true,
  free = true,
}: { start: () => Promise<void> } & Partial<Pick<InstallMoment, "settled" | "free">>) {
  const visit = useInstallVisit(true);
  return (
    <InstallContext value={{ browser: "iphone", pending: false, start }}>
      <InstallMomentContext value={visit && { visit, settled, free }}>
        <DashboardContent />
      </InstallMomentContext>
    </InstallContext>
  );
}

const sharedBill = {
  id: "e1",
  groupId: "g1",
  creatorId: me.id,
  status: "active",
  occurredOn: "2026-09-10",
  createdAt: "2026-09-10T00:00:00Z",
  versionNo: 1,
  title: "Almoço",
  merchantName: null,
  expenseType: "single_amount",
  totalCents: 1000,
  myShareCents: 500,
  myPaidCents: 1000,
  participantCount: 2,
} as const;

describe("DashboardContent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    pixProps.current = null;
    quickProps.current = null;
    passkeySupport.mockReturnValue(true);
    accountBackups.listPasskeyBackups.mockResolvedValue([]);
    useAppStore.getState().reset();
  });

  describe("in a phone browser", () => {
    const start = vi.fn<() => Promise<void>>();

    beforeEach(() => {
      localStorage.clear();
      rememberTourFinished(me.id);
      start.mockResolvedValue(undefined);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("keeps install available before a bill and after the one-time hint", () => {
      seedStore([]);
      const first = render(<MobileDashboard start={start} />);
      expect(screen.getByRole("button", { name: "Instalar" })).toBeVisible();
      expect(screen.queryByText(INSTALL_HINT)).toBeNull();
      first.unmount();

      const reloaded = render(<MobileDashboard start={start} />);
      expect(screen.queryByText(INSTALL_HINT)).toBeNull();
      reloaded.unmount();

      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + NEXT_DAY_MS });
      const second = render(<MobileDashboard start={start} />);
      expect(screen.getByText(INSTALL_HINT)).toBeVisible();
      expect(start).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Instalar" }));
      expect(start).toHaveBeenCalledOnce();
      expect(screen.queryByText(INSTALL_HINT)).toBeNull();
      second.unmount();

      render(<MobileDashboard start={start} />);
      expect(screen.queryByText(INSTALL_HINT)).toBeNull();
      expect(screen.getByRole("button", { name: "Instalar" })).toBeVisible();
    });

    it("introduces install when the first shared expense arrives without blocking quick charge", async () => {
      seedStore([snapshot()]);
      render(<MobileDashboard start={start} />);
      expect(screen.queryByText(INSTALL_HINT)).toBeNull();

      act(() => seedStore([snapshot({ recentExpenses: [sharedBill] })]));
      expect(screen.getByText(INSTALL_HINT)).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "Cobrar rápido" }));
      expect(await screen.findByTestId("quick-charge-modal")).toBeVisible();
      expect(screen.queryByText(INSTALL_HINT)).toBeNull();
      expect(start).not.toHaveBeenCalled();
    });

    it("holds the notification row until start-up says whether the hint is due, and keeps the hint through a refresh", () => {
      seedStore([snapshot({ recentExpenses: [sharedBill] })]);
      const { rerender } = render(<MobileDashboard start={start} settled={false} free={false} />);
      expect(screen.queryByTestId("notification-row")).toBeNull();
      expect(screen.queryByText(INSTALL_HINT)).toBeNull();

      rerender(<MobileDashboard start={start} />);
      expect(screen.getByText(INSTALL_HINT)).toBeVisible();
      rerender(<MobileDashboard start={start} settled={false} free={false} />);
      expect(screen.getByText(INSTALL_HINT)).toBeVisible();
      expect(screen.queryByTestId("notification-row")).toBeNull();
    });

    it("saves the hint for the next visit to Início when something else needs an answer", () => {
      seedStore([snapshot({ recentExpenses: [sharedBill] })]);
      const busy = render(<MobileDashboard start={start} free={false} />);
      expect(screen.getByTestId("notification-row")).toBeInTheDocument();
      busy.rerender(<MobileDashboard start={start} />);
      expect(screen.queryByText(INSTALL_HINT)).toBeNull();
      busy.unmount();

      render(<MobileDashboard start={start} />);
      expect(screen.getByText(INSTALL_HINT)).toBeVisible();
    });

    it("counts coming back to the same tab the next day as a second visit", () => {
      seedStore([]);
      render(<MobileDashboard start={start} />);
      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + NEXT_DAY_MS });
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(screen.getByText(INSTALL_HINT)).toBeVisible();
    });

    it("waits for the answer to a copied Pix before introducing install", () => {
      seedStore([snapshot({ recentExpenses: [sharedBill] })]);
      useAppStore.setState({
        copiedPix: [
          { groupId: "g1", counterpartyId: carol.id, copiedAt: new Date().toISOString(), billExpenseId: "e1" },
        ],
      });
      render(<MobileDashboard start={start} />);
      expect(screen.queryByText(INSTALL_HINT)).toBeNull();
    });

    it("never swaps a visible notification row for the hint", () => {
      seedStore([snapshot({ recentExpenses: [sharedBill] })]);
      const offered = (visit: "returning" | null) => (
        <InstallMomentContext value={visit && { visit, settled: true, free: true }}>
          <DashboardContent />
        </InstallMomentContext>
      );
      const { rerender } = render(offered(null));
      expect(screen.getByTestId("notification-row")).toBeInTheDocument();
      rerender(offered("returning"));
      expect(screen.getByTestId("notification-row")).toBeInTheDocument();
      expect(screen.queryByText(INSTALL_HINT)).toBeNull();
    });

    it("does not follow the tour with the hint", () => {
      localStorage.clear();
      seedStore([snapshot({ recentExpenses: [sharedBill] })]);
      const { rerender } = render(<MobileDashboard start={start} />);
      rememberTourFinished(me.id);
      rerender(<MobileDashboard start={start} />);
      expect(screen.queryByText(INSTALL_HINT)).toBeNull();
      expect(screen.getByTestId("notification-row")).toBeInTheDocument();
    });
  });

  it("keeps QR room entry available on first use", () => {
    useAppStore.setState({ hydrated: true, me, groups: {}, groupOrder: [] });
    render(<DashboardContent />);

    expect(screen.getByRole("link", { name: "Entrar em sala" })).toHaveAttribute("href", "/sala");
    expect(screen.getByRole("link", { name: "Criar ou entrar num grupo" })).toHaveAttribute("href", "/app/groups");
    expect(screen.queryByRole("link", { name: "Nova conta" })).not.toBeInTheDocument();
    expect(screen.queryByText(/R\$/)).not.toBeInTheDocument();
    expect(screen.getByText("Escanear nota")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cobrar rápido" })).toBeInTheDocument();
  });

  it("shows an invited DM on a first-use home and wires Aceitar to the invitation", async () => {
    groupMutations.acceptInvitation.mockResolvedValue(true);
    seedStore([invitedDmSnapshot()]);

    render(<DashboardContent />);

    expect(screen.getByRole("heading", { name: /Convites/ })).toBeInTheDocument();
    expect(screen.getByText("Carol Souza")).toBeInTheDocument();
    expect(screen.getByText("Quer conversar com você")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Aceitar convite para conversa com Carol Souza" }));
    await waitFor(() => expect(groupMutations.acceptInvitation).toHaveBeenCalledWith("g-dm"));
  });

  it("opens the conversation and group routes from invitation rows", () => {
    seedStore([invitedDmSnapshot(), invitedGroupSnapshot()]);
    render(<DashboardContent />);

    expect(screen.getByRole("link", { name: /Quer conversar com você/ })).toHaveAttribute(
      "href",
      "/app/conversations/user-2",
    );
    expect(screen.getByRole("link", { name: /Jantar/ })).toHaveAttribute("href", "/app/groups/g1");
  });

  it("swaps the first-use link for the Convites region while an invitation is pending", () => {
    seedStore([invitedGroupSnapshot()]);
    const { unmount } = render(<DashboardContent />);

    expect(screen.getByRole("region", { name: "Convites" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Criar ou entrar num grupo" })).not.toBeInTheDocument();

    unmount();

    seedStore([]);
    render(<DashboardContent />);

    expect(screen.getByRole("link", { name: "Criar ou entrar num grupo" })).toBeInTheDocument();
  });

  it("keeps QR room entry available with populated groups", () => {
    seedStore([snapshot({ balances: [] })]);
    render(<DashboardContent />);

    expect(screen.getByRole("link", { name: "Entrar em sala" })).toHaveAttribute("href", "/sala");
  });

  it("offers a new bill and shows no amounts once all balances are settled", () => {
    seedStore([snapshot({ balances: [] })]);
    render(<DashboardContent />);
    const hero = within(screen.getByRole("region", { name: "Seu saldo" }));
    expect(hero.getByText("Tudo acertado")).toBeInTheDocument();
    expect(hero.getByRole("link", { name: "Nova conta" })).toHaveAttribute("href", "/app/bill/new");
    expect(hero.queryByText(/R\$/)).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /Pra acertar/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /você deve|te deve/ })).not.toBeInTheDocument();
  });

  it("does not read as settled when open debts cancel each other out", () => {
    seedStore([
      snapshot({
        balances: [
          { kind: "user", participantId: me.id, netCents: -5000 },
          { kind: "user", participantId: carol.id, netCents: 5000 },
        ],
      }),
      snapshot({
        group: { id: "g2", name: "Almoço" },
        balances: [
          { kind: "user", participantId: me.id, netCents: 5000 },
          { kind: "user", participantId: dave.id, netCents: -5000 },
        ],
      }),
    ]);
    render(<DashboardContent />);

    const hero = within(screen.getByRole("region", { name: "Seu saldo" }));
    expect(hero.getByText(/^R\$\s*0,00$/)).toBeInTheDocument();
    expect(hero.queryByText("Tudo acertado")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Pra acertar 2" })).toBeInTheDocument();
  });

  it("lists what to pay before what to collect, each with its action", () => {
    seedStore([
      snapshot({
        balances: [
          { kind: "user", participantId: me.id, netCents: -5000 },
          { kind: "user", participantId: carol.id, netCents: 5000 },
        ],
      }),
      snapshot({
        group: { id: "g2", name: "Almoço" },
        members: [
          { groupId: "g2", userId: me.id, status: "accepted", invitedBy: null, acceptedAt: null, user: me },
          { groupId: "g2", userId: dave.id, status: "accepted", invitedBy: null, acceptedAt: null, user: dave },
        ],
        balances: [
          { kind: "user", participantId: me.id, netCents: 3000 },
          { kind: "user", participantId: dave.id, netCents: -3000 },
        ],
      }),
    ]);
    render(<DashboardContent />);

    expect(screen.getByRole("heading", { name: "Pra acertar 2" })).toBeInTheDocument();
    const rows = screen.getAllByRole("button", { name: /você deve|te deve/ });
    expect(rows.map((row) => row.getAttribute("aria-label")?.replace(/\s/g, " "))).toEqual([
      "Carol Souza, você deve R$ 50,00, Jantar, Pagar",
      "Dave Lima, te deve R$ 30,00, Almoço, Cobrar",
    ]);
  });

  it("renders up to 3 recent bills with Ver todas link when bills exist", () => {
    seedStore([
      snapshot({
        group: { id: "g1", name: "Praia" },
        balances: [],
      }),
    ]);
    useAppStore.setState({
      expenses: {
        e1: {
          id: "e1",
          groupId: "g1",
          creatorId: me.id,
          status: "active",
          occurredOn: "2026-09-10",
          createdAt: "2026-09-10T00:00:00Z",
          versionNo: 1,
          title: "Churrasco",
          merchantName: null,
          expenseType: "single_amount",
          totalCents: 23690,
          myShareCents: 7897,
          myPaidCents: 23690,
          participantCount: 3,
        },
        e2: {
          id: "e2",
          groupId: "g1",
          creatorId: me.id,
          status: "deleted",
          occurredOn: "2026-09-11",
          createdAt: "2026-09-11T00:00:00Z",
          versionNo: 1,
          title: "Cancelado",
          merchantName: null,
          expenseType: "single_amount",
          totalCents: 4850,
          myShareCents: 2425,
          myPaidCents: 0,
          participantCount: 2,
        },
        e3: {
          id: "e3",
          groupId: "g1",
          creatorId: me.id,
          status: "active",
          occurredOn: "2026-09-12",
          createdAt: "2026-09-12T00:00:00Z",
          versionNo: 1,
          title: "Uber",
          merchantName: null,
          expenseType: "single_amount",
          totalCents: 4850,
          myShareCents: 2425,
          myPaidCents: 0,
          participantCount: 2,
        },
        e4: {
          id: "e4",
          groupId: "g1",
          creatorId: me.id,
          status: "active",
          occurredOn: "2026-09-13",
          createdAt: "2026-09-13T00:00:00Z",
          versionNo: 1,
          title: "Padaria",
          merchantName: null,
          expenseType: "single_amount",
          totalCents: 2000,
          myShareCents: 1000,
          myPaidCents: 2000,
          participantCount: 2,
        },
        e5: {
          id: "e5",
          groupId: "g1",
          creatorId: me.id,
          status: "active",
          occurredOn: "2026-09-14",
          createdAt: "2026-09-14T00:00:00Z",
          versionNo: 1,
          title: "Cinema",
          merchantName: null,
          expenseType: "single_amount",
          totalCents: 6000,
          myShareCents: 3000,
          myPaidCents: 6000,
          participantCount: 2,
        },
      },
      myExpenses: { ids: ["e1", "e2", "e3", "e4", "e5"], cursor: null, complete: true, total: 5 },
    });
    render(<DashboardContent />);

    expect(screen.getByText("Tudo acertado")).toBeInTheDocument();
    expect(screen.getByText("Contas recentes")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ver todas" })).toHaveAttribute("href", "/app/bills");
    expect(screen.getByText("Churrasco")).toBeInTheDocument();
    expect(screen.getByText("Uber")).toBeInTheDocument();
    expect(screen.getByText("Padaria")).toBeInTheDocument();
    expect(screen.queryByText("Cancelado")).not.toBeInTheDocument();
    expect(screen.queryByText("Cinema")).not.toBeInTheDocument();
  });

  it("does not render Contas recentes section when myExpenses is empty", () => {
    useAppStore.setState({ hydrated: true, me, groups: {}, groupOrder: [] });
    render(<DashboardContent />);

    expect(screen.queryByText("Contas recentes")).not.toBeInTheDocument();
  });

  it("merges hosted rooms and rooms opened by others under one Salas abertas section", () => {
    seedStore([snapshot()]);
    useAppStore.setState({
      hostedAssignmentRooms: [hostedRoom({ id: "room-mine", groupId: "g1", title: "Minha churrasqueira" })],
      openAssignmentRoomsByGroupId: {
        g1: [openRoom({ id: "room-1", groupId: "g1", host: carol, title: "Conta da pizzaria" })],
      },
    });
    render(<DashboardContent />);

    const section = screen.getByRole("region", { name: "Salas abertas" });
    expect(within(section).getByRole("heading", { name: /Salas abertas/ })).toBeInTheDocument();
    expect(within(section).getByRole("link", { name: /Minha churrasqueira/ })).toHaveAttribute(
      "href",
      "/room/room-mine",
    );
    expect(within(section).getByRole("button", { name: /Conta da pizzaria/ })).toBeInTheDocument();
  });

  it("opens each room with its own groupId when its row is clicked", async () => {
    assignmentRooms.enterGroupRoom.mockResolvedValue(undefined);
    seedStore([
      snapshot(),
      snapshot({
        group: { id: "g2", name: "Praia" },
        members: [
          { groupId: "g2", userId: me.id, status: "accepted", invitedBy: null, acceptedAt: null, user: me },
          { groupId: "g2", userId: dave.id, status: "accepted", invitedBy: null, acceptedAt: null, user: dave },
        ],
      }),
    ]);
    useAppStore.setState({
      openAssignmentRoomsByGroupId: {
        g1: [openRoom({ id: "room-1", groupId: "g1", host: carol, title: "Conta da pizzaria" })],
        g2: [openRoom({ id: "room-2", groupId: "g2", host: dave, title: "Conta da praia" })],
      },
    });
    const { unmount } = render(<DashboardContent />);

    fireEvent.click(screen.getByRole("button", { name: /Conta da pizzaria/ }));
    await waitFor(() => {
      expect(assignmentRooms.enterGroupRoom).toHaveBeenCalledWith({ groupId: "g1", roomId: "room-1" });
    });

    unmount();
    render(<DashboardContent />);
    fireEvent.click(screen.getByRole("button", { name: /Conta da praia/ }));
    await waitFor(() => {
      expect(assignmentRooms.enterGroupRoom).toHaveBeenCalledWith({ groupId: "g2", roomId: "room-2" });
    });
  });

  it("keeps the skeleton visible before hydration", () => {
    useAppStore.setState({ hydrated: false, me });
    render(<DashboardContent />);

    expect(screen.queryByRole("link", { name: "Seu perfil" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("status", { name: "Carregando" }).length).toBeGreaterThan(0);
  });

  it("matches net and direction totals to the displayed debt rows", () => {
    seedStore([
      snapshot({
        balances: [
          { kind: "user", participantId: me.id, netCents: -5000 },
          { kind: "user", participantId: carol.id, netCents: 5000 },
        ],
      }),
      snapshot({
        group: { id: "g2", name: "Almoço" },
        members: [
          { groupId: "g2", userId: me.id, status: "accepted", invitedBy: null, acceptedAt: null, user: me },
          { groupId: "g2", userId: dave.id, status: "accepted", invitedBy: null, acceptedAt: null, user: dave },
        ],
        balances: [
          { kind: "user", participantId: me.id, netCents: 3000 },
          { kind: "user", participantId: dave.id, netCents: -3000 },
        ],
      }),
    ]);
    render(<DashboardContent />);

    expect(screen.getByRole("heading", { name: "Início", level: 1 })).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Seu saldo" })).getByRole("link", { name: "Seu perfil" }),
    ).toHaveAttribute("href", "/app/profile");
    expect(screen.getByText(/20,00/)).toBeInTheDocument();
    expect(screen.getAllByText(/50,00/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/30,00/).length).toBeGreaterThan(0);
  });

  it("holds the hero total while a group loads and lists debts only from ready groups", () => {
    seedStore([
      snapshot({
        balances: [
          { kind: "user", participantId: me.id, netCents: -5000 },
          { kind: "user", participantId: carol.id, netCents: 5000 },
        ],
      }),
      snapshot({
        group: { id: "g2", name: "Almoço" },
        members: [
          { groupId: "g2", userId: me.id, status: "accepted", invitedBy: null, acceptedAt: null, user: me },
          { groupId: "g2", userId: dave.id, status: "accepted", invitedBy: null, acceptedAt: null, user: dave },
        ],
        balances: [
          { kind: "user", participantId: me.id, netCents: 3000 },
          { kind: "user", participantId: dave.id, netCents: -3000 },
        ],
      }),
    ]);
    useAppStore.setState({ ledgerRead: { g1: READY } });
    render(<DashboardContent />);

    const hero = screen.getByRole("region", { name: "Seu saldo" });
    expect(within(hero).getByText("Carregando saldos")).toBeInTheDocument();
    expect(within(hero).queryByText(/R\$/)).not.toBeInTheDocument();
    expect(screen.queryByText("Tudo acertado")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Carol Souza, você deve/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Dave Lima, te deve/ })).not.toBeInTheDocument();

    act(() => {
      useAppStore.setState({ ledgerRead: { g1: READY, g2: READY } });
    });

    expect(within(hero).getByText("Seu saldo")).toBeInTheDocument();
    expect(within(hero).getByText(/^−R\$\s*20,00$/)).toHaveClass("text-destructive-text");
    expect(screen.getByRole("button", { name: /Dave Lima, te deve/ })).toBeInTheDocument();
  });

  it.each([
    ["error", FAILED],
    ["locked", LOCKED],
  ] as const)("shows no total and no debt rows while a group's money is %s", (_kind, read) => {
    seedStore([
      snapshot({
        balances: [
          { kind: "user", participantId: me.id, netCents: -5000 },
          { kind: "user", participantId: carol.id, netCents: 5000 },
        ],
      }),
    ]);
    useAppStore.setState({ ledgerRead: { g1: read } });
    render(<DashboardContent />);

    const hero = screen.getByRole("region", { name: "Seu saldo" });
    expect(within(hero).getByText("Alguns grupos não abriram")).toBeInTheDocument();
    expect(within(hero).queryByText(/R\$/)).not.toBeInTheDocument();
    expect(screen.queryByText("Tudo acertado")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Carol Souza, você deve/ })).not.toBeInTheDocument();
  });

  it("keeps the screen refresh as the retry while a group's money failed to open", () => {
    const refresh = vi.fn();
    seedStore([snapshot()]);
    useAppStore.setState({ ledgerRead: { g1: FAILED } });
    render(
      <ScreenRefreshContext.Provider value={{ refreshing: false, refresh }}>
        <DashboardContent />
      </ScreenRefreshContext.Provider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Atualizar" }));
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("opens the pay Pix flow from a payable row and records its direction", async () => {
    mutations.recordSettlement.mockResolvedValue({});
    seedStore([
      snapshot({
        balances: [
          { kind: "user", participantId: me.id, netCents: -5000 },
          { kind: "user", participantId: carol.id, netCents: 5000 },
        ],
      }),
    ]);
    render(<DashboardContent />);

    fireEvent.click(screen.getByRole("button", { name: /Carol Souza, você deve/ }));
    fireEvent.click(screen.getByRole("button", { name: "Pagar via Pix" }));

    await waitFor(() => expect(pixProps.current).not.toBeNull());
    expect(pixProps.current?.recipientUserId).toBe(carol.id);
    expect(pixProps.current?.groupId).toBe("g1");
    expect(pixProps.current?.recipientName).toBe(carol.name);
    expect(pixProps.current?.mode).toBe("pay");

    const onMarkPaid = pixProps.current?.onMarkPaid as (cents: number, operationId: string) => Promise<void>;
    await onMarkPaid(3000, "pix-operation");
    expect(mutations.recordSettlement).toHaveBeenCalledWith({
      groupId: "g1",
      operationId: "pix-operation",
      from: { kind: "user", id: me.id },
      toUserId: carol.id,
      amountCents: 3000,
    });
  });

  it("asks about a copied Pix until it was paid or sent away", async () => {
    seedStore([
      snapshot({
        balances: [
          { kind: "user", participantId: me.id, netCents: -5000 },
          { kind: "user", participantId: carol.id, netCents: 5000 },
        ],
      }),
    ]);
    useAppStore.getState().noteCopiedPix({
      groupId: "g1",
      counterpartyId: carol.id,
      cents: 2500,
      copiedAt: new Date().toISOString(),
    });
    render(<DashboardContent />);

    expect(screen.getByText(/^Pagou R\$\s25,00 pra Carol\?$/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Já paguei" }));
    await waitFor(() =>
      expect(pixProps.current).toMatchObject({
        counterpartyId: carol.id,
        mode: "pay",
        resume: { cents: 2500 },
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Agora não" }));
    expect(screen.queryByText(/pra Carol\?$/)).not.toBeInTheDocument();
    expect(useAppStore.getState().copiedPix).toEqual([]);
  });

  it.each([
    ["the copied amount is known, to that bill", { cents: 2500 }, "bill-1"],
    ["the copied amount is unknown, to no bill", {}, undefined],
  ])("records a confirmed copied Pix, when %s", async (_when, amount, billId) => {
    seedStore([
      snapshot({
        balances: [
          { kind: "user", participantId: me.id, netCents: -5000 },
          { kind: "user", participantId: carol.id, netCents: 5000 },
        ],
      }),
    ]);
    useAppStore.getState().noteCopiedPix({
      groupId: "g1",
      counterpartyId: carol.id,
      billExpenseId: "bill-1",
      copiedAt: new Date().toISOString(),
      ...amount,
    });
    render(<DashboardContent />);

    fireEvent.click(screen.getByRole("button", { name: "Já paguei" }));
    await waitFor(() => expect(pixProps.current).not.toBeNull());
    const onMarkPaid = pixProps.current?.onMarkPaid as (cents: number, operationId: string) => Promise<void>;
    await onMarkPaid(2500, "pix-operation");

    expect(mutations.recordSettlement).toHaveBeenCalledWith({
      groupId: "g1",
      operationId: "pix-operation",
      from: { kind: "user", id: me.id },
      toUserId: carol.id,
      amountCents: 2500,
      billId,
    });
  });

  it("opens collect Pix with the viewer as merchant", async () => {
    seedStore([
      snapshot({
        balances: [
          { kind: "user", participantId: me.id, netCents: 5000 },
          { kind: "user", participantId: carol.id, netCents: -5000 },
        ],
      }),
    ]);
    render(<DashboardContent />);

    fireEvent.click(screen.getByRole("button", { name: /Carol Souza, te deve/ }));
    fireEvent.click(screen.getByRole("button", { name: "Cobrar via Pix" }));

    await waitFor(() => expect(pixProps.current).not.toBeNull());
    expect(pixProps.current?.recipientUserId).toBe(me.id);
    expect(pixProps.current?.groupId).toBe("g1");
    expect(pixProps.current?.mode).toBe("collect");
  });

  it("exposes nudge and quick charge from a receivable dialog", async () => {
    groupMutations.sendNudge.mockResolvedValue({
      ack: { groupId: "g1", ledgerVersion: 1, eventId: 10 },
      delivery: "delivered",
    });
    seedStore(
      [
        snapshot({
          balances: [
            { kind: "user", participantId: me.id, netCents: 5000 },
            { kind: "user", participantId: carol.id, netCents: -5000 },
          ],
        }),
      ],
      meWithPixKey,
    );
    render(<DashboardContent />);

    fireEvent.click(screen.getByRole("button", { name: /Carol Souza, te deve/ }));
    expect(screen.getByRole("button", { name: "Cobrar via Pix" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Lembrar" }));
    await waitFor(() => {
      expect(groupMutations.sendNudge).toHaveBeenCalledWith("g1", carol.id);
      expect(toastSuccess).toHaveBeenCalledWith("Lembrete enviado");
    });
    // The button has to show the reminder landed; otherwise people tap again.
    expect(screen.getByRole("button", { name: "Lembrete enviado" })).toBeDisabled();
  });

  it.each([
    { case: "without a backup", supported: true, backups: [], offered: true },
    {
      case: "with a backup",
      supported: true,
      backups: [{ id: "b1", createdAt: "2026-11-26T12:00:00.000Z" }],
      offered: false,
    },
    { case: "in the native apps", supported: false, backups: [], offered: false },
  ])(
    "opens quick charge and offers a backup passkey only after a confirmed charge, $case",
    async ({ supported, backups, offered }) => {
      passkeySupport.mockReturnValue(supported);
      accountBackups.listPasskeyBackups.mockResolvedValue(backups);
      seedStore([snapshot()], meWithPixKey);
      render(<DashboardContent />);

      fireEvent.click(screen.getByRole("button", { name: "Cobrar rápido" }));
      await waitFor(() => expect(quickProps.current).not.toBeNull());
      expect(screen.queryByRole("heading", { name: "Proteja suas contas" })).not.toBeInTheDocument();
      await act(async () => quickProps.current?.onChargeConfirmed?.());
      expect(screen.queryAllByRole("heading", { name: "Proteja suas contas" })).toHaveLength(offered ? 1 : 0);
    },
  );

  it("does not claim success when the nudge reached nobody", async () => {
    groupMutations.sendNudge.mockResolvedValue({
      ack: { groupId: "g1", ledgerVersion: 1, eventId: 11 },
      delivery: "failed",
    });
    seedStore(
      [
        snapshot({
          balances: [
            { kind: "user", participantId: me.id, netCents: 5000 },
            { kind: "user", participantId: carol.id, netCents: -5000 },
          ],
        }),
      ],
      meWithPixKey,
    );
    render(<DashboardContent />);

    fireEvent.click(screen.getByRole("button", { name: /Carol Souza, te deve/ }));
    fireEvent.click(screen.getByRole("button", { name: "Lembrar" }));

    await waitFor(() => {
      expect(groupMutations.sendNudge).toHaveBeenCalledWith("g1", carol.id);
    });
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalled();
  });

  it("shows the reminder as sending while its retry from the toast runs", async () => {
    groupMutations.sendNudge.mockResolvedValue({
      ack: { groupId: "g1", ledgerVersion: 1, eventId: 12 },
      delivery: "failed",
    });
    const retry = Promise.withResolvers<"delivered">();
    groupMutations.retryNudgeDispatch.mockReturnValueOnce(retry.promise);
    seedStore(
      [
        snapshot({
          balances: [
            { kind: "user", participantId: me.id, netCents: 5000 },
            { kind: "user", participantId: carol.id, netCents: -5000 },
          ],
        }),
      ],
      meWithPixKey,
    );
    render(<DashboardContent />);

    fireEvent.click(screen.getByRole("button", { name: /Carol Souza, te deve/ }));
    fireEvent.click(screen.getByRole("button", { name: "Lembrar" }));
    await waitFor(() => expect(toastError).toHaveBeenCalled());

    const retryToast = toastError.mock.lastCall?.[0];
    render(<>{typeof retryToast === "function" ? retryToast({ id: "toast-12" }) : null}</>);
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));

    expect(groupMutations.retryNudgeDispatch).toHaveBeenCalledWith(12, "g1");
    expect(screen.getByRole("button", { name: "Enviando…" })).toBeDisabled();

    await act(async () => retry.resolve("delivered"));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Lembrete enviado"));
    expect(screen.getByRole("button", { name: "Lembrete enviado" })).toBeDisabled();
  });

  it("keeps the reminder spent when the server reports a cooldown", async () => {
    groupMutations.sendNudge.mockRejectedValue(new RequestError("nudge_cooldown"));
    seedStore(
      [
        snapshot({
          balances: [
            { kind: "user", participantId: me.id, netCents: 5000 },
            { kind: "user", participantId: carol.id, netCents: -5000 },
          ],
        }),
      ],
      meWithPixKey,
    );
    render(<DashboardContent />);

    fireEvent.click(screen.getByRole("button", { name: /Carol Souza, te deve/ }));
    fireEvent.click(screen.getByRole("button", { name: "Lembrar" }));

    await waitFor(() => {
      expect(toastError).toHaveBeenCalledWith("Você já lembrou essa pessoa hoje.");
    });
    expect(screen.getByRole("button", { name: "Lembrete enviado" })).toBeDisabled();
  });

  it.each([{ kind: "missing" }, { kind: "invalid" }] as const)(
    "opens the missing-key dialog from Cobrar rápido when own Pix is $kind",
    (status) => {
      useAppStore.setState({ ownPix: status });
      seedStore([
        snapshot({
          balances: [
            { kind: "user", participantId: me.id, netCents: 5000 },
            { kind: "user", participantId: carol.id, netCents: -5000 },
          ],
        }),
      ]);
      render(<DashboardContent />);

      const charge = screen.getByRole("button", { name: "Cobrar rápido" });
      expect(charge).toBeEnabled();
      fireEvent.click(charge);

      expect(screen.getByRole("dialog", { name: "Chave Pix" })).toHaveAccessibleDescription(
        "Pra receber, você precisa de uma chave Pix.",
      );
      fireEvent.click(screen.getByRole("button", { name: "Fechar diálogo" }));
      expect(screen.queryByText("Pra receber, você precisa de uma chave Pix.")).not.toBeInTheDocument();
    },
  );

  it.each([{ kind: "loading" }, { kind: "ready", type: "email", hint: "a**@test.com" }] as const)(
    "opens quick charge from Cobrar rápido when own Pix is $kind",
    async (status) => {
      useAppStore.setState({ ownPix: status });
      seedStore([
        snapshot({
          balances: [
            { kind: "user", participantId: me.id, netCents: 5000 },
            { kind: "user", participantId: carol.id, netCents: -5000 },
          ],
        }),
      ]);
      render(<DashboardContent />);

      fireEvent.click(screen.getByRole("button", { name: "Cobrar rápido" }));

      await waitFor(() => expect(quickProps.current).not.toBeNull());
      expect(screen.queryByText("Pra receber, você precisa de uma chave Pix.")).not.toBeInTheDocument();
    },
  );

  it("keeps guest rows free of Pix and nudge actions", () => {
    seedStore([
      snapshot({
        balances: [
          { kind: "user", participantId: me.id, netCents: -4000 },
          { kind: "guest", participantId: "guest-1", netCents: 4000 },
        ],
        guests: [{ id: "guest-1", displayName: "Bruno Convidado", expenseId: "e1" }],
      }),
    ]);
    render(<DashboardContent />);

    fireEvent.click(screen.getByRole("button", { name: /Bruno Convidado, você deve/ }));
    expect(screen.getAllByText("Convidado").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Pagar via Pix" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cobrar via Pix" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Recebi do convidado" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Lembrar" })).not.toBeInTheDocument();
  });

  it("records an above-cap guest receipt only after choosing the override", async () => {
    mutations.recordSettlement.mockResolvedValue({});
    seedStore([
      snapshot({
        balances: [
          { kind: "guest", participantId: "guest-1", netCents: -4000 },
          { kind: "user", participantId: me.id, netCents: 4000 },
        ],
        guests: [{ id: "guest-1", displayName: "Bruno Convidado", expenseId: "e1" }],
      }),
    ]);
    render(<DashboardContent />);
    fireEvent.click(screen.getByRole("button", { name: /Bruno Convidado, te deve/ }));
    fireEvent.click(screen.getByRole("button", { name: "Recebi do convidado" }));

    const sheet = screen.getByRole("dialog", { name: "Registrar recebimento" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Outro valor" }));
    fireEvent.click(within(sheet).getByRole("button", { name: /^Digitar outro valor/ }));
    fireEvent.change(within(sheet).getByRole("textbox", { name: "Valor recebido" }), { target: { value: "45,00" } });
    expect(within(sheet).getByRole("button", { name: /^Registrar/ })).toBeDisabled();
    fireEvent.click(within(sheet).getByRole("button", { name: "Recebi a mais" }));
    const amount = within(sheet).getByRole("textbox", { name: "Valor recebido" });
    expect(
      within(sheet).getByText("Se passar do que o convidado deve no grupo, a diferença vira crédito pra ele."),
    ).toBeVisible();
    fireEvent.change(amount, { target: { value: "45,01" } });
    fireEvent.click(within(sheet).getByRole("button", { name: /^Registrar/ }));

    await waitFor(() =>
      expect(mutations.recordSettlement).toHaveBeenCalledExactlyOnceWith({
        groupId: "g1",
        operationId: expect.any(String),
        from: { kind: "guest", id: "guest-1" },
        toUserId: me.id,
        amountCents: 4501,
        allowOverpay: true,
      }),
    );
  });

  it("displays the frozen balance of a former guest as a static row", () => {
    seedStore([
      snapshot({
        balances: [
          { kind: "guest", participantId: "guest-1", netCents: -4000 },
          { kind: "user", participantId: me.id, netCents: 4000 },
        ],
        formerGuests: [{ id: "guest-1", displayName: "Bruno Convidado", expenseId: "e1" }],
      }),
    ]);
    render(<DashboardContent />);
    expect(screen.getByText("Bruno Convidado")).toBeVisible();
    expect(screen.getByText("Saldo congelado")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Bruno Convidado/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Recebi do convidado" })).not.toBeInTheDocument();
  });

  it("keeps a former member's debt row free of pay and collect actions", () => {
    seedStore([
      snapshot({
        members: [
          { groupId: "g1", userId: me.id, status: "accepted", invitedBy: null, acceptedAt: null, user: me },
          { groupId: "g1", userId: dave.id, status: "accepted", invitedBy: null, acceptedAt: null, user: dave },
        ],
        balances: [
          { kind: "user", participantId: me.id, netCents: -5000 },
          { kind: "user", participantId: carol.id, netCents: 5000 },
        ],
        formerMembers: [carol],
        formerGuests: [],
      }),
    ]);
    render(<DashboardContent />);

    fireEvent.click(screen.getByRole("button", { name: /Carol Souza, você deve/ }));

    expect(screen.getAllByText("saiu do grupo").length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: "Ver grupo" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pagar via Pix" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cobrar via Pix" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Lembrar" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Abrir conversa" })).not.toBeInTheDocument();
  });
});
