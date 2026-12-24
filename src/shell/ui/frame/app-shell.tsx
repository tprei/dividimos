"use client";

import { Capacitor } from "@capacitor/core";
import { motion, useReducedMotion } from "framer-motion";
import {
  Bell,
  Home,
  MessageSquare,
  Plus,
  User,
  Users,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useShallow } from "zustand/react/shallow";
import toast from "react-hot-toast";
import { OnboardingTour } from "@/account/ui/onboarding/onboarding-tour";
import { preloadMiniature } from "@/shared/ui/miniature";
import { SyncErrorState } from "@/shared/ui/sync-error-state";
import { AccountDeletionPending } from "@/account/ui/settings/account-deletion-pending";
import { AccountLocalWipeError, deleteAccount } from "@/account/application/delete-account";
import { UnreadBadge } from "@/shared/ui/unread-badge";
import { IconButton } from "@/shared/ui/icon-button";
import { springs } from "@/shared/ui/animations";
import { haptics } from "@/shared/device/haptics";
import { useAppViewport } from "@/shared/device/use-app-viewport";
import { PULL_IGNORE_CONTROLS, PULL_THRESHOLD, usePullGesture } from "@/shared/device/use-pull-gesture";
import { useBackHandler } from "@/shared/device/use-back-handler";
import { usePendingNavigation } from "@/shared/device/use-pending-navigation";
import { hasUnreadActivity, newestActivityAt } from "@/shell/domain/unread-activity";
import { hasNativePushConsent } from "@/notifications/infrastructure/push-consent";
import { registerNativePushToken } from "@/notifications/application/native-push";
import {
  holdNotificationDestination,
  notificationTapHref,
  resolveNotificationDestination,
  takeHeldNotificationDestination,
} from "@/notifications/domain/notification-destination";
import { attachAuthListener, currentSessionUserId, isDeletionEpoch } from "@/account/application/sign-in-listener";
import { attachVisibilityRefresh, runBootstrap } from "@/account/application/start-up";
import { getAuthGeneration, onAuthGenerationChange } from "@/shared/backend/session";
import { ensureAccountKeys } from "@/keys/application/unlock-account";
import { paintCachedLedgers } from "@/groups/application/load-group";
import { refreshLockedLedgers } from "@/conversations/application/refresh-locked-groups";
import { attachPixVaultSync } from "@/settlements/application/keep-pix-shared";
import { refreshDeviceApprovalInbox } from "@/keys/application/approve-device";
import { DeviceApprovalInbox } from "@/shell/ui/activity/device-approval-inbox";
import { UnsupportedDeviceScreen } from "@/keys/ui/unlock/unsupported-device-screen";
import { LedgerError, ledgerErrorMessage, logSyncFailure } from "@/shared/kernel/request-error";
import { cn } from "@/shared/ui/cn";
import { startRealtime } from "@/account/application/live-updates";
import { loadActivity } from "@/shell/application/load-activity";
import { selectDisplayedArchivedGroupIds } from "@/groups/application/money-read";
import { selectNotificationTapsOpen } from "@/notifications/application/notification-taps";
import { selectPendingInvitations } from "@/groups/application/group-lists";
import { selectUnreadTotal } from "@/conversations/application/conversation-rows";
import { useKeyStore } from "@/keys/application/keys-store";
import {
  ScreenBackContext,
  ScreenHeaderActionsContext,
  ScreenRefreshContext,
} from "@/shared/ui/screen-header-actions";
import { PullToRefreshIndicator } from "@/shared/ui/pull-to-refresh-indicator";
import { SavedDataBanner } from "@/shell/ui/frame/saved-data-banner";
import { ScreenSlide } from "@/shell/ui/frame/screen-slide";
import { routeSkeletonFor } from "@/shell/ui/frame/route-skeleton";
import { Skeleton } from "@/shared/ui/skeleton";
import { useAppStore } from "@/store/app-store";

const WIZARD_PREFIX = "/app/bill/new";

const navItems = [
  { href: "/app", icon: Home, label: "Início" },
  {
    href: "/app/conversations",
    icon: MessageSquare,
    label: "Conversas",
    badge: true as const,
  },
  { href: WIZARD_PREFIX, icon: Plus, label: "Nova", primary: true },
  { href: "/app/groups", icon: Users, label: "Grupos" },
  { href: "/app/profile", icon: User, label: "Perfil" },
];

