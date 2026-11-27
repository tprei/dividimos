import { getAuthGeneration } from "./client";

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

/**
 * Dispatches notifications for an event and reports what happened. `null`
 * means the request itself never produced an answer, which is not evidence of
 * delivery either way.
 */
export async function dispatchNotification(
  eventId: number,
): Promise<NotifyOutcome | null> {
  try {
    const response = await fetch("/api/notify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ eventId }),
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

export function notify(eventId: number | null): void {
  if (eventId === null) return;
  fetch("/api/notify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ eventId }),
    keepalive: true,
  })
    .then((response) => response.arrayBuffer())
    .catch(() => undefined);
}
