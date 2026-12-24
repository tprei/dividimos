"use client";

import { useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import {
  UnlockAccountsScreen,
  type UnlockScreenState,
} from "@/keys/ui/unlock/unlock-accounts-screen";
import { UnsupportedDeviceScreen } from "@/keys/ui/unlock/unsupported-device-screen";
import { useClientOnly } from "@/shared/device/use-client-only";
import { supportsPasskeyBackup } from "@/keys/infrastructure/passkey";
import { safeRedirect } from "@/shared/kernel/safe-redirect";
import { listPasskeyBackups, restorePasskeyBackup } from "@/keys/application/back-up-account";
import { attachAuthListener } from "@/account/application/sign-in-listener";
import {
  abandonDeviceApproval,
  advanceDeviceApproval,
  cancelDeviceApproval,
  startDeviceApproval,
} from "@/keys/application/approve-device";
import { listAccountDevices } from "@/keys/infrastructure/device-approval-rpc";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import {
  unlockAccountKeys,
  recoveryAccountUserId,
  startWithoutBackup,
} from "@/keys/application/unlock-account";
import { loadGroupKeys } from "@/keys/application/load-group-keys";
import { subscribeDeviceApproval } from "@/keys/application/watch-device-approvals";
import { useAppStore } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import { currentSession } from "@/shared/backend/session";

const LOADING = { kind: "loading", done: 0, total: 0 } satisfies UnlockScreenState;
const UNLOCKING = { ...LOADING, unlocking: true } satisfies UnlockScreenState;
type Request = {
  id: string | null; timer?: ReturnType<typeof setTimeout>; busy: boolean; dirty: boolean;
};

export function UnlockPageClient({ userId, next }: { userId: string; next: string }) {
  const router = useRouter();
  const status = useKeyStore((state) => state.status);
  const supportFailures = useKeyStore((state) => state.supportFailures);
  const [state, setState] = useState<UnlockScreenState>(LOADING);
  const [hasOtherDevice, setHasOtherDevice] = useState(false);
  const [hasPasskeyBackup, setHasPasskeyBackup] = useState(false);
  const passkeySupported = useClientOnly(supportsPasskeyBackup);
  const actions = useRef<{
    retry: () => void; start: () => void; friends: () => void; passkey: () => void; cancel: () => void;
  } | null>(null);
  const destination = safeRedirect(next);

  useEffect(() => {
    const session = currentSession();
    let active = true;
    let redirected = false;
    let busy = false;
    let request: Request | null = null;
    const mounted = () => active && session.isCurrent();
    const current = () => mounted() && useKeyStore.getState().userId === userId;
    const fail = (error: unknown, retry = !!useKeyStore.getState().account) => {
      if (!mounted()) return;
      const message = error instanceof RequestError && error.code === "request_obsolete" ? error.message : requestErrorMessage(error);
      setState({ kind: "error", message, retry });
    };
    const cancel = () => {
      clearTimeout(request?.timer);
      if (request?.id) cancelDeviceApproval(request.id);
      request = null;
    };
    const abandon = async (requestId: string) => {
      try {
        await abandonDeviceApproval(requestId, userId);
      } catch (error) {
        if (error instanceof RequestError && (error.code === "request_obsolete" || error.code === "request_not_found" || error.code === "unauthenticated")) return;
        toast.error(requestErrorMessage(error));
      }
    };
    const proceed = () => {
      if (!current() || redirected || useKeyStore.getState().status !== "ready") return;
      redirected = true;
      router.replace(destination);
    };
    const load = async (mode: "check" | "friends") => {
      if (busy || !mounted() || request) return;
      busy = true;
      setState(LOADING);
      try {
        if (mode === "friends") {
          if (!current()) return;
          await startWithoutBackup();
          proceed();
          return;
        }
        const sessionUserId = await recoveryAccountUserId();
        if (!mounted()) return;
        if (sessionUserId !== userId) {
          router.refresh();
          fail(new RequestError("unauthenticated"), true);
          return;
        }
        await unlockAccountKeys(userId);
        if (!current()) return;
        if (useKeyStore.getState().status === "ready") {
          await loadGroupKeys();
          proceed();
        } else if (useKeyStore.getState().status === "needs_unlock") {
          const [devices, backups] = await Promise.all([
            listAccountDevices(), supportsPasskeyBackup() ? listPasskeyBackups() : [],
          ]);
          if (!current()) return;
          setHasOtherDevice(devices.some((device) => device.revokedAt === null && !device.current));
          setHasPasskeyBackup(backups.length > 0);
          setState({ kind: "choose" });
        }
      } catch (error) {
        fail(error, mode === "check" || !!useKeyStore.getState().account);
      } finally {
        busy = false;
      }
    };

    const reconcile = async (id: string | null) => {
      const attempt = request;
      if (!current() || !attempt?.id || (id !== null && id !== attempt.id)) return;
      attempt.dirty = true;
      if (attempt.busy) return;
      attempt.busy = true;
      try {
        while (attempt.dirty && current() && request === attempt) {
          attempt.dirty = false;
          const progress = await advanceDeviceApproval(attempt.id);
          if (!current() || request !== attempt) return;
          if (progress.kind === "restored") {
            cancel();
            proceed();
          } else setState({ kind: "waiting_approval", code: progress.code });
        }
      } catch (error) {
        if (!current() || request !== attempt) return;
        const obsolete = error instanceof RequestError && error.code === "request_obsolete";
        cancel();
        if (obsolete) fail(error, false);
        else fail(error);
      } finally {
        attempt.busy = false;
      }
    };
    const start = async () => {
      if (!current() || request || busy) return;
      const attempt: Request = { id: null, busy: false, dirty: false };
      request = attempt;
      setState({ kind: "waiting_approval", code: null });
      try {
        const { requestId, expiresAt } = await startDeviceApproval();
        if (!current() || request !== attempt) {
          if (current()) void abandon(requestId);
          else cancelDeviceApproval(requestId);
          return;
        }
        request.id = requestId;
        request.timer = setTimeout(() => {
          if (!current() || request !== attempt || useKeyStore.getState().status === "unlocking") return;
          cancel();
          setState({ kind: "error", message: "Esse pedido expirou. Peça de novo." });
        }, Math.max(0, Date.parse(expiresAt) - Date.now()));
        void reconcile(null);
      } catch (error) {
        if (!current() || request !== attempt) return;
        cancel();
        fail(error);
      }
    };
    const restoreWithPasskey = async () => {
      if (!current() || request || busy) return;
      busy = true;
      setState({ kind: "passkey_pending" });
      try {
        const result = await restorePasskeyBackup();
        if (!current()) return;
        if (result.kind === "ok") proceed();
        else setState({ kind: "passkey_failed", reason: result.kind });
      } catch (error) {
        fail(error);
      } finally {
        busy = false;
      }
    };
    const unsubscribe = subscribeDeviceApproval(userId, (id) => void reconcile(id));
    const stopAuth = attachAuthListener(() => {
      active = false;
      cancel();
      router.replace(`/auth?next=${encodeURIComponent(destination)}`);
    }, (error) => fail(error, true), { userId });
    const stopKeys = useKeyStore.subscribe(() => {
      if (!active || session.isCurrent()) return;
      active = false;
      cancel();
      router.refresh();
    });
    void useAppStore.persist.rehydrate();
    actions.current = {
      retry: () => void load("check"),
      start: () => void start(),
      friends: () => void load("friends"),
      passkey: () => void restoreWithPasskey(),
      cancel: () => {
        if (!current() || useKeyStore.getState().status === "unlocking") return;
        const id = request?.id ?? null;
        cancel();
        setState({ kind: "choose" });
        if (id !== null) void abandon(id);
      },
    };
    void load("check");
    return () => {
      active = false;
      cancel();
      actions.current = null;
      stopKeys();
      unsubscribe();
      stopAuth();
    };
  }, [destination, router, userId]);

  if (status === "unsupported") {
    const platform = Capacitor.getPlatform();
    return <UnsupportedDeviceScreen platform={platform === "ios" || platform === "android" ? platform : "web"} failures={supportFailures} retrying={state === LOADING} onRetry={() => actions.current?.retry()} />;
  }
  return (
    <UnlockAccountsScreen
      hasPasskeyBackup={hasPasskeyBackup}
      passkeySupported={passkeySupported}
      hasOtherDevice={hasOtherDevice}
      state={status === "unlocking" ? UNLOCKING : state}
      onUsePasskey={() => actions.current?.passkey()}
      onApproveFromOtherDevice={() => actions.current?.start()}
      onStartWithoutBackup={() => state.kind === "error" && state.retry ? actions.current?.retry() : actions.current?.friends()}
      onCancelApproval={() => actions.current?.cancel()}
    />
  );
}