const bellSkeleton = <Skeleton className="size-11 rounded-full" />;

function NavBar({ counted, pendingHref }: { counted: boolean; pendingHref: string | null }) {
  const pathname = usePathname();
  const unreadTotal = useAppStore((state) => (counted ? selectUnreadTotal(state) : 0));
  const reducedMotion = useReducedMotion();

  const location = pendingHref ?? pathname;

  return (
    <nav
      aria-label="Navegação principal"
      data-tour="nav-bar"
      className="z-30 shrink-0 border-t border-border glass md:order-first md:w-28 md:border-t-0 md:border-r compact:md:order-last compact:md:w-full compact:md:border-r-0 compact:md:border-t"
    >
      <div className="mx-auto flex h-16 max-w-lg items-center justify-around px-2 md:h-full md:flex-col md:justify-start md:gap-3 md:px-3 md:py-6 compact:h-12 compact:md:flex-row compact:md:justify-around compact:md:gap-0 compact:md:px-2 compact:md:py-0">
        {navItems.map((item) => {
          const isActive = item.href === "/app" ? location === "/app" : location.startsWith(item.href);
          const primary = "primary" in item;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-label={primary ? "Nova conta" : `${item.label}${"badge" in item && unreadTotal > 0 ? `, ${unreadTotal} não lidas` : ""}`}
              aria-current={isActive ? "page" : undefined}
              onClick={() => haptics.tap()}
              className={cn(
                "relative flex min-h-11 min-w-11 flex-col items-center justify-center gap-1 rounded-2xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:w-full md:py-3 compact:md:w-auto compact:md:py-0",
                primary && "-mt-5 md:order-first md:mt-0 md:mb-3 compact:mt-0 compact:md:order-none compact:md:mb-0 max-md:group-has-[[data-slot=chat-composer]]/shell:mt-0",
                isActive ? "text-primary-text" : "text-muted-foreground",
              )}
            >
              {isActive && <motion.span
                layoutId={reducedMotion ? undefined : "shell-nav-active"}
                transition={springs.snappy}
                className="absolute inset-0 rounded-2xl bg-primary/10"
              />}
              <motion.span
                whileTap={reducedMotion ? undefined : { scale: 0.92 }}
                className={cn("relative flex items-center justify-center", primary && "gradient-primary size-14 rounded-2xl text-gradient-foreground shadow-lg shadow-primary/20 compact:size-11 max-md:group-has-[[data-slot=chat-composer]]/shell:size-11")}
              >
                <item.icon aria-hidden="true" className={primary ? "size-6" : "size-5"} strokeWidth={isActive ? 2.5 : 2} />
                {"badge" in item && <UnreadBadge count={unreadTotal} />}
              </motion.span>
              <span className="relative text-xs font-semibold compact:hidden">{item.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

/** Routes where a top-edge pull means "reload this list". */
const PULL_TO_REFRESH_PATHS: Record<string, true> = {
  "/app": true,
  "/app/groups": true,
  "/app/conversations": true,
  "/app/bills": true,
  "/app/charges": true,
  "/app/activity": true,
};

const SESSION_CAPTURE_DEADLINE_MS = 15_000;
const PULL_DONE_MS = 1_000;

export function AppShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { keyboardOpen } = useAppViewport();
  const pendingNavigation = usePendingNavigation();
  const pendingPath = pendingNavigation.showSkeleton ? pendingNavigation.href : null;
  const leaving = pendingPath !== null && routeSkeletonFor(pendingPath) !== null;
  const shownPath = leaving ? pendingPath : pathname;
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notificationsAnchor, setNotificationsAnchor] = useState<HTMLElement | null>(null);
  const invitations = useAppStore(selectPendingInvitations);

  const hydrated = useAppStore((s) => s.hydrated);
  const me = useAppStore((s) => s.me);
  const bootstrapStatus = useAppStore((s) => s.bootstrapStatus);
  const bootstrapErrorCode = useAppStore((s) => s.bootstrapErrorCode);
  const lastBootstrappedAccountId = useAppStore((s) => s.lastBootstrappedAccountId);
  const groups = useAppStore(useShallow((s) => s.groups));
  const displayedArchivedGroupIds = useAppStore(selectDisplayedArchivedGroupIds);
  const activityViewedAt = useAppStore(useShallow((s) => s.activityViewedAt));
  const keyStatus = useKeyStore((s) => s.status);
  const approvals = useKeyStore((s) => s.deviceApprovalRequests);
  const supportFailures = useKeyStore((s) => s.supportFailures);

  const [sessionCapture, setSessionCapture] = useState<{ auth: number; userId: string | null } | null>(null);
  const [captureRound, setCaptureRound] = useState(0);
  // Subscribing re-renders on every generation advance, so no screen keeps
  // speaking for the previous epoch's subject while the next read is pending.
  const authGeneration = useSyncExternalStore(onAuthGenerationChange, getAuthGeneration, getAuthGeneration);

  // The live session for the running epoch, read once per epoch. A persisted
  // `me` alone proves nothing: it may belong to a previous account, so every
  // use of cached data waits for this read.
  const sessionEpoch = sessionCapture !== null && sessionCapture.auth === authGeneration
    ? sessionCapture
    : null;
  // Known-good means this account's own bootstrap committed this epoch, or
  // the persisted cache belongs to the live session's account.
  const knownGood = me !== null && lastBootstrappedAccountId === me.id
    && (bootstrapStatus === "ready" || (sessionEpoch !== null && sessionEpoch.userId === me.id));
  const signedOut = hydrated && sessionEpoch !== null && sessionEpoch.userId === null;
  const navHidden = keyboardOpen || signedOut || shownPath.startsWith(WIZARD_PREFIX);
  const readyAccountId = hydrated && bootstrapStatus === "ready" && knownGood ? lastBootstrappedAccountId : null;
  const notificationTapsOpen = useAppStore(selectNotificationTapsOpen);

  const mainRef = useRef<HTMLElement>(null);
  const scrollTop = useRef(0);
  const leftFrom = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (leaving) {
      leftFrom.current = pathname;
      return;
    }
    if (leftFrom.current === pathname && mainRef.current) mainRef.current.scrollTop = scrollTop.current;
    leftFrom.current = null;
  }, [leaving, pathname]);

  const stay = useCallback(() => {
    router.replace(`${window.location.pathname}${window.location.search}`);
  }, [router]);
  useBackHandler(leaving, stay);

  const [retrying, setRetrying] = useState(false);
  const [deletionBusy, setDeletionBusy] = useState(false);
  const [deletionError, setDeletionError] = useState<string | null>(null);

  const finishDeletion = useCallback(async () => {
    const userId = sessionEpoch !== null ? sessionEpoch.userId : null;
    if (userId === null) return;
    // The epoch this finish starts under; the deletion replaces it with the
    // one its own sign-out confirms, so an account that took over mid-flight
    // keeps its screen and its navigation.
    let settledAuth = getAuthGeneration();
    setDeletionBusy(true);
    setDeletionError(null);
    let finished = false;
    try {
      const result = await deleteAccount(userId, (auth) => {
        settledAuth = auth;
      });
      if (getAuthGeneration() !== settledAuth) {
        if (!result.ok) {
          console.error("[app-shell] account deletion failed after the session changed:", result);
        }
        return;
      }
      if (result.ok) {
        finished = true;
        router.replace("/excluir-conta?excluida=1");
        return;
      }
      setDeletionError(
        result.code === "unauthenticated"
          ? "Sua sessão foi encerrada. Entre de novo para verificar se a exclusão foi concluída."
          : "Não deu para excluir sua conta do Dividimos. Tente novamente.",
      );
    } catch (err) {
      if (err instanceof AccountLocalWipeError) {
        if (getAuthGeneration() === settledAuth) {
          finished = true;
          router.replace("/excluir-conta?excluida=1&limpeza=parcial");
        } else {
          console.error("[app-shell] account deletion left local data behind after the session changed:", err.causes);
        }
        return;
      }
      if (getAuthGeneration() === settledAuth) {
        setDeletionError("Não deu para excluir sua conta do Dividimos. Tente novamente.");
      } else {
        console.error("[app-shell] account deletion failed after the session changed:", err);
      }
    } finally {
      if (!finished) setDeletionBusy(false);
    }
  }, [sessionEpoch, router]);

  // Where a session-less exit goes. A notification tap held while the
  // session was in doubt rides along; /auth re-applies it after login.
  const routeOnUnauthenticated = useCallback((): string => {
    const held = takeHeldNotificationDestination();
    return held === null ? "/auth" : notificationTapHref(held, false);
  }, []);

  const retryBootstrap = useCallback(() => {
    if (bootstrapErrorCode === "session_unavailable") {
      useAppStore.getState().setBootstrapLoading();
      setCaptureRound((round) => round + 1);
      return;
    }
    setRetrying(true);
    runBootstrap()
      .catch((err) => {
        if (err instanceof LedgerError && err.code === "account_deleted") return;
        if (err instanceof LedgerError && (err.code === "unauthenticated" || err.code === "session_revoked")) {
          router.replace(routeOnUnauthenticated());
          return;
        }
        toast.error(ledgerErrorMessage(err));
      })
      .finally(() => setRetrying(false));
  }, [bootstrapErrorCode, router, routeOnUnauthenticated]);

  const reportBootstrapError = useCallback(
    (err: unknown) => {
      if (err instanceof LedgerError && err.code === "account_deleted") return;
      if (err instanceof LedgerError && (err.code === "unauthenticated" || err.code === "session_revoked")) {
        router.replace(routeOnUnauthenticated());
        return;
      }
      toast.error(ledgerErrorMessage(err));
    },
    [router, routeOnUnauthenticated],
  );

  useEffect(() => {
    void useAppStore.persist.rehydrate();

    const refreshApprovals = () => { void refreshDeviceApprovalInbox().catch(() => {}); };
    const stopRealtime = startRealtime(refreshApprovals);
    const stopWatchingKeys = useKeyStore.subscribe((state, previous) => {
      if (state.status === "ready" && (previous.status !== "ready" || previous.userId !== state.userId)) {
        refreshApprovals();
        void refreshLockedLedgers().catch(() => undefined);
      }
    });
    const onVisible = () => {
      if (document.visibilityState === "visible") refreshApprovals();
    };
    document.addEventListener("visibilitychange", onVisible);
    refreshApprovals();
    const stopAuth = attachAuthListener(() => {
      router.replace(routeOnUnauthenticated());
    }, reportBootstrapError);
    const stopPixVault = attachPixVaultSync();

    return () => {
      stopRealtime();
      stopAuth();
      stopWatchingKeys();
      stopPixVault();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [router, reportBootstrapError, routeOnUnauthenticated]);

  // Startup session authority: the SDK session decides whose cached data
  // this device may show. One read per epoch (initialization and every
  // generation advance); a read that resolves late never overwrites a newer
  // epoch's.
  useEffect(() => {
    if (!hydrated) return;
    let current = true;
    let epoch = 0;
    let deadline: number | undefined;
    const settle = (mine: number, auth: number, userId: string | null) => {
      if (!current || mine !== epoch) return;
      window.clearTimeout(deadline);
      const store = useAppStore.getState();
      if (store.bootstrapErrorCode === "session_unavailable") store.setBootstrapLoading();
      setSessionCapture({ auth, userId });
    };
    const capture = () => {
      const auth = getAuthGeneration();
      const mine = ++epoch;
      window.clearTimeout(deadline);
      deadline = window.setTimeout(() => {
        if (!current || mine !== epoch) return;
        const store = useAppStore.getState();
        if (store.bootstrapErrorCode !== "account_deleted") store.setBootstrapError("session_unavailable");
      }, SESSION_CAPTURE_DEADLINE_MS);
      void currentSessionUserId().then(
        (userId) => settle(mine, auth, userId),
        () => settle(mine, auth, null),
      );
    };
    capture();
    const stopGenerationWatch = onAuthGenerationChange(capture);
    return () => {
      current = false;
      window.clearTimeout(deadline);
      stopGenerationWatch();
    };
  }, [hydrated, captureRound]);

  useEffect(() => {
    if (!hydrated || sessionEpoch === null) return;
    if (sessionEpoch.userId === null && isDeletionEpoch(sessionEpoch.auth)) return;
    // The persisted profile never chooses whose cached ledgers get painted or
    // whose keys get ensured: the live session's account does.
    if (sessionEpoch.userId !== null) void paintCachedLedgers();
    const keys = useKeyStore.getState();
    if (sessionEpoch.userId !== null && keys.account?.userId !== sessionEpoch.userId &&
        useAppStore.getState().me?.id === sessionEpoch.userId) {
      void ensureAccountKeys(sessionEpoch.userId)
        .catch((error: unknown) => logSyncFailure("[app-shell] account keys failed:", error))
        .then(() => runBootstrap())
        .catch(reportBootstrapError);
      return attachVisibilityRefresh(reportBootstrapError);
    }
    runBootstrap().catch(reportBootstrapError);
    return attachVisibilityRefresh(reportBootstrapError);
  }, [hydrated, sessionEpoch, reportBootstrapError]);

  useEffect(() => {
    if (readyAccountId === null || useKeyStore.getState().account?.userId === readyAccountId) return;
    void ensureAccountKeys(readyAccountId).catch((error: unknown) =>
      logSyncFailure("[app-shell] account keys failed:", error));
  }, [readyAccountId]);

  const nothingSavedHere = hydrated && lastBootstrappedAccountId === null;
  useEffect(() => {
    if (nothingSavedHere) preloadMiniature("orelhao");
  }, [nothingSavedHere]);

  useEffect(() => {
    if (keyStatus !== "needs_unlock") return;
    router.replace(`/auth/unlock?next=${encodeURIComponent(`${pathname}${window.location.search}`)}`);
  }, [keyStatus, router, pathname]);

  useEffect(() => {
    // Only an explicitly decoded, committed profile may route to onboarding: a
    // failed profile read must never look like "not onboarded".
    if (hydrated && knownGood && bootstrapStatus === "ready" && me && !me.onboarded) {
      // Carry where they were headed, so onboarding returns them to it
      // instead of dropping them on the dashboard.
      const destination = `${pathname}${window.location.search}`;
      router.replace(`/auth/onboard?next=${encodeURIComponent(destination)}`);
    }
  }, [hydrated, knownGood, bootstrapStatus, me, router, pathname]);

  useEffect(() => {
    // FCM tokens rotate while the app is closed. Refreshing here means an
    // opted-in device is reachable from the next cold start, instead of only
    // after the user happens to open Settings or a group.
    if (!knownGood || !me || !hasNativePushConsent(me.id)) return;
    void registerNativePushToken().catch(() => {
      // A failed refresh leaves the previous token registered; the next
      // startup or an explicit visit to Settings tries again.
    });
  }, [knownGood, me]);

  // Replay a notification tap that arrived while taps were not open yet. One
  // replay per tap: the slot empties here.
  useEffect(() => {
    if (!notificationTapsOpen) return;
    const destination = takeHeldNotificationDestination();
    if (destination !== null) router.push(destination);
  }, [notificationTapsOpen, router]);

  // The badge is derived from authoritative snapshots and this account's own
  // recorded view, so there is no second unread store to fall out of sync.
  const unread = useMemo(() => {
    if (!knownGood || me === null) return false;
    return hasUnreadActivity(newestActivityAt(groups, displayedArchivedGroupIds), activityViewedAt[me.id]);
  }, [knownGood, me, groups, displayedArchivedGroupIds, activityViewedAt]);

  const bellCount = approvals.length + invitations.length;

  const unifiedBell = useMemo(
    () => (
      <IconButton
        aria-label={`Notificações${bellCount > 0 ? `, ${bellCount} pendente${bellCount > 1 ? "s" : ""}` : ""}${unread ? ", atividade nova" : ""}`}
        onClick={(event) => {
          haptics.tap();
          setNotificationsAnchor(event.currentTarget);
          setNotificationsOpen(true);
        }}
        className="relative rounded-full"
      >
        <Bell className="size-5" aria-hidden="true" />
        {bellCount > 0 && (
          <span
            aria-hidden="true"
            className="absolute right-1.5 top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-2xs font-bold text-destructive-foreground"
          >
            {bellCount}
          </span>
        )}
        {unread && <span aria-hidden="true" className="absolute right-2.5 top-2.5 h-2 w-2 rounded-full bg-primary" />}
      </IconButton>
    ),
    [bellCount, unread],
  );

  // A preview anchored to a header button must not survive the navigation
  // that unmounts that button.
  useEffect(() => {
    setNotificationsOpen(false);
    setNotificationsAnchor(null);
  }, [pathname]);

  useEffect(() => {
    let handle: { remove: () => Promise<void> } | null = null;
    let cancelled = false;
    (async () => {
      try {
        const { Capacitor } = await import("@capacitor/core");
        if (!Capacitor.isNativePlatform()) return;
        const { PushNotifications } = await import(
          "@capacitor/push-notifications"
        );
        const listener = await PushNotifications.addListener(
          "pushNotificationActionPerformed",
          (action) => {
            const destination = resolveNotificationDestination(
              action.notification?.data?.url,
            );
            if (destination === null) return;
            if (selectNotificationTapsOpen(useAppStore.getState())) {
              // An older held tap must not replay over this newer one.
              takeHeldNotificationDestination();
              router.push(destination);
            } else {
              holdNotificationDestination(destination);
            }
          },
        );
        if (cancelled) {
          await listener.remove();
        } else {
          handle = listener;
        }
      } catch {
        // Capacitor not available (e.g. web) — ignore
      }
    })();
    return () => {
      cancelled = true;
      handle?.remove().catch(() => {});
    };
  }, [router]);

  const handleRefresh = useCallback(async (): Promise<boolean> => {
    try {
      const shouldRefreshActivity = useAppStore.getState().activity.read.status !== "idle";
      await Promise.all([
        runBootstrap(),
        shouldRefreshActivity ? loadActivity() : Promise.resolve(),
      ]);
      return true;
    } catch (err) {
      if (err instanceof LedgerError && err.code === "account_deleted") return false;
      if (err instanceof LedgerError && (err.code === "unauthenticated" || err.code === "session_revoked")) {
        router.replace(routeOnUnauthenticated());
        return false;
      }
      toast.error(ledgerErrorMessage(err));
      return false;
    }
  }, [router, routeOnUnauthenticated]);

  const [refreshing, setRefreshing] = useState(false);
  const refreshInFlight = useRef(false);
  // One refresh at a time, whether the header button or the pull asked for it.
  const refresh = useCallback(async (): Promise<boolean> => {
    if (refreshInFlight.current) return false;
    refreshInFlight.current = true;
    setRefreshing(true);
    try {
      // Success feedback would otherwise fire on a failed refresh and tell the
      // user their data is current when it is not.
      const refreshed = await handleRefresh();
      if (refreshed) haptics.success();
      else haptics.error();
      return refreshed;
    } finally {
      refreshInFlight.current = false;
      setRefreshing(false);
    }
  }, [handleRefresh]);

  const screenRefresh = useMemo(
    () => ({ refreshing, refresh: () => void refresh() }),
    [refreshing, refresh],
  );

  // Wizards, detail screens, and settings never reload from a pull: the
  // gesture there is almost always a mis-read scroll or slider drag.
  const refreshEligible =
    PULL_TO_REFRESH_PATHS[pathname] === true && !keyboardOpen && !notificationsOpen && !refreshing && pendingNavigation.href === null;

  // The hook reports the release synchronously; the refresh itself stays
  // async here so the pill keeps riding the offset until the data settles.
  const [pull, setPull] = useState<"idle" | "refreshing" | "done">("idle");
  const onPull = useCallback(() => {
    setPull("refreshing");
    refresh().then(
      (refreshed) => setPull(refreshed ? "done" : "idle"),
      () => setPull("idle"),
    );
  }, [refresh]);
  useEffect(() => {
    if (pull !== "done") return;
    const timer = window.setTimeout(() => setPull("idle"), PULL_DONE_MS);
    return () => window.clearTimeout(timer);
  }, [pull]);

  const { distance: pullDistance, handlers: pullHandlers } = usePullGesture({
    enabled: refreshEligible,
    ignore: PULL_IGNORE_CONTROLS,
    onPull,
  });
  const reducedMotion = useReducedMotion() ?? false;
  // The content opens a gap the indicator rides in; at the threshold, and
  // while the pull's refresh runs, the gap fits the whole pill.
  let contentOffset = 0;
  if (!reducedMotion) contentOffset = pull === "idle" ? pullDistance * 0.55 : 52;

  const [detectingKeys, setDetectingKeys] = useState(false);
  const retryKeyDetection = useCallback(() => {
    const userId = useAppStore.getState().me?.id ?? null;
    if (userId === null) return;
    setDetectingKeys(true);
    void ensureAccountKeys(userId)
      .catch((error: unknown) => toast.error(ledgerErrorMessage(error)))
      .finally(() => setDetectingKeys(false));
  }, []);

  if (keyStatus === "unsupported") {
    const platform = Capacitor.getPlatform();
    return (
      <UnsupportedDeviceScreen
        platform={platform === "ios" || platform === "android" ? platform : "web"}
        failures={supportFailures}
        retrying={detectingKeys}
        onRetry={retryKeyDetection}
      />
    );
  }

  const ready = hydrated && knownGood;
  const RouteSkeleton = !ready || leaving ? routeSkeletonFor(shownPath) : null;

  // The retry speaks for the account the live session named when the
  // bootstrap reported the deletion; a subject from an older epoch never
  // finishes here.
  const pendingDeletion = bootstrapErrorCode === "account_deleted"
    && sessionEpoch !== null
    && sessionEpoch.userId !== null;

  return (
    <>
      {pendingDeletion ? (
        <AccountDeletionPending
          busy={deletionBusy}
          error={deletionError}
          onRetry={() => {
            void finishDeletion();
          }}
        />
      ) : hydrated && !knownGood && bootstrapStatus === "error" ? (
        <div className="flex h-full min-h-0 flex-col items-center justify-center">
          <SyncErrorState
            title="Não conseguimos carregar sua conta"
            miniature={bootstrapErrorCode === null || bootstrapErrorCode === "network" ? "orelhao" : undefined}
            message={
              bootstrapErrorCode === null
                ? "Parece que você está sem conexão."
                : ledgerErrorMessage(new LedgerError(bootstrapErrorCode))
            }
            onRetry={retryBootstrap}
            retrying={retrying}
          />
        </div>
      ) : (
        <div className="group/shell relative flex h-full min-h-0 flex-col overflow-hidden bg-background md:flex-row compact:md:flex-col">

          <PullToRefreshIndicator
            distance={pullDistance}
            threshold={PULL_THRESHOLD}
            contentOffset={contentOffset}
            refreshing={pull === "refreshing"}
            done={pull === "done"}
          />

          <main
            ref={mainRef}
            onScroll={(event) => {
              if (!leaving) scrollTop.current = event.currentTarget.scrollTop;
            }}
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-y-contain"
            {...pullHandlers}
          >
            <SavedDataBanner status={bootstrapStatus} onRetry={retryBootstrap} />
            <ScreenHeaderActionsContext.Provider
              value={
                  shownPath.startsWith(WIZARD_PREFIX) ? null : ready ? unifiedBell : bellSkeleton
              }
            >
              <ScreenRefreshContext.Provider value={screenRefresh}>
                <motion.div
                  animate={{ y: contentOffset }}
                  transition={pullDistance > 0 ? { duration: 0 } : springs.snappy}
                  className={cn("mx-auto min-h-0 w-full max-w-lg flex-1 md:max-w-2xl", !navHidden && "pb-4 compact:pb-0 has-[[data-slot=chat-composer]]:pb-0")}
                >
                  <ScreenSlide pathname={shownPath} className="h-full md:[&>*>*]:max-w-none">
                    {ready && (
                      <div hidden={RouteSkeleton !== null} className="h-full">
                        {children}
                      </div>
                    )}
                    {RouteSkeleton && (
                      <ScreenBackContext.Provider value={leaving ? stay : null}>
                        <div className="h-full">
                          <RouteSkeleton />
                        </div>
                      </ScreenBackContext.Provider>
                    )}
                  </ScreenSlide>
                </motion.div>
              </ScreenRefreshContext.Provider>
            </ScreenHeaderActionsContext.Provider>
          </main>

          {ready && (
            <>
              <OnboardingTour userId={me.id} />
              <DeviceApprovalInbox
                key={me.id}
                open={notificationsOpen}
                onOpenChange={setNotificationsOpen}
                approvals={approvals}
                invitations={invitations}
                meId={me.id}
                anchor={notificationsAnchor}
              />
            </>
          )}

          {!navHidden && <NavBar counted={ready} pendingHref={pendingNavigation.href} />}
        </div>
      )}
    </>
  );
}
