"use client";

import { Capacitor } from "@capacitor/core";
import { useEffect, useMemo } from "react";
import { AccountDeletionPending } from "@/account/ui/settings/account-deletion-pending";
import { useKeyStore } from "@/keys/application/keys-store";
import { UnsupportedDeviceScreen } from "@/keys/ui/unlock/unsupported-device-screen";
import { useAppViewport } from "@/shared/device/use-app-viewport";
import { useTextScale } from "@/shared/device/use-text-scale";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { preloadMiniature } from "@/shared/ui/miniature";
import { SyncErrorState } from "@/shared/ui/sync-error-state";
import { isNavBarHidden } from "@/shell/domain/shell-routes";
import { useAppStore } from "@/store/app-store";
import { NotificationsBell } from "./notifications-bell";
import { ShellFrame } from "./shell-frame";
import { useAccountDeletion } from "./use-account-deletion";
import { useAccountSession } from "./use-account-session";
import { useAccountStartup } from "./use-account-startup";
import { useAppUpdate } from "./use-app-update";
import { useBootstrapErrors } from "./use-bootstrap-errors";
import { useNotificationsInbox } from "./use-notifications-inbox";
import { usePullToRefresh } from "./use-pull-to-refresh";
import { usePushTapListener } from "./use-push-tap-listener";
import { useShownScreen } from "./use-shown-screen";

export function AppShell({ children }: { children: React.ReactNode }) {
  const { keyboardOpen } = useAppViewport();
  useTextScale();
  const { screen, mainRef, rememberScroll } = useShownScreen();
  const hydrated = useAppStore((s) => s.hydrated);
  const me = useAppStore((s) => s.me);
  const bootstrapStatus = useAppStore((s) => s.bootstrapStatus);
  const bootstrapErrorCode = useAppStore((s) => s.bootstrapErrorCode);
  const lastBootstrappedAccountId = useAppStore((s) => s.lastBootstrappedAccountId);
  const keyStatus = useKeyStore((s) => s.status);
  const supportFailures = useKeyStore((s) => s.supportFailures);
  const { routeOnUnauthenticated, reportBootstrapError } = useBootstrapErrors();
  const { signIn, recaptureSession } = useAccountSession({ routeOnUnauthenticated, reportBootstrapError });
  // Known-good means this account's own start-up committed in this session, or
  // the persisted cache belongs to the live session's account.
  const knownGood =
    me !== null &&
    lastBootstrappedAccountId === me.id &&
    (bootstrapStatus === "ready" || (signIn !== null && signIn.userId === me.id));
  const signedOut = hydrated && signIn !== null && signIn.userId === null;
  const readyAccountId = hydrated && bootstrapStatus === "ready" && knownGood ? lastBootstrappedAccountId : null;
  const { retrying, retryBootstrap, detectingKeys, retryKeyDetection } = useAccountStartup({
    signIn,
    knownGood,
    readyAccountId,
    reportBootstrapError,
    routeOnUnauthenticated,
    recaptureSession,
  });
  const nothingSavedHere = hydrated && lastBootstrappedAccountId === null;
  useEffect(() => {
    if (nothingSavedHere) preloadMiniature("orelhao");
  }, [nothingSavedHere]);
  const { deletionBusy, deletionError, finishDeletion } = useAccountDeletion({ signIn });
  const inbox = useNotificationsInbox({ knownGood });
  usePushTapListener();
  useAppUpdate(screen.pendingHref !== null);
  const pull = usePullToRefresh({
    routeOnUnauthenticated,
    keyboardOpen,
    notificationsOpen: inbox.open,
    pendingHref: screen.pendingHref,
  });
  const bell = useMemo(
    () => <NotificationsBell bellCount={inbox.bellCount} unread={inbox.unread} onOpen={inbox.openFromBell} />,
    [inbox.bellCount, inbox.unread, inbox.openFromBell],
  );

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

  // The retry speaks for the account the live session named when the
  // bootstrap reported the deletion; a subject from an older epoch never
  // finishes here.
  const pendingDeletion = bootstrapErrorCode === "account_deleted" && signIn !== null && signIn.userId !== null;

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
                : requestErrorMessage(new RequestError(bootstrapErrorCode))
            }
            onRetry={retryBootstrap}
            retrying={retrying}
          />
        </div>
      ) : (
        <ShellFrame
          readyMeId={hydrated && knownGood ? me.id : null}
          screen={screen}
          mainRef={mainRef}
          onScroll={rememberScroll}
          navHidden={signedOut || isNavBarHidden(screen.path, keyboardOpen)}
          pull={pull}
          inbox={inbox}
          bell={bell}
          bootstrapStatus={bootstrapStatus}
          onRetry={retryBootstrap}
        >
          {children}
        </ShellFrame>
      )}
    </>
  );
}
