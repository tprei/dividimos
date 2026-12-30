import { render, screen, fireEvent, act, waitFor } from "@testing-library/react";
import { runInThisContext } from "node:vm";
import type { LinkProps } from "next/link";
import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from "vitest";
import { haptics } from "@/shared/device/haptics";
import { useAppStore } from "@/store/app-store";
import { clearHeldNotificationDestination } from "@/notifications/domain/notification-destination";
import { RequestError } from "@/shared/kernel/request-error";
import { unlockAccountKeys } from "@/keys/application/unlock-account";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { Me } from "@/people/domain/person";
import { AppShell } from "./app-shell";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { loadGroupKeys } from "@/keys/application/load-group-keys";
import { useKeyStore } from "@/keys/application/keys-store";
import type * as EncryptedLedgerRefreshModule from "@/groups/application/read-group";
import type * as PixVaultSyncModule from "@/settlements/application/keep-pix-shared";
import { startNewSession, type Session } from "@/shared/backend/session";
import { announceNavigationStart } from "@/shared/device/navigation-start";
import { INSTALL_BOOT_SCRIPT } from "@/shared/device/install-boot-script";
import { InstallMomentContext } from "@/shell/ui/home/use-install-hint";

const mockRouter = {
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
};
const mockPathname = vi.fn(() => "/app");

vi.mock("next/navigation", () => ({
  useRouter: () => mockRouter,
  usePathname: () => mockPathname(),
}));

vi.mock("next/link", () => ({
  default: function MockLink({ href, onClick, children, ...rest }: LinkProps & { children?: ReactNode }) {
    return (
      <a
        {...rest}
        href={typeof href === "string" ? href : (href.href ?? undefined)}
        onClick={(event) => {
          onClick?.(event);
          event.preventDefault();
          announceNavigationStart(String(href));
        }}
      >
        {children}
      </a>
    );
  },
}));

vi.mock("@/shell/ui/frame/route-skeleton", async () => {
  const { useContext } = await import("react");
  const { InstallContext } = await import("@/shared/device/install");
  const { useScreenBack } = await import("@/shared/ui/screen-header-actions");
  function RouteSkeleton({ pathname }: { pathname: string }) {
    const goBack = useScreenBack();
    const install = useContext(InstallContext);
    return (
      <div data-testid="route-skeleton">
        {pathname}
        <button onClick={goBack}>Voltar</button>
        {install && <button>Instalar</button>}
      </div>
    );
  }
  return {
    routeSkeletonFor: (pathname: string) =>
      pathname.startsWith("/app") ? <RouteSkeleton pathname={pathname} /> : null,
  };
});

const mockKeyboardVisible = vi.fn(() => false);

vi.mock("@/shared/ui/miniature", () => ({
  Miniature: ({ kind }: { kind: string }) => <i data-testid={`miniature-${kind}`} />,
  preloadMiniature: vi.fn(),
}));
vi.mock("@/shared/device/use-app-viewport", () => ({
  useAppViewport: () => ({ keyboardOpen: mockKeyboardVisible() }),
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

const mockRunBootstrap = vi.fn(() => Promise.resolve());
const mockAttachVisibilityRefresh = vi.fn<(onError: (error: unknown) => void) => () => void>(() => vi.fn());

vi.mock("@/account/application/start-up", () => ({
  startUpWhenVisible: (onError: (error: unknown) => void) => mockAttachVisibilityRefresh(onError),
  startUp: () => mockRunBootstrap(),
}));

const mockStartRealtime = vi.fn(() => vi.fn());

vi.mock("@/account/application/live-updates", () => ({
  startLiveUpdates: () => mockStartRealtime(),
}));

const mockAttachAuthListener = vi.fn<(onSignedOut: () => void, onError: (error: unknown) => void) => () => void>(() =>
  vi.fn(),
);

const mockIsDeletionEpoch = vi.fn<(session: Session) => boolean>(() => false);

const mockCurrentSessionUserId = vi.fn<() => Promise<string | null>>();
// The startup session read defaults to the seeded account; tests that need
// another subject, or none yet, override it per case.
mockCurrentSessionUserId.mockResolvedValue("user-1");

vi.mock("@/account/application/sign-in-listener", () => ({
  attachAuthListener: (cb: () => void, onError: (error: unknown) => void) => mockAttachAuthListener(cb, onError),
  currentSessionUserId: () => mockCurrentSessionUserId(),
  isDeletionSession: (session: Session) => mockIsDeletionEpoch(session),
}));

const deletionMocks = vi.hoisted(() => {
  class AccountLocalWipeError extends Error {
    readonly causes: unknown[];

    constructor(causes: unknown[]) {
      super("local wipe failed");
      this.name = "AccountLocalWipeError";
      this.causes = causes;
    }
  }
  class AccountDeletionOutcomeUnknownError extends Error {}
  return { deleteAccount: vi.fn(), AccountLocalWipeError, AccountDeletionOutcomeUnknownError };
});

vi.mock("@/account/application/delete-account", () => deletionMocks);

vi.mock("@/keys/application/unlock-account", () => ({
  unlockAccountKeys: vi.fn(async () => {}),
}));
vi.mock("@/keys/application/load-group-keys", () => ({
  loadGroupKeys: vi.fn(async () => {}),
}));
const mockRefreshLockedLedgers = vi.fn(async () => {});
const mockPaintCachedLedgers = vi.fn(async () => {});
const mockDetachPixVaultSync = vi.fn();
const mockAttachPixVaultSync = vi.fn(() => mockDetachPixVaultSync);
vi.mock("@/groups/application/read-group", async (importOriginal) => ({
  ...(await importOriginal<typeof EncryptedLedgerRefreshModule>()),
  showCachedGroups: () => mockPaintCachedLedgers(),
}));
vi.mock("@/conversations/application/load-locked-groups", async (importOriginal) => ({
  ...(await importOriginal<typeof EncryptedLedgerRefreshModule>()),
  loadLockedGroups: () => mockRefreshLockedLedgers(),
}));
vi.mock("@/settlements/application/keep-pix-shared", async (importOriginal) => ({
  ...(await importOriginal<typeof PixVaultSyncModule>()),
  attachPixVaultSync: () => mockAttachPixVaultSync(),
}));

let mockNativePlatform = false;

type TapAction = { notification?: { data?: { url?: unknown } } };
type TapHandler = (action: TapAction) => void;
let tapHandler: TapHandler | null = null;

const mockPushAddListener = vi.fn((event: string, handler: TapHandler) => {
  if (event === "pushNotificationActionPerformed") tapHandler = handler;
  return Promise.resolve({ remove: vi.fn().mockResolvedValue(undefined) });
});

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => mockNativePlatform,
    getPlatform: () => "web",
    isPluginAvailable: () => false,
  },
  registerPlugin: () => ({}),
}));

vi.mock("@capacitor/push-notifications", () => ({
  PushNotifications: {
    addListener: (...args: unknown[]) => mockPushAddListener(args[0] as string, args[1] as TapHandler),
  },
}));

const mockMe: Me = {
  id: "user-1",
  handle: "alice",
  name: "Alice Test",
  avatarUrl: null,
  isBot: false,
  email: "alice@example.com",
  onboarded: true,
  notificationPreferences: { expenses: true, settlements: false },
};

beforeEach(() => {
  localStorage.setItem("dividimos_tour_completed_user-1", "true");
});

