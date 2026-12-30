"use client";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import {
  NavigationPromisesContext,
  PathParamsContext,
  PathnameContext,
  SearchParamsContext,
} from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { useSearchParams } from "next/navigation";
import { useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { useAppViewport } from "@/shared/device/use-app-viewport";
import { useTextScale } from "@/shared/device/use-text-scale";
import { isNavBarHidden } from "@/shell/domain/shell-routes";
import { NotificationsBell } from "@/shell/ui/frame/notifications-bell";
import { ShellFrame } from "@/shell/ui/frame/shell-frame";
import { useNotificationsInbox } from "@/shell/ui/frame/use-notifications-inbox";
import { usePullToRefresh } from "@/shell/ui/frame/use-pull-to-refresh";
import { useShownScreen } from "@/shell/ui/frame/use-shown-screen";
import { openScreen } from "./open-screen";
import { marina } from "./sample/people";
import type { Screen } from "./screen";

const nothing = () => undefined;

const stillRouter = {
  push: nothing,
  replace: nothing,
  prefetch: nothing,
  back: nothing,
  forward: nothing,
  refresh: nothing,
  bfcacheId: "0",
};

function useScreenSearch(screen: Screen): URLSearchParams {
  const live = useSearchParams();
  const [opened] = useState(live);
  return useMemo(() => {
    if (live === opened) return new URLSearchParams(screen.search);
    const search = new URLSearchParams(live.toString());
    search.delete("s");
    search.delete("theme");
    return search;
  }, [live, opened, screen.search]);
}

function Address({ screen, children }: { screen: Screen; children: ReactNode }) {
  const search = useScreenSearch(screen);
  return (
    <AppRouterContext.Provider value={stillRouter}>
      <NavigationPromisesContext.Provider value={null}>
        <PathnameContext.Provider value={screen.path}>
          <PathParamsContext.Provider value={screen.params ?? null}>
            <SearchParamsContext.Provider value={search}>{children}</SearchParamsContext.Provider>
          </PathParamsContext.Provider>
        </PathnameContext.Provider>
      </NavigationPromisesContext.Provider>
    </AppRouterContext.Provider>
  );
}

function PreviewShell({ opening, children }: { opening: boolean; children?: ReactNode }) {
  const { keyboardOpen } = useAppViewport();
  useTextScale();
  const { screen, mainRef, rememberScroll } = useShownScreen();
  const inbox = useNotificationsInbox({ knownGood: !opening });
  const pull = usePullToRefresh({
    routeOnUnauthenticated: () => "/auth",
    keyboardOpen,
    notificationsOpen: inbox.open,
    pendingHref: null,
  });
  return (
    <ShellFrame
      readyMeId={opening ? null : marina.id}
      screen={screen}
      mainRef={mainRef}
      onScroll={rememberScroll}
      navHidden={isNavBarHidden(screen.path, keyboardOpen)}
      pull={pull}
      inbox={inbox}
      bell={<NotificationsBell bellCount={inbox.bellCount} unread={inbox.unread} onOpen={inbox.openFromBell} />}
      bootstrapStatus={opening ? "loading" : "ready"}
      onRetry={nothing}
    >
      {children}
    </ShellFrame>
  );
}

function ScreenBody({ screen }: { screen: Screen }) {
  if (screen.shell === "opening") return <PreviewShell opening />;
  if (screen.shell === "none") return screen.render();
  return <PreviewShell opening={false}>{screen.render()}</PreviewShell>;
}

function keepLinksStill(event: MouseEvent): void {
  if (event.target instanceof Element && event.target.closest("a[href]")) event.preventDefault();
}

export function ScreenPreview({ screenRef, screen }: { screenRef: string; screen: Screen }) {
  useState(() => {
    if (screen.shell !== "opening") openScreen(screen);
  });
  return (
    <Address screen={screen}>
      <div data-screen-ready={screenRef} className="flex min-h-0 flex-1 flex-col" onClickCapture={keepLinksStill}>
        <ScreenBody screen={screen} />
      </div>
    </Address>
  );
}
