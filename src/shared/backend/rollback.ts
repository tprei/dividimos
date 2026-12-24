import { getAuthGeneration } from "@/shared/backend/session";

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