describe("AppShell hydration & auth lifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPathname.mockReturnValue("/app");
    useAppStore.setState({
      hydrated: false,
      me: null,
      groups: {},
      groupOrder: [],
      bootstrapStatus: "idle",
      bootstrapErrorCode: null,
      lastBootstrappedAccountId: null,
    });
  });

  afterEach(() => {
    useKeyStore.getState().reset();
  });

  it("shows the opened screen's skeleton and the tabs before hydration, and omits children", () => {
    mockPathname.mockReturnValue("/app/groups/g1");
    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );

    expect(screen.getByTestId("route-skeleton")).toHaveTextContent("/app/groups/g1");
    expect(screen.queryByText("content")).toBeNull();
    expect(screen.getByRole("navigation", { name: "Navegação principal" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Notificações/ })).toBeNull();
  });

  it("renders children when hydrated with an onboarded user", () => {
    useAppStore.setState({
      hydrated: true,
      me: mockMe,
      bootstrapStatus: "ready",
      lastBootstrappedAccountId: mockMe.id,
    });

    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );

    expect(screen.getByText("content")).toBeDefined();
    expect(screen.queryByTestId("route-skeleton")).toBeNull();
  });

  it("shows a skeleton, not the app, when no bootstrap succeeded for this account", () => {
    // A persisted profile from a previous account must not unlock the app.
    useAppStore.setState({
      hydrated: true,
      me: mockMe,
      bootstrapStatus: "loading",
      lastBootstrappedAccountId: "someone-else",
    });

    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );

    expect(screen.getByTestId("route-skeleton")).toBeDefined();
    expect(screen.queryByText("content")).toBeNull();
  });

  it("blocks with a retry when the first bootstrap for this account failed", () => {
    useAppStore.setState({
      hydrated: true,
      me: mockMe,
      bootstrapStatus: "error",
      bootstrapErrorCode: "network",
      lastBootstrappedAccountId: null,
    });

    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );

    expect(screen.queryByText("content")).toBeNull();
    expect(screen.getByRole("button", { name: /Tentar novamente/ })).toBeDefined();
    expect(screen.getByTestId("miniature-orelhao")).toBeDefined();
  });

  it("keeps known-good data on screen with a retry when a later read fails", async () => {
    useAppStore.setState({
      hydrated: true,
      me: mockMe,
      bootstrapStatus: "error",
      bootstrapErrorCode: "network",
      lastBootstrappedAccountId: mockMe.id,
    });

    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );
    // The cached account stays on screen once the live session confirms it.
    await act(async () => {});

    expect(screen.getByText("content")).toBeDefined();
    expect(screen.getByRole("button", { name: /Tentar novamente/ })).toBeDefined();
  });

  it("never routes to onboarding while the profile is unproven", () => {
    useAppStore.setState({
      hydrated: true,
      me: { ...mockMe, onboarded: false },
      bootstrapStatus: "error",
      bootstrapErrorCode: "network",
      lastBootstrappedAccountId: null,
    });

    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );

    expect(mockRouter.replace).not.toHaveBeenCalledWith(expect.stringContaining("/auth/onboard"));
  });

  it("redirects to /auth/onboard when hydrated but me.onboarded is false", () => {
    useAppStore.setState({
      hydrated: true,
      me: { ...mockMe, onboarded: false },
      bootstrapStatus: "ready",
      lastBootstrappedAccountId: mockMe.id,
    });

    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );

    // The destination rides along so onboarding can return them to it.
    expect(mockRouter.replace).toHaveBeenCalledWith(expect.stringMatching(/^\/auth\/onboard\?next=/));
  });

  it("starts the cache paint, bootstrap and visibility refresh only once the store has hydrated", async () => {
    const rehydrate = vi.spyOn(useAppStore.persist, "rehydrate").mockReturnValue(new Promise<void>(() => {}));

    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );
    expect(mockRunBootstrap).not.toHaveBeenCalled();
    expect(mockAttachVisibilityRefresh).not.toHaveBeenCalled();
    expect(mockPaintCachedLedgers).not.toHaveBeenCalled();

    // The paint waits for the live session read, so the flush covers it.
    await act(async () => {
      useAppStore.setState({ hydrated: true });
    });
    expect(mockRunBootstrap).toHaveBeenCalledTimes(1);
    expect(mockAttachVisibilityRefresh).toHaveBeenCalledTimes(1);
    expect(mockPaintCachedLedgers).toHaveBeenCalledTimes(1);
    const [paintedAt] = mockPaintCachedLedgers.mock.invocationCallOrder;
    const [bootstrappedAt] = mockRunBootstrap.mock.invocationCallOrder;
    expect(paintedAt).toBeLessThan(bootstrappedAt);
    rehydrate.mockRestore();
  });

  it("starts account keys when cold bootstrap commits the first profile", async () => {
    useAppStore.setState({ hydrated: true });
    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );
    // The mount bootstrap runs without a profile; the session read decides it.
    await act(async () => {});
    expect(unlockAccountKeys).not.toHaveBeenCalled();
    expect(mockRunBootstrap).toHaveBeenCalledTimes(1);

    await act(async () => {
      useAppStore.setState({ me: mockMe, bootstrapStatus: "ready", lastBootstrappedAccountId: mockMe.id });
    });

    expect(unlockAccountKeys).toHaveBeenCalledExactlyOnceWith(mockMe.id);
    expect(mockRunBootstrap).toHaveBeenCalledTimes(1);
    expect(mockAttachVisibilityRefresh).toHaveBeenCalledTimes(1);
  });

  it("cleans up sync subscriptions on unmount", async () => {
    useAppStore.setState({ hydrated: true });
    const unsubRealtime = vi.fn();
    const unsubVisibility = vi.fn();
    const unsubAuth = vi.fn();

    mockStartRealtime.mockReturnValue(unsubRealtime);
    mockAttachVisibilityRefresh.mockReturnValue(unsubVisibility);
    mockAttachAuthListener.mockReturnValue(unsubAuth);

    const { unmount } = render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );
    await act(async () => {});
    unmount();

    expect(unsubRealtime).toHaveBeenCalled();
    expect(unsubVisibility).toHaveBeenCalled();
    expect(unsubAuth).toHaveBeenCalled();
  });

  it.each([
    ["refreshes locked ledgers", "ready", 1],
    ["refreshes locked ledgers", "error", 1],
    ["leaves the ledgers to the start-up under way", "idle", 0],
    ["leaves the ledgers to the start-up under way", "loading", 0],
  ] as const)("%s when the keys arrive with the start-up %s", (_outcome, bootstrapStatus, reads) => {
    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );

    act(() => {
      useAppStore.setState({ bootstrapStatus });
      useKeyStore.getState().setStatus("ready");
    });

    expect(mockRefreshLockedLedgers).toHaveBeenCalledTimes(reads);
  });

  it("does not sync keyrings after bootstrap", async () => {
    useAppStore.setState({ hydrated: true });
    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );
    await act(async () => {});

    expect(mockRunBootstrap).toHaveBeenCalledTimes(1);
    expect(loadGroupKeys).not.toHaveBeenCalled();
  });

  it("attaches the pix vault sync once on mount and detaches it on unmount", () => {
    const { unmount } = render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );

    expect(mockAttachPixVaultSync).toHaveBeenCalledTimes(1);
    expect(mockDetachPixVaultSync).not.toHaveBeenCalled();

    unmount();

    expect(mockDetachPixVaultSync).toHaveBeenCalledTimes(1);
  });
});

