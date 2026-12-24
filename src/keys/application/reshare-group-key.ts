import { epochsThrough } from "@/keys/application/epoch-keys";
import { keySession } from "@/keys/application/key-session";
import { identitiesFor, type TrustedKey } from "@/keys/application/trusted-keys";
import { wrapEpochsFor } from "@/keys/application/wrap-epochs";
import { rpcVoid } from "@/shared/backend/rpc";
import { currentSession, type Session } from "@/shared/backend/session";
import { RequestError, type RequestErrorCode, logSyncFailure } from "@/shared/kernel/request-error";

const FINAL_REFUSALS: Partial<Record<RequestErrorCode, true>> = {
  request_obsolete: true,
  invalid_operation: true,
  invalid_argument: true,
  not_a_member: true,
};

type PendingRelease = { groupId: string; userId: string; generation: number };
type GroupKeyRelease = PendingRelease & { recipient: TrustedKey; epoch: number };

function releaseKeyOf({ groupId, userId, generation }: PendingRelease): string {
  return `${groupId}:${keySession.currentEpochs.get(groupId)}:${userId}:${generation}`;
}

function releaseIsOpen(key: string): boolean {
  return !keySession.releasesInFlight.has(key) && !keySession.settledReleases.has(key);
}

/** Forgets the answered requests the server no longer lists, so the same person can ask again. */
export function forgetAnsweredReleases(pending: readonly PendingRelease[]): void {
  const pendingKeys = new Set(pending.map(releaseKeyOf));
  for (const key of keySession.settledReleases) {
    if (!pendingKeys.has(key)) keySession.settledReleases.delete(key);
  }
}

/** Sends the group keys to members who replaced their account keys, in every group this device can open. */
export async function releasePendingReshares(input: {
  pending: readonly PendingRelease[];
  session: Session;
  lockedGroupIds: readonly string[];
}): Promise<void> {
  const { session, lockedGroupIds } = input;
  const candidates = input.pending.filter(
    (entry) =>
      !lockedGroupIds.includes(entry.groupId) &&
      keySession.currentEpochs.has(entry.groupId) &&
      releaseIsOpen(releaseKeyOf(entry)),
  );
  if (candidates.length === 0) return;
  const identities = await identitiesFor([...new Set(candidates.map((entry) => entry.userId))]);
  if (!session.isCurrent()) return;
  for (const entry of candidates) {
    const recipient = identities.get(entry.userId);
    const epoch = keySession.currentEpochs.get(entry.groupId);
    if (!recipient || recipient.generation !== entry.generation || epoch === undefined) continue;
    if (!releaseIsOpen(releaseKeyOf(entry))) continue;
    await releaseGroupKey({ ...entry, recipient, epoch, session });
    if (!session.isCurrent()) return;
  }
}

export async function sendGroupKeys({ groupId, userId, generation, recipient, epoch }: GroupKeyRelease): Promise<void> {
  const session = currentSession();
  const wraps = await wrapEpochsFor({ groupId, recipient, epochs: epochsThrough(epoch) });
  session.assertCurrent();
  await rpcVoid("fulfill_reshare", {
    p_group_id: groupId,
    p_user_id: userId,
    p_generation: generation,
    p_wraps: wraps,
  });
}

async function releaseGroupKey(input: GroupKeyRelease & { session: Session }): Promise<void> {
  const { session } = input;
  const key = releaseKeyOf(input);
  const owner = Symbol(key);
  keySession.releasesInFlight.set(key, owner);
  try {
    await sendGroupKeys(input);
    if (session.isCurrent()) keySession.settledReleases.add(key);
  } catch (error) {
    if (!session.isCurrent()) return;
    if (error instanceof RequestError && FINAL_REFUSALS[error.code]) keySession.settledReleases.add(key);
    if (error instanceof RequestError && error.code === "request_obsolete") return;
    logSyncFailure("[keyring] releasing a group key failed:", error);
  } finally {
    if (keySession.releasesInFlight.get(key) === owner) keySession.releasesInFlight.delete(key);
  }
}
