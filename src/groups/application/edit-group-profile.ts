import { withCurrentEpoch } from "@/keys/application/rotate-group-key";
import { currentSession } from "@/shared/backend/session";
import { RequestError } from "@/shared/kernel/request-error";

export async function editGroupProfile(groupId: string, write: () => Promise<void>): Promise<void> {
  const session = currentSession();
  try {
    await withCurrentEpoch(groupId, write);
  } catch (error) {
    if (!(error instanceof RequestError) || error.code !== "stale_version") throw error;
    session.assertCurrent();
    await withCurrentEpoch(groupId, write);
  }
}