describe("AppShell header", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPathname.mockReturnValue("/app/settings");
    useAppStore.setState({
      hydrated: true,
      me: mockMe,
      bootstrapStatus: "ready",
      lastBootstrappedAccountId: mockMe.id,
    });
  });

  it("provides notifications through a main tab's header without duplicate utilities", () => {
    mockPathname.mockReturnValue("/app/groups");
    render(
      <AppShell>
        <ScreenHeader title="Grupos" />
      </AppShell>,
    );
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("button", { name: /Notificações/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Atualizar" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Configurações" })).not.toBeInTheDocument();
  });

  describe("on a phone browser", () => {
    const desktop = navigator.userAgent;
    const usePhone = (userAgent: string) =>
      Object.defineProperty(navigator, "userAgent", { value: userAgent, configurable: true });

    beforeEach(() => {
      window.__pwaInstallPrompt = null;
      window.__pwaInstalled = false;
      usePhone(
        "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
      );
    });
    afterEach(() => {
      window.__pwaInstalled = false;
      usePhone(desktop);
    });

    it("keeps Instalar on a main tab until the app is installed", () => {
      mockPathname.mockReturnValue("/app/groups");
      render(
        <AppShell>
          <ScreenHeader title="Grupos" />
        </AppShell>,
      );
      fireEvent.click(screen.getByRole("button", { name: "Instalar" }));
      expect(screen.getByRole("dialog", { name: "Instalar no Android" })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Fechar diálogo" }));

      expect(screen.getByRole("button", { name: "Instalar", hidden: true })).toBeInTheDocument();
      act(() => {
        window.dispatchEvent(new Event("appinstalled"));
      });
      expect(screen.queryByRole("button", { name: "Instalar", hidden: true })).toBeNull();
    });

    it("offers Instalar while the opened tab is still loading", () => {
      useAppStore.setState({ hydrated: false, me: null });
      mockPathname.mockReturnValue("/app/groups");
      render(
        <AppShell>
          <div>content</div>
        </AppShell>,
      );
      expect(screen.getByTestId("route-skeleton")).toHaveTextContent("Instalar");
    });

    it("leaves no room for the hint while an invitation waits for an answer", () => {
      const group: GroupSnapshot = {
        group: {
          id: "g1",
          kind: "group",
          name: "Jantar",
          creatorId: "user-2",
          dmUserA: null,
          dmUserB: null,
          ledgerVersion: 1,
          createdAt: "2026-01-01T00:00:00Z",
        },
        dmState: "normal",
        dmCounterparty: null,
        balances: [],
        guests: [],
        settlements: [],
        recentExpenses: [],
        members: [
          { groupId: "g1", userId: mockMe.id, status: "invited", invitedBy: "user-2", acceptedAt: null, user: mockMe },
        ],
        expenseCount: 0,
        lastEventId: 0,
        unreadCount: 0,
        lastMessage: null,
        lastActivityAt: "2026-01-01T00:00:00Z",
        pairwiseEdges: [],
        archivedAt: null,
        financialHistorySharedAt: null,
        formerGuests: [],
        formerMembers: [],
      };
      localStorage.setItem("dividimos_hold_hint_seen_user-1", "true");
      mockPathname.mockReturnValue("/app");
      const free = (
        <InstallMomentContext.Consumer>
          {(moment) => <output>{String(moment?.free)}</output>}
        </InstallMomentContext.Consumer>
      );
      render(<AppShell>{free}</AppShell>);
      expect(screen.getByText("true")).toBeInTheDocument();
      act(() => {
        useAppStore.setState({ groups: { g1: group }, groupOrder: ["g1"] });
      });
      expect(screen.getByText("false")).toBeInTheDocument();
    });

    it("keeps Instalar out after installing, until the browser offers it again", () => {
      const openPage = () => runInThisContext(INSTALL_BOOT_SCRIPT);
      openPage();
      window.dispatchEvent(new Event("appinstalled"));
      window.__pwaInstalled = undefined;
      openPage();
      mockPathname.mockReturnValue("/app/groups");
      render(
        <AppShell>
          <ScreenHeader title="Grupos" />
        </AppShell>,
      );
      expect(screen.queryByRole("button", { name: "Instalar" })).toBeNull();
      act(() => {
        window.dispatchEvent(new Event("beforeinstallprompt"));
      });
      expect(screen.getByRole("button", { name: "Instalar" })).toBeInTheDocument();
      openPage();
      expect(window.__pwaInstalled).toBe(false);
    });

    it("leaves Instalar out of a room, even without a back arrow", () => {
      mockPathname.mockReturnValue("/app/bill/room-1");
      render(
        <AppShell>
          <ScreenHeader title="Bar do Zé" />
        </AppShell>,
      );
      expect(screen.getByRole("heading", { name: "Bar do Zé" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Instalar" })).toBeNull();
    });
  });

  it("leaves the bell out of screens with a back arrow", () => {
    render(
      <AppShell>
        <ScreenHeader title="Configurações" back />
      </AppShell>,
    );
    expect(screen.queryByRole("button", { name: /Notificações/ })).not.toBeInTheDocument();
  });
});

describe("AppShell navigation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPathname.mockReturnValue("/app/settings");
    useAppStore.setState({
      hydrated: true,
      me: mockMe,
      bootstrapStatus: "ready",
      lastBootstrappedAccountId: mockMe.id,
    });
  });

  it("renders Conversas tab linking to /app/conversations", () => {
    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );

    const conversasLink = screen.getByText("Conversas").closest("a")!;
    expect(conversasLink).toBeTruthy();
    expect(conversasLink.getAttribute("href")).toBe("/app/conversations");
  });

  it("does not render Contas tab", () => {
    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );

    expect(screen.queryByText("Contas")).toBeNull();
  });

  it("highlights Conversas tab when on conversations page", () => {
    mockPathname.mockReturnValue("/app/conversations");
    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );

    const tab = screen.getByRole("link", { name: /Conversas/ });
    expect(tab).toHaveAttribute("aria-current", "page");
  });

  it("names the center action Nova conta with a visible Nova label", () => {
    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );

    const action = screen.getByRole("link", { name: "Nova conta" });
    expect(action).toBeInTheDocument();
    expect(screen.getByText("Nova")).toBeInTheDocument();
  });

  it("hides navigation bar inside the expense wizard", () => {
    mockPathname.mockReturnValue("/app/bill/new");
    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );

    expect(screen.queryByRole("navigation")).toBeNull();
  });

  it("renders navigation bar on group screens", () => {
    mockPathname.mockReturnValue("/app/groups/x");
    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );

    expect(screen.getByRole("navigation")).toBeInTheDocument();
  });
});

