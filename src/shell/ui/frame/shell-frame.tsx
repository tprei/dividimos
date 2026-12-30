"use client";

import type { ReactElement, ReactNode, RefObject, UIEvent } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { OnboardingTour } from "@/account/ui/onboarding/onboarding-tour";
import { InstallContext, useInstall } from "@/shared/device/install";
import { InstallGuide } from "@/shared/ui/install-guide";
import { InstallMomentContext, useInstallVisit, type InstallMoment } from "@/shell/ui/home/use-install-hint";
import { PULL_THRESHOLD } from "@/shared/device/use-pull-gesture";
import { springs } from "@/shared/ui/animations";
import { cn } from "@/shared/ui/cn";
import { PullToRefreshIndicator } from "@/shared/ui/pull-to-refresh-indicator";
import { ScreenBackContext, ScreenHeaderActionsContext, ScreenRefreshContext } from "@/shared/ui/screen-header-actions";
import { Skeleton } from "@/shared/ui/skeleton";
import { DeviceApprovalInbox } from "@/shell/ui/activity/device-approval-inbox";
import { offersInstall, takesWholeScreen } from "@/shell/domain/shell-routes";
import { NavBar } from "./nav-bar";
import { routeSkeletonFor } from "./route-skeleton";
import { SavedDataBanner, type SavedDataBannerProps } from "./saved-data-banner";
import { ScreenSlide } from "./screen-slide";
import type { useNotificationsInbox } from "./use-notifications-inbox";
import type { usePullToRefresh } from "./use-pull-to-refresh";
import { useHoldHint } from "./use-hold-hint";
import type { ShownScreen } from "./use-shown-screen";

const CLEAR_OF_NAV = "pb-4 compact:pb-0";

type ShellFrameProps = {
  children: ReactNode;
  /** Null until this account's own data may be shown; the frame then holds the screen's skeleton. */
  readyMeId: string | null;
  screen: ShownScreen;
  mainRef: RefObject<HTMLElement | null>;
  onScroll: (event: UIEvent<HTMLElement>) => void;
  navHidden: boolean;
  pull: ReturnType<typeof usePullToRefresh>;
  inbox: ReturnType<typeof useNotificationsInbox>;
  bell: ReactElement;
  bootstrapStatus: SavedDataBannerProps["status"];
  onRetry: () => void;
};

export function ShellFrame({
  children,
  readyMeId,
  screen,
  mainRef,
  onScroll,
  navHidden,
  pull,
  inbox,
  bell,
  bootstrapStatus,
  onRetry,
}: ShellFrameProps) {
  const reducedMotion = useReducedMotion();
  const scrollToTop = () => mainRef.current?.scrollTo({ top: 0, behavior: reducedMotion ? "auto" : "smooth" });
  const ready = readyMeId !== null;
  const routeSkeleton = !ready || screen.leaving ? routeSkeletonFor(screen.path) : null;
  const headerAction = ready ? bell : <Skeleton className="size-11 rounded-full" />;
  const onHome = screen.path === "/app" && !screen.leaving && !inbox.open;
  const tourClear = onHome && inbox.bellCount === 0;
  const holdHint = useHoldHint({ userId: readyMeId, ready: bootstrapStatus === "ready", clear: onHome });
  const install = useInstall();
  const installable = install.browser !== null;
  const visit = useInstallVisit(ready && installable);
  const installMoment: InstallMoment | null =
    installable && visit !== null
      ? {
          visit,
          settled: bootstrapStatus === "ready" || bootstrapStatus === "error",
          free: bootstrapStatus === "ready" && tourClear && !holdHint.showing && !install.pending,
        }
      : null;

  return (
    <div className="group/shell relative flex h-full min-h-0 flex-col overflow-hidden bg-background md:flex-row compact:md:flex-col">
      <PullToRefreshIndicator
        distance={pull.pullDistance}
        threshold={PULL_THRESHOLD}
        contentOffset={pull.contentOffset}
        refreshing={pull.pull === "refreshing"}
        done={pull.pull === "done"}
      />

      <main
        ref={mainRef}
        onScroll={onScroll}
        className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-y-contain"
        {...pull.pullHandlers}
      >
        <SavedDataBanner status={bootstrapStatus} onRetry={onRetry} />
        <ScreenHeaderActionsContext.Provider value={takesWholeScreen(screen.path) ? null : headerAction}>
          <ScreenRefreshContext.Provider value={pull.screenRefresh}>
            <motion.div
              animate={{ y: pull.contentOffset }}
              transition={pull.pullDistance > 0 ? { duration: 0 } : springs.snappy}
              className="mx-auto min-h-0 w-full max-w-lg flex-1 md:max-w-2xl"
            >
              <InstallContext value={installable && offersInstall(screen.path) ? install : null}>
                <ScreenSlide pathname={screen.path} className="h-full md:[&>*>*]:max-w-none">
                  {ready && (
                    <div
                      hidden={routeSkeleton !== null}
                      className={cn("h-full", !navHidden && [CLEAR_OF_NAV, "has-[[data-slot=chat-composer]]:pb-0"])}
                    >
                      <InstallMomentContext value={installMoment}>{children}</InstallMomentContext>
                    </div>
                  )}
                  {routeSkeleton && (
                    <ScreenBackContext.Provider value={screen.leaving ? screen.stay : null}>
                      <div className={cn("h-full", !navHidden && CLEAR_OF_NAV)}>{routeSkeleton}</div>
                    </ScreenBackContext.Provider>
                  )}
                </ScreenSlide>
              </InstallContext>
            </motion.div>
          </ScreenRefreshContext.Provider>
        </ScreenHeaderActionsContext.Provider>
      </main>

      {install.browser !== null && install.browser !== "iphone" && (
        <InstallGuide browser={install.browser} open={install.guideOpen} onOpenChange={install.setGuideOpen} />
      )}
      {readyMeId !== null && (
        <>
          <OnboardingTour userId={readyMeId} ready={bootstrapStatus === "ready"} clear={tourClear} />
          <DeviceApprovalInbox
            key={readyMeId}
            open={inbox.open}
            onOpenChange={inbox.setOpen}
            approvals={inbox.approvals}
            invitations={inbox.invitations}
            meId={readyMeId}
            anchor={inbox.anchor}
          />
        </>
      )}

      {!navHidden && (
        <NavBar counted={ready} pendingHref={screen.pendingHref} onReselect={scrollToTop} holdHint={holdHint} />
      )}
    </div>
  );
}
