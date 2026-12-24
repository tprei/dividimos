import { RequestError } from "@/shared/kernel/request-error";
import { currentSession } from "@/shared/backend/session";

/**
 * Runs `attempt`. When the server refuses it with `incomplete_wraps` because a
 * recipient rekeyed or the group rotated after the read, runs `refresh` and then
 * `attempt` once more. A session change abandons the retry.
 */
export async function retryOnIncompleteWraps<T>(attempt: () => Promise<T>, refresh?: () => Promise<void>): Promise<T> {
  const session = currentSession();
  try {
    return await attempt();
  } catch (error) {
    if (!(error instanceof RequestError && error.code === "incomplete_wraps")) throw error;
    if (!session.isCurrent()) throw error;
    await refresh?.();
    if (!session.isCurrent()) throw error;
    return attempt();
  }
}