describe("AppShell pending navigation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPathname.mockReturnValue("/app/groups");
    useAppStore.setState({
      hydrated: true,
      me: mockMe,
      bootstrapStatus: "ready",
      lastBootstrappedAccountId: mockMe.id,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("moves the active tab at once and swaps in the destination skeleton after the delay", () => {
    vi.useFakeTimers();
    const { rerender } = render(
      <AppShell>
        <div>tela de grupos</div>
      </AppShell>,
    );

    expect(screen.getByRole("link", { name: "Grupos" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Início" })).not.toHaveAttribute("aria-current");

    fireEvent.click(screen.getByRole("link", { name: "Início" }));

    expect(screen.getByRole("link", { name: "Início" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Grupos" })).not.toHaveAttribute("aria-current");

    act(() => {
      vi.advanceTimersByTime(119);
    });
    expect(screen.getByText("tela de grupos")).toBeVisible();
    expect(screen.queryByTestId("route-skeleton")).toBeNull();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByTestId("route-skeleton")).toHaveTextContent("/app");
    expect(screen.getByText("tela de grupos")).not.toBeVisible();

    mockPathname.mockReturnValue("/app");
    rerender(
      <AppShell>
        <div>tela de grupos</div>
      </AppShell>,
    );

    expect(screen.queryByTestId("route-skeleton")).toBeNull();
    expect(screen.getByText("tela de grupos")).toBeVisible();
  });
});

const groupAt = (lastActivityAt: string): GroupSnapshot => ({
  group: {
    id: "g1",
    kind: "group",
    name: "Amigos",
    creatorId: mockMe.id,
    dmUserA: null,
    dmUserB: null,
    ledgerVersion: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
  },
  dmState: "normal",
  dmCounterparty: null,
  members: [],
  balances: [],
  guests: [],
  settlements: [],
  recentExpenses: [],
  lastEventId: 1,
  unreadCount: 0,
  lastMessage: null,
  lastActivityAt,
  expenseCount: 0,
  pairwiseEdges: [],
  archivedAt: null,
  formerGuests: [],
  formerMembers: [],
  financialHistorySharedAt: null,
});

describe("AppShell navigation safety", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    mockPathname.mockReturnValue("/app/groups");
    window.history.replaceState(null, "", "/app/groups?arquivados=1");
    HTMLElement.prototype.animate = vi.fn();
    useAppStore.setState({
      hydrated: true,
      me: mockMe,
      bootstrapStatus: "ready",
      lastBootstrappedAccountId: mockMe.id,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    window.history.replaceState(null, "", "/");
  });

  const navigate = (path: string) => {
    act(() => announceNavigationStart(path));
    act(() => {
      vi.advanceTimersByTime(120);
    });
  };

  it("returns to the screen the person left when they go back from a pending skeleton", () => {
    render(
      <AppShell>
        <div>lista</div>
      </AppShell>,
    );
    navigate("/app/groups/g1");

    fireEvent.click(screen.getByRole("button", { name: "Voltar" }));

    expect(mockRouter.replace).toHaveBeenCalledExactlyOnceWith("/app/groups?arquivados=1");
  });

  it("keeps the current screen while a route without a skeleton loads", () => {
    render(
      <AppShell>
        <div>lista</div>
      </AppShell>,
    );
    navigate("/room/r1");

    expect(screen.getByText("lista")).toBeVisible();
    expect(screen.queryByTestId("route-skeleton")).toBeNull();
  });

  it("puts the list back where it was when a pending navigation is dropped", () => {
    render(
      <AppShell>
        <div>lista</div>
      </AppShell>,
    );
    const main = screen.getByRole("main");
    main.scrollTop = 340;
    fireEvent.scroll(main);
    navigate("/app/groups/g1");
    main.scrollTop = 0;
    fireEvent.scroll(main);

    navigate("/app/groups");

    expect(main.scrollTop).toBe(340);
  });

  it("shows no unread count before the saved data is known to belong to this account", () => {
    useAppStore.setState({
      bootstrapStatus: "loading",
      lastBootstrappedAccountId: "someone-else",
      groups: { g1: { ...groupAt("2026-01-01T00:00:00.000Z"), unreadCount: 4 } },
      groupOrder: ["g1"],
    });
    render(
      <AppShell>
        <div>lista</div>
      </AppShell>,
    );
    expect(screen.getByRole("link", { name: "Conversas" })).toBeVisible();
  });
});

describe("AppShell haptics", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPathname.mockReturnValue("/app/settings");
    useAppStore.setState({
      hydrated: true,
      me: mockMe,
      bootstrapStatus: "ready",
      lastBootstrappedAccountId: mockMe.id,
      // The store is a module singleton: without resetting the activity read,
      // an earlier test's failed load makes refresh fetch activity here too.
      activity: { items: [], oldestId: null, complete: false, readIds: [], dismissedIds: [] },
      reads: {},
    });
  });

  it("triggers tap haptic when a nav tab is clicked", () => {
    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );

    const homeLink = screen.getByText("Início").closest("a")!;
    fireEvent.click(homeLink);

    expect(haptics.tap).toHaveBeenCalledOnce();
  });

  it("triggers tap haptic when the primary nav button is clicked", () => {
    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );

    const primaryLink = document.querySelector('a[href="/app/bill/new"]')!;
    fireEvent.click(primaryLink);

    expect(haptics.tap).toHaveBeenCalledOnce();
  });

  it("triggers impact and success haptics on pull-to-refresh", async () => {
    mockPathname.mockReturnValue("/app");
    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );

    const main = document.querySelector("main")!;

    act(() => {
      fireEvent.touchStart(main, { touches: [{ clientY: 0 }] });
    });

    act(() => {
      fireEvent.touchMove(main, { touches: [{ clientY: 250 }] });
    });
    expect(haptics.selectionChanged).toHaveBeenCalledOnce();

    await act(async () => {
      fireEvent.touchEnd(main);
    });

    expect(haptics.impact).toHaveBeenCalledOnce();
    expect(mockRunBootstrap).toHaveBeenCalled();
    expect(haptics.success).toHaveBeenCalledOnce();
  });

  it("ignores pull gestures that start on a range input", async () => {
    render(
      <AppShell>
        <input type="range" aria-label="Parcela" />
      </AppShell>,
    );

    const main = document.querySelector("main")!;
    const slider = screen.getByRole("slider", { name: "Parcela" });

    act(() => {
      fireEvent.touchStart(slider, { touches: [{ clientY: 0 }] });
    });
    act(() => {
      fireEvent.touchMove(main, { touches: [{ clientY: 250 }] });
    });
    await act(async () => {
      fireEvent.touchEnd(main);
    });

    expect(haptics.impact).not.toHaveBeenCalled();
    expect(haptics.success).not.toHaveBeenCalled();
  });

  it("ignores pull gestures that start inside a data-no-pull element", async () => {
    render(
      <AppShell>
        <div data-no-pull>
          <span>alça do controle</span>
        </div>
      </AppShell>,
    );

    const main = document.querySelector("main")!;
    const handle = screen.getByText("alça do controle");

    act(() => {
      fireEvent.touchStart(handle, { touches: [{ clientY: 0 }] });
    });
    act(() => {
      fireEvent.touchMove(main, { touches: [{ clientY: 250 }] });
    });
    await act(async () => {
      fireEvent.touchEnd(main);
    });

    expect(haptics.impact).not.toHaveBeenCalled();
    expect(haptics.success).not.toHaveBeenCalled();
  });

  it("withholds success feedback when the refresh failed", async () => {
    mockPathname.mockReturnValue("/app");
    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );
    // Flush the mount's ensure-then-bootstrap chain so only the pull consumes
    // the queued failure.
    await act(async () => {});
    // Queue the failure after mount so the mount bootstrap does not consume it.
    mockRunBootstrap.mockRejectedValueOnce(new Error("offline"));

    const main = document.querySelector("main")!;

    act(() => {
      fireEvent.touchStart(main, { touches: [{ clientY: 0 }] });
    });
    act(() => {
      fireEvent.touchMove(main, { touches: [{ clientY: 250 }] });
    });
    await act(async () => {
      fireEvent.touchEnd(main);
    });

    // Telling the user their data is current when the read failed is worse
    // than no feedback at all.
    expect(haptics.impact).toHaveBeenCalledOnce();
    expect(haptics.success).not.toHaveBeenCalled();
  });

  it("never refreshes from a pull on an ineligible route", async () => {
    mockPathname.mockReturnValue("/app/settings");
    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );
    // Flush the mount's ensure-then-bootstrap chain so pulls count cleanly.
    await act(async () => {});
    mockRunBootstrap.mockClear();

    const main = document.querySelector("main")!;

    act(() => {
      fireEvent.touchStart(main, { touches: [{ clientY: 0 }] });
    });
    act(() => {
      fireEvent.touchMove(main, { touches: [{ clientY: 250 }] });
    });
    await act(async () => {
      fireEvent.touchEnd(main);
    });

    expect(haptics.impact).not.toHaveBeenCalled();
    expect(mockRunBootstrap).not.toHaveBeenCalled();
  });

  it("does not refresh from a pull while a tab navigation is pending", async () => {
    mockPathname.mockReturnValue("/app");
    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );
    // Flush the mount's ensure-then-bootstrap chain so pulls count cleanly.
    await act(async () => {});
    mockRunBootstrap.mockClear();

    fireEvent.click(screen.getByRole("link", { name: "Grupos" }));

    const main = document.querySelector("main")!;

    act(() => {
      fireEvent.touchStart(main, { touches: [{ clientY: 0 }] });
    });
    act(() => {
      fireEvent.touchMove(main, { touches: [{ clientY: 300 }] });
    });
    await act(async () => {
      fireEvent.touchEnd(main);
    });

    expect(haptics.impact).not.toHaveBeenCalled();
    expect(mockRunBootstrap).not.toHaveBeenCalled();
  });

  it("abandons a pull that turns horizontal", async () => {
    mockPathname.mockReturnValue("/app");
    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );
    // Flush the mount's ensure-then-bootstrap chain so pulls count cleanly.
    await act(async () => {});
    mockRunBootstrap.mockClear();

    const main = document.querySelector("main")!;

    act(() => {
      fireEvent.touchStart(main, { touches: [{ clientX: 10, clientY: 0 }] });
    });
    act(() => {
      fireEvent.touchMove(main, { touches: [{ clientX: 300, clientY: 250 }] });
    });
    await act(async () => {
      fireEvent.touchEnd(main);
    });

    expect(haptics.impact).not.toHaveBeenCalled();
    expect(mockRunBootstrap).not.toHaveBeenCalled();
  });

  it("does not refresh from a pull that stops short of the threshold", async () => {
    mockPathname.mockReturnValue("/app");
    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );
    // Flush the mount's ensure-then-bootstrap chain so pulls count cleanly.
    await act(async () => {});
    mockRunBootstrap.mockClear();

    const main = document.querySelector("main")!;

    // 200px of finger travel used to be enough; resistance now keeps it short.
    act(() => {
      fireEvent.touchStart(main, { touches: [{ clientY: 0 }] });
    });
    act(() => {
      fireEvent.touchMove(main, { touches: [{ clientY: 200 }] });
    });
    await act(async () => {
      fireEvent.touchEnd(main);
    });

    expect(haptics.selectionChanged).not.toHaveBeenCalled();
    expect(haptics.impact).not.toHaveBeenCalled();
    expect(mockRunBootstrap).not.toHaveBeenCalled();
  });

  it("cancels a pull that is eased back under the threshold before release", async () => {
    mockPathname.mockReturnValue("/app");
    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );
    // Flush the mount's ensure-then-bootstrap chain so pulls count cleanly.
    await act(async () => {});
    mockRunBootstrap.mockClear();

    const main = document.querySelector("main")!;

    act(() => {
      fireEvent.touchStart(main, { touches: [{ clientY: 0 }] });
    });
    act(() => {
      fireEvent.touchMove(main, { touches: [{ clientY: 300 }] });
    });
    act(() => {
      fireEvent.touchMove(main, { touches: [{ clientY: 120 }] });
    });
    await act(async () => {
      fireEvent.touchEnd(main);
    });

    // Crossing in and back out are both felt, and nothing fires.
    expect(haptics.selectionChanged).toHaveBeenCalledTimes(2);
    expect(haptics.impact).not.toHaveBeenCalled();
    expect(mockRunBootstrap).not.toHaveBeenCalled();
  });

  describe("resting at the top", () => {
    let now = 10_000;
    let clock: MockInstance<() => number>;

    beforeEach(() => {
      now = 10_000;
      clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    });

    afterEach(() => {
      clock.mockRestore();
    });

    const pullPastThreshold = async (main: HTMLElement) => {
      act(() => {
        fireEvent.touchStart(main, { touches: [{ clientY: 0 }] });
      });
      act(() => {
        fireEvent.touchMove(main, { touches: [{ clientY: 300 }] });
      });
      await act(async () => {
        fireEvent.touchEnd(main);
      });
    };

    it("ignores a pull that begins right after a fling reached the top", async () => {
      mockPathname.mockReturnValue("/app");
      render(
        <AppShell>
          <div>content</div>
        </AppShell>,
      );
      // Flush the mount's ensure-then-bootstrap chain so pulls count cleanly.
      await act(async () => {});
      mockRunBootstrap.mockClear();
      const main = document.querySelector("main")!;

      main.scrollTop = 24;
      fireEvent.scroll(main);
      now += 30;
      main.scrollTop = 0;
      fireEvent.scroll(main);
      now += 120;
      await pullPastThreshold(main);

      expect(haptics.impact).not.toHaveBeenCalled();
      expect(mockRunBootstrap).not.toHaveBeenCalled();
    });

    it("refreshes once when the list had settled at the top before the pull", async () => {
      mockPathname.mockReturnValue("/app");
      render(
        <AppShell>
          <div>content</div>
        </AppShell>,
      );
      // Flush the mount's ensure-then-bootstrap chain so pulls count cleanly.
      await act(async () => {});
      mockRunBootstrap.mockClear();
      const main = document.querySelector("main")!;

      main.scrollTop = 24;
      fireEvent.scroll(main);
      main.scrollTop = 0;
      now += 400;
      await pullPastThreshold(main);

      expect(haptics.impact).toHaveBeenCalledOnce();
      expect(mockRunBootstrap).toHaveBeenCalledOnce();
      expect(haptics.success).toHaveBeenCalledOnce();
    });

    it("refreshes after a scroll back to the top even while the edge is still bouncing", async () => {
      mockPathname.mockReturnValue("/app");
      render(
        <AppShell>
          <div>content</div>
        </AppShell>,
      );
      // Flush the mount's ensure-then-bootstrap chain so pulls count cleanly.
      await act(async () => {});
      mockRunBootstrap.mockClear();
      const main = document.querySelector("main")!;

      main.scrollTop = 24;
      fireEvent.scroll(main);
      now += 400;
      main.scrollTop = 0;
      fireEvent.scroll(main);
      now += 50;
      await pullPastThreshold(main);

      expect(haptics.impact).toHaveBeenCalledOnce();
      expect(mockRunBootstrap).toHaveBeenCalledOnce();
    });
  });
});

