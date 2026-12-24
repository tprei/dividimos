import { getAuthGeneration } from "./client";
import { currentEpochKey, pushPreviewEpochKey } from "./keyring";
import { LedgerError, logSyncFailure } from "./errors";
import {
  sealWebPushPreview,
  type PushPreviewEventKind,
  type SealedPushPreview,
} from "@/lib/e2ee/web-push-preview";
import { useAppStore } from "@/stores/app-store";
import type { Group } from "@/groups/domain/group";

const RECONCILE_MAX_ATTEMPTS = 4;
const RECONCILE_BACKOFF_MS = 500;

/** The refresh that should converge the store usually lands in the same network flap that failed the mutation, so without retries a wrong balance can stay on screen until the next broadcast or reload. */
async function reconcileWithRetry(
  reconcile: (groupId: string) => Promise<void>,
  groupId: string,
  auth: number,
): Promise<void> {
  for (let attempt = 1; attempt <= RECONCILE_MAX_ATTEMPTS; attempt += 1) {
    if (getAuthGeneration() !== auth) return;
    try {
      await reconcile(groupId);
      return;
    } catch {
      if (getAuthGeneration() !== auth || attempt === RECONCILE_MAX_ATTEMPTS) return;
      const { promise, resolve } = Promise.withResolvers<void>();
      setTimeout(resolve, RECONCILE_BACKOFF_MS * 2 ** (attempt - 1));
      await promise;
    }
  }
}

export type RollbackStep = () => void;

export function rollbackAndReconcile(
  rollback: RollbackStep[],
  groupId: string | undefined,
  error: unknown,
  reconcile: (groupId: string) => Promise<void>,
  auth = getAuthGeneration(),
): never {
  if (getAuthGeneration() !== auth) throw error;
  for (const step of rollback) step();
  if (groupId) void reconcileWithRetry(reconcile, groupId, auth);
  throw error;
}

/** What a dispatch achieved, as reported by /api/notify. */
export interface NotifyOutcome {
  sent: number;
  cleaned: number;
  failed: number;
  recipients: number;
  skipped: number;
}

export interface PushPreviewScope {
  groupId: string;
  kind: PushPreviewEventKind;
  group?: Group;
}

async function sealedPreview(
  eventId: number,
  scope: PushPreviewScope,
): Promise<SealedPushPreview | null> {
  const group =
    scope.group ?? useAppStore.getState().groups[scope.groupId]?.group;
  if (
    group === undefined ||
    group.kind === "dm" ||
    group.name.trim() === "" ||
    scope.kind === "member_invited"
  ) {
    return null;
  }
  let epoch: number;
  try {
    ({ epoch } = await currentEpochKey(scope.groupId));
  } catch (error) {
    if (error instanceof LedgerError && (error.code === "group_locked" || error.code === "keys_rate_limited")) {
      return null;
    }
    throw error;
  }
  const key = pushPreviewEpochKey(scope.groupId, epoch);
  if (key === null) return null;
  return sealWebPushPreview({
    key,
    groupId: scope.groupId,
    epoch,
    eventId,
    kind: scope.kind,
    groupName: group.name,
  });
}

async function notifyBody(
  eventId: number,
  scope: PushPreviewScope | undefined,
): Promise<string> {
  if (scope === undefined) return JSON.stringify({ eventId });
  let sealed: SealedPushPreview | null = null;
  try {
    sealed = await sealedPreview(eventId, scope);
  } catch (error) {
    logSyncFailure("[push] the preview could not be sealed; sending the generic notification:", error);
  }
  return JSON.stringify(sealed === null ? { eventId } : { eventId, sealed });
}

function sendNotify(body: string): void {
  fetch("/api/notify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    keepalive: true,
  })
    .then((response) => response.arrayBuffer())
    .catch(() => undefined);
}

/**
 * Dispatches notifications for an event and reports what happened. `null`
 * means the request itself never produced an answer, which is not evidence of
 * delivery either way.
 */
export async function dispatchNotification(
  eventId: number,
  scope?: PushPreviewScope,
): Promise<NotifyOutcome | null> {
  try {
    const response = await fetch("/api/notify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: await notifyBody(eventId, scope),
    });
    if (!response.ok) return null;
    if (response.status === 204) {
      return { sent: 0, cleaned: 0, failed: 0, recipients: 0, skipped: 0 };
    }
    const body = (await response.json()) as Partial<NotifyOutcome>;
    return {
      sent: body.sent ?? 0,
      cleaned: body.cleaned ?? 0,
      failed: body.failed ?? 0,
      recipients: body.recipients ?? 0,
      skipped: body.skipped ?? 0,
    };
  } catch {
    return null;
  }
}

export function notify(eventId: number | null, scope?: PushPreviewScope): void {
  if (eventId === null) return;
  if (scope === undefined) {
    sendNotify(JSON.stringify({ eventId }));
    return;
  }
  void notifyBody(eventId, scope).then(sendNotify);
}
