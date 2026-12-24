import { getAuthGeneration } from "@/shared/backend/session";
import { RequestError } from "@/shared/kernel/request-error";

/**
 * Runs `attempt`. When the server refuses it with `incomplete_wraps` because a
 * recipient rekeyed or the group rotated after the read, runs `refresh` and then
 * `attempt` once more. A session change abandons the retry.
 */
export async function retryOnIncompleteWraps<T>(attempt: () => Promise<T>, refresh?: () => Promise<void>): Promise<T> {
  const auth = getAuthGeneration();
  try {
    return await attempt();
  } catch (error) {
    if (!(error instanceof RequestError && error.code === "incomplete_wraps")) throw error;
    if (getAuthGeneration() !== auth) throw error;
    await refresh?.();
    if (getAuthGeneration() !== auth) throw error;
    return attempt();
  }
}