describe("AppShell activity bell", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPathname.mockReturnValue("/app/settings");
    useAppStore.setState({
      hydrated: true,
      me: mockMe,
      bootstrapStatus: "ready",
      lastBootstrappedAccountId: mockMe.id,
      groups: {},
      activityViewedAt: {},
    });
  });

  it("renders the unified bell button that opens notifications", () => {
    render(
      <AppShell>
        <ScreenHeader title="Configurações" />
      </AppShell>,
    );

    const bell = screen.getByRole("button", { name: /Notificações/ });
    expect(bell).toBeDefined();
    fireEvent.click(bell);
    expect(screen.getByText("Notificações")).toBeDefined();
  });

  it("shows the badge for activity this account has not seen", () => {
    useAppStore.setState({ groups: { g1: groupAt("2026-02-01T10:00:00.000Z") } });
    render(
      <AppShell>
        <ScreenHeader title="Configurações" />
      </AppShell>,
    );
    expect(screen.getByRole("button", { name: /atividade nova/ })).toBeInTheDocument();
  });

  it("hides the badge once this account has seen the newest activity", () => {
    useAppStore.setState({
      groups: { g1: groupAt("2026-02-01T10:00:00.000Z") },
      activityViewedAt: { [mockMe.id]: "2026-02-01T10:00:00.000Z" },
    });
    render(
      <AppShell>
        <ScreenHeader title="Configurações" />
      </AppShell>,
    );
    expect(screen.queryByRole("button", { name: /atividade nova/ })).not.toBeInTheDocument();
  });

  it("does not credit one account with another account's view", () => {
    useAppStore.setState({
      groups: { g1: groupAt("2026-02-01T10:00:00.000Z") },
      activityViewedAt: { "other-account": "2026-02-01T10:00:00.000Z" },
    });
    render(
      <AppShell>
        <ScreenHeader title="Configurações" />
      </AppShell>,
    );
    expect(screen.getByRole("button", { name: /atividade nova/ })).toBeInTheDocument();
  });

  it("leaves a displayed-archived group's activity out of the badge", () => {
    const archived = groupAt("2026-02-02T10:00:00.000Z");
    useAppStore.setState({
      groups: {
        g1: groupAt("2026-02-01T10:00:00.000Z"),
        g2: {
          ...archived,
          group: { ...archived.group, id: "g2" },
          archivedAt: "2026-02-01T12:00:00.000Z",
          members: [
            {
              groupId: "g2",
              userId: mockMe.id,
              status: "accepted",
              invitedBy: null,
              acceptedAt: "2026-01-01T00:00:00.000Z",
              user: mockMe,
            },
          ],
        },
      },
      ledgerRead: { g2: { kind: "ready", lastSeq: 1 } },
      activityViewedAt: { [mockMe.id]: "2026-02-01T10:00:00.000Z" },
    });
    render(
      <AppShell>
        <ScreenHeader title="Configurações" />
      </AppShell>,
    );
    expect(screen.queryByRole("button", { name: /atividade nova/ })).not.toBeInTheDocument();
  });

  it("does not mark activity viewed merely by visiting the route", () => {
    mockPathname.mockReturnValue("/app/activity");
    useAppStore.setState({ groups: { g1: groupAt("2026-02-01T10:00:00.000Z") } });

    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );

    // Only a successful activity read inside the screen records the view.
    expect(useAppStore.getState().activityViewedAt[mockMe.id]).toBeUndefined();
  });
});

