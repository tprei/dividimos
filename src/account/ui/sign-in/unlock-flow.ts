import type { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { attachAuthListener } from "@/account/application/sign-in-listener";
import {
  abandonDeviceApproval,
  advanceDeviceApproval,
  cancelDeviceApproval,
  startDeviceApproval,
} from "@/keys/application/approve-device";
import { listPasskeyBackups, restorePasskeyBackup } from "@/keys/application/back-up-account";
import { useKeyStore } from "@/keys/application/keys-store";
import { loadGroupKeys } from "@/keys/application/load-group-keys";
import { unlockAccountKeys, recoveryAccountUserId, startWithoutBackup } from "@/keys/application/unlock-account";
import { subscribeDeviceApproval } from "@/keys/application/watch-device-approvals";
import { listAccountDevices } from "@/keys/infrastructure/device-approval-rpc";
import { supportsPasskeyBackup } from "@/keys/infrastructure/passkey";
import type { UnlockScreenState } from "@/keys/ui/unlock/unlock-accounts-screen";
import { currentSession } from "@/shared/backend/session";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";

export const LOADING = { kind: "loading", done: 0, total: 0 } satisfies UnlockScreenState;

const CHECK_AGAIN_MS = 5_000;

export interface UnlockActions {
  retry: () => void;
  start: () => void;
  friends: () => void;
  passkey: () => void;
  cancel: () => void;
}

type UnlockRouter = ReturnType<typeof useRouter>;

type Request = {
  id: string | null;
  timer?: ReturnType<typeof setTimeout>;
  nextCheck?: ReturnType<typeof setTimeout>;
  busy: boolean;
  dirty: boolean;
};

export interface UnlockFlowOptions {
  userId: string;
  destination: string;
  router: UnlockRouter;
  setState: (state: UnlockScreenState) => void;
  setHasOtherDevice: (value: boolean) => void;
  setHasPasskeyBackup: (value: boolean) => void;
  actions: { current: UnlockActions | null };
}

interface UnlockContext {
  userId: string;
  destination: string;
  router: UnlockRouter;
  setState: (state: UnlockScreenState) => void;
  setHasOtherDevice: (value: boolean) => void;
  setHasPasskeyBackup: (value: boolean) => void;
  session: ReturnType<typeof currentSession>;
  active: boolean;
  redirected: boolean;
  busy: boolean;
  request: Request | null;
}

function mounted(ctx: UnlockContext): boolean {
  return ctx.active && ctx.session.isCurrent();
}

function current(ctx: UnlockContext): boolean {
  return mounted(ctx) && useKeyStore.getState().userId === ctx.userId;
}

function fail(ctx: UnlockContext, error: unknown, retry = !!useKeyStore.getState().account): void {
  if (!mounted(ctx)) return;
  const message =
    error instanceof RequestError && error.code === "request_obsolete" ? error.message : requestErrorMessage(error);
  ctx.setState({ kind: "error", message, retry });
}

function cancel(ctx: UnlockContext): void {
  clearTimeout(ctx.request?.timer);
  clearTimeout(ctx.request?.nextCheck);
  if (ctx.request?.id) cancelDeviceApproval(ctx.request.id);
  ctx.request = null;
}

async function abandon(ctx: UnlockContext, requestId: string): Promise<void> {
  try {
    await abandonDeviceApproval(requestId, ctx.userId);
  } catch (error) {
    if (
      error instanceof RequestError &&
      (error.code === "request_obsolete" || error.code === "request_not_found" || error.code === "unauthenticated")
    )
      return;
    toast.error(requestErrorMessage(error));
  }
}

function proceed(ctx: UnlockContext): void {
  if (!current(ctx) || ctx.redirected || useKeyStore.getState().status !== "ready") return;
  ctx.redirected = true;
  ctx.router.replace(ctx.destination);
}

async function load(ctx: UnlockContext, mode: "check" | "friends"): Promise<void> {
  if (ctx.busy || !mounted(ctx) || ctx.request) return;
  ctx.busy = true;
  ctx.setState(LOADING);
  try {
    if (mode === "friends") {
      if (!current(ctx)) return;
      await startWithoutBackup();
      proceed(ctx);
      return;
    }
    const sessionUserId = await recoveryAccountUserId();
    if (!mounted(ctx)) return;
    if (sessionUserId !== ctx.userId) {
      ctx.router.refresh();
      fail(ctx, new RequestError("unauthenticated"), true);
      return;
    }
    await unlockAccountKeys(ctx.userId);
    if (!current(ctx)) return;
    if (useKeyStore.getState().status === "ready") {
      await loadGroupKeys();
      proceed(ctx);
    } else if (useKeyStore.getState().status === "needs_unlock") {
      const [devices, backups] = await Promise.all([
        listAccountDevices(),
        supportsPasskeyBackup() ? listPasskeyBackups() : [],
      ]);
      if (!current(ctx)) return;
      ctx.setHasOtherDevice(devices.some((device) => device.revokedAt === null && !device.current));
      ctx.setHasPasskeyBackup(backups.length > 0);
      ctx.setState({ kind: "choose" });
    }
  } catch (error) {
    fail(ctx, error, mode === "check" || !!useKeyStore.getState().account);
  } finally {
    ctx.busy = false;
  }
}

/**
 * Each hint is sent once and a check whose answer is lost still reports waiting, so while the request
 * is open the next check never depends on another hint.
 */
async function reconcile(ctx: UnlockContext, id: string | null): Promise<void> {
  const attempt = ctx.request;
  if (!current(ctx) || !attempt?.id || (id !== null && id !== attempt.id)) return;
  attempt.dirty = true;
  if (attempt.busy) return;
  attempt.busy = true;
  clearTimeout(attempt.nextCheck);
  try {
    while (attempt.dirty && current(ctx) && ctx.request === attempt) {
      attempt.dirty = false;
      const progress = await advanceDeviceApproval(attempt.id);
      if (!current(ctx) || ctx.request !== attempt) return;
      if (progress.kind === "restored") {
        cancel(ctx);
        proceed(ctx);
      } else ctx.setState({ kind: "waiting_approval", code: progress.code });
    }
  } catch (error) {
    if (!current(ctx) || ctx.request !== attempt) return;
    const obsolete = error instanceof RequestError && error.code === "request_obsolete";
    cancel(ctx);
    if (obsolete) fail(ctx, error, false);
    else fail(ctx, error);
  } finally {
    attempt.busy = false;
    if (current(ctx) && ctx.request === attempt) {
      attempt.nextCheck = setTimeout(() => void reconcile(ctx, attempt.id), CHECK_AGAIN_MS);
    }
  }
}

async function start(ctx: UnlockContext): Promise<void> {
  if (!current(ctx) || ctx.request || ctx.busy) return;
  const attempt: Request = { id: null, busy: false, dirty: false };
  ctx.request = attempt;
  ctx.setState({ kind: "waiting_approval", code: null });
  try {
    const { requestId, expiresAt } = await startDeviceApproval();
    if (!current(ctx) || ctx.request !== attempt) {
      if (current(ctx)) void abandon(ctx, requestId);
      else cancelDeviceApproval(requestId);
      return;
    }
    attempt.id = requestId;
    attempt.timer = setTimeout(
      () => {
        if (!current(ctx) || ctx.request !== attempt || useKeyStore.getState().status === "unlocking") return;
        cancel(ctx);
        ctx.setState({ kind: "error", message: "Esse pedido expirou. Peça de novo." });
      },
      Math.max(0, Date.parse(expiresAt) - Date.now()),
    );
    void reconcile(ctx, null);
  } catch (error) {
    if (!current(ctx) || ctx.request !== attempt) return;
    cancel(ctx);
    fail(ctx, error);
  }
}

async function restoreWithPasskey(ctx: UnlockContext): Promise<void> {
  if (!current(ctx) || ctx.request || ctx.busy) return;
  ctx.busy = true;
  ctx.setState({ kind: "passkey_pending" });
  try {
    const result = await restorePasskeyBackup();
    if (!current(ctx)) return;
    if (result.kind === "ok") proceed(ctx);
    else ctx.setState({ kind: "passkey_failed", reason: result.kind });
  } catch (error) {
    fail(ctx, error);
  } finally {
    ctx.busy = false;
  }
}

export function startUnlockFlow(options: UnlockFlowOptions): () => void {
  const ctx: UnlockContext = {
    userId: options.userId,
    destination: options.destination,
    router: options.router,
    setState: options.setState,
    setHasOtherDevice: options.setHasOtherDevice,
    setHasPasskeyBackup: options.setHasPasskeyBackup,
    session: currentSession(),
    active: true,
    redirected: false,
    busy: false,
    request: null,
  };
  const unsubscribe = subscribeDeviceApproval(ctx.userId, (id) => void reconcile(ctx, id));
  const stopAuth = attachAuthListener(
    () => {
      ctx.active = false;
      cancel(ctx);
      ctx.router.replace(`/auth?next=${encodeURIComponent(ctx.destination)}`);
    },
    (error) => fail(ctx, error, true),
    { userId: ctx.userId },
  );
  const stopKeys = useKeyStore.subscribe(() => {
    if (!ctx.active || ctx.session.isCurrent()) return;
    ctx.active = false;
    cancel(ctx);
    ctx.router.refresh();
  });
  void useAppStore.persist.rehydrate();
  options.actions.current = {
    retry: () => void load(ctx, "check"),
    start: () => void start(ctx),
    friends: () => void load(ctx, "friends"),
    passkey: () => void restoreWithPasskey(ctx),
    cancel: () => {
      if (!current(ctx) || useKeyStore.getState().status === "unlocking") return;
      const id = ctx.request?.id ?? null;
      cancel(ctx);
      ctx.setState({ kind: "choose" });
      if (id !== null) void abandon(ctx, id);
    },
  };
  void load(ctx, "check");
  return () => {
    ctx.active = false;
    cancel(ctx);
    options.actions.current = null;
    stopKeys();
    unsubscribe();
    stopAuth();
  };
}
