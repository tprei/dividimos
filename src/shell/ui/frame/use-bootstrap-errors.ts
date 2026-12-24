"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import {
  notificationTapHref,
  takeHeldNotificationDestination,
} from "@/notifications/domain/notification-destination";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";

export function useBootstrapErrors() {
  const router = useRouter();

  // Where a session-less exit goes. A notification tap held while the
  // session was in doubt rides along; /auth re-applies it after login.
  const routeOnUnauthenticated = useCallback((): string => {
    const held = takeHeldNotificationDestination();
    return held === null ? "/auth" : notificationTapHref(held, false);
  }, []);

  const reportBootstrapError = useCallback(
    (err: unknown) => {
      if (err instanceof RequestError && err.code === "account_deleted") return;
      if (err instanceof RequestError && (err.code === "unauthenticated" || err.code === "session_revoked")) {
        router.replace(routeOnUnauthenticated());
        return;
      }
      toast.error(requestErrorMessage(err));
    },
    [router, routeOnUnauthenticated],
  );

  return { routeOnUnauthenticated, reportBootstrapError };
}