describe("AppShell keyboard padding", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPathname.mockReturnValue("/app/settings");
    useAppStore.setState({
      hydrated: true,
      me: mockMe,
      bootstrapStatus: "ready",
      lastBootstrappedAccountId: mockMe.id,
    });
  });

  it("hides navigation while the keyboard is open and restores it on close", () => {
    mockKeyboardVisible.mockReturnValue(false);
    const { rerender } = render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );
    expect(screen.getByRole("navigation")).toBeInTheDocument();
    mockKeyboardVisible.mockReturnValue(true);
    rerender(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    mockKeyboardVisible.mockReturnValue(false);
    rerender(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );
    expect(screen.getByRole("navigation")).toBeInTheDocument();
  });
});

describe("AppShell notification taps", () => {
  const BILL_ID = "123e4567-e89b-12d3-a456-426614174000";
  const GROUP_ID = "223e4567-e89b-42d3-a456-426614174001";

  function commitBootstrap(): void {
    useAppStore.setState({
      hydrated: true,
      me: mockMe,
      bootstrapStatus: "ready",
      lastBootstrappedAccountId: mockMe.id,
    });
  }

  async function renderWithTapListener(): Promise<void> {
    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );
    await vi.waitFor(() => expect(tapHandler).not.toBeNull());
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockPathname.mockReturnValue("/app");
    mockNativePlatform = true;
    tapHandler = null;
    clearHeldNotificationDestination();
    useAppStore.setState({
      hydrated: false,
      me: null,
      groups: {},
      groupOrder: [],
      bootstrapStatus: "idle",
      bootstrapErrorCode: null,
      lastBootstrappedAccountId: null,
    });
  });

  afterEach(() => {
    mockNativePlatform = false;
    clearHeldNotificationDestination();
  });

  it("holds a cold tap and navigates exactly once once the bootstrap commits", async () => {
    await renderWithTapListener();

    act(() => {
      tapHandler!({ notification: { data: { url: `/app/bill/${BILL_ID}` } } });
    });
    expect(mockRouter.push).not.toHaveBeenCalled();

    act(() => {
      commitBootstrap();
    });

    await vi.waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith(`/app/bill/${BILL_ID}`));
    expect(mockRouter.push).toHaveBeenCalledTimes(1);
  });

  it("collapses duplicate identical taps held before the bootstrap", async () => {
    await renderWithTapListener();

    act(() => {
      tapHandler!({ notification: { data: { url: `/app/bill/${BILL_ID}` } } });
      tapHandler!({ notification: { data: { url: `/app/bill/${BILL_ID}` } } });
    });

    act(() => {
      commitBootstrap();
    });

    await vi.waitFor(() => expect(mockRouter.push).toHaveBeenCalled());
    expect(mockRouter.push).toHaveBeenCalledTimes(1);
    expect(mockRouter.push).toHaveBeenCalledWith(`/app/bill/${BILL_ID}`);
  });

  it("keeps the newest tap when two different notifications arrive early", async () => {
    await renderWithTapListener();

    act(() => {
      tapHandler!({ notification: { data: { url: `/app/bill/${BILL_ID}` } } });
      tapHandler!({ notification: { data: { url: `/app/groups/${GROUP_ID}` } } });
    });

    act(() => {
      commitBootstrap();
    });

    await vi.waitFor(() => expect(mockRouter.push).toHaveBeenCalled());
    expect(mockRouter.push).toHaveBeenCalledTimes(1);
    expect(mockRouter.push).toHaveBeenCalledWith(`/app/groups/${GROUP_ID}`);
  });

  it("drops destinations outside the known producer set", async () => {
    await renderWithTapListener();

    act(() => {
      tapHandler!({ notification: { data: { url: "https://evil/app" } } });
      tapHandler!({ notification: { data: { url: "/app/bill/x/../../" } } });
      tapHandler!({ notification: { data: { url: `/app/groups/${GROUP_ID}?x` } } });
    });

    act(() => {
      commitBootstrap();
    });

    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it("navigates immediately when the tap lands after the bootstrap", async () => {
    act(() => {
      commitBootstrap();
    });
    await renderWithTapListener();

    act(() => {
      tapHandler!({ notification: { data: { url: `/app/groups/${GROUP_ID}` } } });
    });

    expect(mockRouter.push).toHaveBeenCalledTimes(1);
    expect(mockRouter.push).toHaveBeenCalledWith(`/app/groups/${GROUP_ID}`);
  });

  it("sends a held tap to the login screen with next when the session ends", async () => {
    await renderWithTapListener();

    act(() => {
      tapHandler!({ notification: { data: { url: `/app/bill/${BILL_ID}` } } });
    });

    const onSignedOut = mockAttachAuthListener.mock.calls[0][0];
    act(() => {
      onSignedOut();
    });

    expect(mockRouter.replace).toHaveBeenCalledWith(`/auth?next=${encodeURIComponent(`/app/bill/${BILL_ID}`)}`);
  });

  function seedPersistedSession(): void {
    useAppStore.setState({
      hydrated: true,
      me: mockMe,
      bootstrapStatus: "loading",
      lastBootstrappedAccountId: mockMe.id,
    });
  }

  it("routes a tap through login when the persisted session turns out expired", async () => {
    act(() => {
      seedPersistedSession();
    });
    await renderWithTapListener();

    act(() => {
      tapHandler!({ notification: { data: { url: `/app/bill/${BILL_ID}` } } });
    });
    expect(mockRouter.push).not.toHaveBeenCalled();

    const reportBootstrapError = mockAttachAuthListener.mock.calls[0][1];
    act(() => {
      useAppStore.setState({ bootstrapStatus: "error", bootstrapErrorCode: "unauthenticated" });
      reportBootstrapError(new RequestError("unauthenticated"));
    });

    expect(mockRouter.replace).toHaveBeenCalledWith(`/auth?next=${encodeURIComponent(`/app/bill/${BILL_ID}`)}`);
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it("opens a held tap when the refresh fails for a reason other than the session", async () => {
    act(() => {
      seedPersistedSession();
    });
    await renderWithTapListener();

    act(() => {
      tapHandler!({ notification: { data: { url: `/app/bill/${BILL_ID}` } } });
    });
    expect(mockRouter.push).not.toHaveBeenCalled();

    act(() => {
      useAppStore.setState({ bootstrapStatus: "error", bootstrapErrorCode: "network" });
    });

    expect(mockRouter.push).toHaveBeenCalledTimes(1);
    expect(mockRouter.push).toHaveBeenCalledWith(`/app/bill/${BILL_ID}`);
  });

  it("lets a tap that lands as the session opens win over an older held one", async () => {
    await renderWithTapListener();
    act(() => {
      tapHandler!({ notification: { data: { url: `/app/bill/${BILL_ID}` } } });
    });

    act(() => {
      commitBootstrap();
      tapHandler!({ notification: { data: { url: `/app/groups/${GROUP_ID}` } } });
    });

    expect(mockRouter.push).toHaveBeenCalledTimes(1);
    expect(mockRouter.push).toHaveBeenCalledWith(`/app/groups/${GROUP_ID}`);
  });

  it("routes a held tap through login when a pull-to-refresh finds the session expired", async () => {
    act(() => {
      seedPersistedSession();
    });
    await renderWithTapListener();
    act(() => {
      tapHandler!({ notification: { data: { url: `/app/bill/${BILL_ID}` } } });
    });

    mockRunBootstrap.mockRejectedValueOnce(new RequestError("unauthenticated"));
    const main = document.querySelector("main")!;
    act(() => {
      fireEvent.touchStart(main, { touches: [{ clientY: 0 }] });
    });
    act(() => {
      fireEvent.touchMove(main, { touches: [{ clientY: 250 }] });
    });
    await act(async () => {
      fireEvent.touchEnd(main);
    });

    expect(mockRouter.replace).toHaveBeenCalledWith(`/auth?next=${encodeURIComponent(`/app/bill/${BILL_ID}`)}`);
  });
});

describe("AppShell account deletion finish", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPathname.mockReturnValue("/app");
    useAppStore.setState({
      hydrated: false,
      me: null,
      groups: {},
      groupOrder: [],
      bootstrapStatus: "idle",
      bootstrapErrorCode: null,
      lastBootstrappedAccountId: null,
    });
    deletionMocks.deleteAccount.mockReset().mockResolvedValue({ ok: true, userId: "user-1" });
  });

  afterEach(() => {
    useKeyStore.getState().reset();
    mockIsDeletionEpoch.mockReturnValue(false);
  });

  function seedDeletedBootstrap(): void {
    useAppStore.setState({
      hydrated: true,
      bootstrapStatus: "error",
      bootstrapErrorCode: "account_deleted",
      lastBootstrappedAccountId: null,
    });
  }

  it("finishes the deletion for the account the live session names", async () => {
    seedDeletedBootstrap();
    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );

    expect(await screen.findByText("Falta encerrar o acesso")).toBeDefined();
    expect(screen.queryByText("content")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Concluir exclusão" }));

    await waitFor(() => expect(deletionMocks.deleteAccount).toHaveBeenCalledWith("user-1", expect.any(Function)));
    expect(mockRouter.replace).toHaveBeenCalledWith("/excluir-conta?excluida=1");
  });

  it("leaves a session-less epoch an account deletion ended to the deletion flow", async () => {
    mockIsDeletionEpoch.mockReturnValue(true);
    mockCurrentSessionUserId.mockResolvedValueOnce(null);
    seedDeletedBootstrap();
    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );

    await waitFor(() => expect(mockIsDeletionEpoch).toHaveBeenCalled());

    expect(mockRunBootstrap).not.toHaveBeenCalled();
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it("keeps the generic error screen until a subject is associated", async () => {
    const pending = Promise.withResolvers<string | null>();
    mockCurrentSessionUserId.mockReturnValueOnce(pending.promise);
    seedDeletedBootstrap();
    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );

    expect(screen.getByText("Não conseguimos carregar sua conta")).toBeDefined();
    expect(screen.queryByText("Falta encerrar o acesso")).toBeNull();

    pending.resolve("user-1");
    expect(await screen.findByText("Falta encerrar o acesso")).toBeDefined();
  });

  it("never finishes a deletion for a subject from an older epoch", async () => {
    seedDeletedBootstrap();
    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );
    await screen.findByText("Falta encerrar o acesso");

    const stale = Promise.withResolvers<string | null>();
    mockCurrentSessionUserId.mockReturnValueOnce(stale.promise);
    act(() => {
      startNewSession();
    });

    await waitFor(() => expect(screen.getByText("Não conseguimos carregar sua conta")).toBeDefined());
    expect(screen.queryByText("Falta encerrar o acesso")).toBeNull();

    stale.resolve("user-2");
    await screen.findByText("Falta encerrar o acesso");

    fireEvent.click(screen.getByRole("button", { name: "Concluir exclusão" }));
    await waitFor(() => expect(deletionMocks.deleteAccount).toHaveBeenCalledWith("user-2", expect.any(Function)));
  });

  it("explains a refused finish without routing anywhere", async () => {
    deletionMocks.deleteAccount.mockResolvedValue({ ok: false, code: "deletion_failed", retryable: true });
    seedDeletedBootstrap();
    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Concluir exclusão" }));

    expect(await screen.findByText("Não deu para excluir sua conta do Dividimos. Tente novamente.")).toBeDefined();
    expect(screen.getByRole("button", { name: "Tentar novamente" })).toBeDefined();
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it("explains a session that ended before the finish", async () => {
    deletionMocks.deleteAccount.mockResolvedValue({ ok: false, code: "unauthenticated" });
    seedDeletedBootstrap();
    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Concluir exclusão" }));

    expect(
      await screen.findByText("Sua sessão foi encerrada. Entre de novo para verificar se a exclusão foi concluída."),
    ).toBeDefined();
  });

  it("keeps a newer epoch's screen when the finish settles late", async () => {
    const flight = Promise.withResolvers<{ ok: boolean; userId: string }>();
    deletionMocks.deleteAccount.mockReturnValueOnce(flight.promise);
    seedDeletedBootstrap();
    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Concluir exclusão" }));
    expect(deletionMocks.deleteAccount).toHaveBeenCalledWith("user-1", expect.any(Function));

    act(() => {
      startNewSession();
    });
    flight.resolve({ ok: true, userId: "user-1" });
    await act(async () => {});

    expect(mockRouter.replace).not.toHaveBeenCalledWith("/excluir-conta?excluida=1");
  });

  it("routes a partial wipe it still owns and keeps the button busy while the page changes", async () => {
    const owned = Promise.withResolvers<never>();
    deletionMocks.deleteAccount.mockReturnValueOnce(owned.promise);
    seedDeletedBootstrap();
    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Concluir exclusão" }));

    owned.reject(new deletionMocks.AccountLocalWipeError([new Error("indexeddb busy")]));
    await act(async () => {});
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith("/excluir-conta?excluida=1&limpeza=parcial"));
    expect(screen.getByRole("button", { name: "Encerrando o acesso…" })).toBeDisabled();
  });

  it("logs a partial wipe it no longer owns", async () => {
    seedDeletedBootstrap();
    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );
    const stale = Promise.withResolvers<never>();
    deletionMocks.deleteAccount.mockReturnValueOnce(stale.promise);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    fireEvent.click(await screen.findByRole("button", { name: "Concluir exclusão" }));
    act(() => {
      startNewSession();
    });
    stale.reject(new deletionMocks.AccountLocalWipeError([new Error("quota exceeded")]));
    await act(async () => {});

    expect(mockRouter.replace).not.toHaveBeenCalled();
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });
});

describe("AppShell session capture deadline", () => {
  const SESSION_COPY = "Não conseguimos confirmar sua sessão agora. Tente de novo em instantes.";

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    mockPathname.mockReturnValue("/app");
    useAppStore.setState({
      hydrated: true,
      me: mockMe,
      groups: {},
      groupOrder: [],
      bootstrapStatus: "idle",
      bootstrapErrorCode: null,
      lastBootstrappedAccountId: "user-1",
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    useKeyStore.getState().reset();
  });

  function renderWithHungCapture(): PromiseWithResolvers<string | null> {
    const hung = Promise.withResolvers<string | null>();
    mockCurrentSessionUserId.mockReturnValueOnce(hung.promise);
    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );
    return hung;
  }

  it("offers a retry once the session capture has hung for 15 s, and not before", async () => {
    renderWithHungCapture();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(14_999);
    });
    expect(screen.queryByText(SESSION_COPY)).toBeNull();
    expect(screen.getByTestId("route-skeleton")).toBeDefined();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(screen.getByText("Não conseguimos carregar sua conta")).toBeDefined();
    expect(screen.getByText(SESSION_COPY)).toBeDefined();
    expect(screen.queryByTestId("miniature-orelhao")).toBeNull();
    expect(screen.getByRole("button", { name: "Tentar novamente" })).toBeDefined();
    expect(mockRunBootstrap).not.toHaveBeenCalled();
  });

  it("captures the session again on retry and bootstraps once it settles", async () => {
    renderWithHungCapture();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });

    const retried = Promise.withResolvers<string | null>();
    mockCurrentSessionUserId.mockReturnValueOnce(retried.promise);
    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(mockCurrentSessionUserId).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(SESSION_COPY)).toBeNull();

    await act(async () => {
      retried.resolve("user-1");
    });
    expect(mockRunBootstrap).toHaveBeenCalledTimes(1);
    expect(screen.getByText("content")).toBeDefined();
  });

  it("clears the error and bootstraps when the hung capture settles late", async () => {
    const hung = renderWithHungCapture();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(screen.getByText(SESSION_COPY)).toBeDefined();

    await act(async () => {
      hung.resolve("user-1");
    });
    expect(screen.queryByText(SESSION_COPY)).toBeNull();
    expect(useAppStore.getState().bootstrapErrorCode).toBeNull();
    expect(mockRunBootstrap).toHaveBeenCalledTimes(1);
    expect(screen.getByText("content")).toBeDefined();
  });

  it("never signs out or clears the account while the capture hangs", async () => {
    renderWithHungCapture();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(mockRouter.replace).not.toHaveBeenCalled();
    expect(useAppStore.getState().me).toEqual(mockMe);
    expect(useAppStore.getState().lastBootstrappedAccountId).toBe("user-1");
    expect(useAppStore.getState().bootstrapErrorCode).toBe("session_unavailable");
  });
});

describe("AppShell persisted cache against the live session", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPathname.mockReturnValue("/app");
    useAppStore.setState({
      hydrated: false,
      me: null,
      groups: {},
      groupOrder: [],
      bootstrapStatus: "idle",
      bootstrapErrorCode: null,
      lastBootstrappedAccountId: null,
    });
  });

  afterEach(() => {
    useKeyStore.getState().reset();
  });

  it("never renders another account's persisted profile while its session is live", async () => {
    mockCurrentSessionUserId.mockResolvedValue("user-2");
    useAppStore.setState({
      hydrated: true,
      me: mockMe,
      bootstrapStatus: "idle",
      lastBootstrappedAccountId: mockMe.id,
    });

    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );
    await act(async () => {});

    // The persisted profile names another account: nothing of it renders and
    // no key ensure spends the live session on it.
    expect(screen.getByTestId("route-skeleton")).toBeDefined();
    expect(screen.queryByText("content")).toBeNull();
    expect(unlockAccountKeys).not.toHaveBeenCalled();
    // The paint and the bootstrap answer to the live session, whose own read
    // is the only one this cold start makes.
    expect(mockPaintCachedLedgers).toHaveBeenCalledTimes(1);
    expect(mockRunBootstrap).toHaveBeenCalledTimes(1);
    expect(mockAttachVisibilityRefresh).toHaveBeenCalledTimes(1);
  });

  it("shows the cached account offline when the SDK session is its own", async () => {
    mockCurrentSessionUserId.mockResolvedValue(mockMe.id);
    useAppStore.setState({
      hydrated: true,
      me: mockMe,
      bootstrapStatus: "error",
      bootstrapErrorCode: "network",
      lastBootstrappedAccountId: mockMe.id,
    });

    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );
    await act(async () => {});

    expect(screen.getByText("content")).toBeDefined();
    expect(screen.getByText("Mostrando dados salvos.")).toBeDefined();
    expect(unlockAccountKeys).toHaveBeenCalledExactlyOnceWith(mockMe.id);
    expect(mockPaintCachedLedgers).toHaveBeenCalledTimes(1);
    expect(mockRunBootstrap).toHaveBeenCalledTimes(1);
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it("ensures account keys again when a failed ensure left only the user id behind", async () => {
    mockCurrentSessionUserId.mockResolvedValue(mockMe.id);
    useKeyStore.setState({ userId: mockMe.id, account: null });
    useAppStore.setState({
      hydrated: true,
      me: mockMe,
      bootstrapStatus: "error",
      bootstrapErrorCode: "network",
      lastBootstrappedAccountId: mockMe.id,
    });

    render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );
    await act(async () => {});

    expect(unlockAccountKeys).toHaveBeenCalledExactlyOnceWith(mockMe.id);
  });
});
