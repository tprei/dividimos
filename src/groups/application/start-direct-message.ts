import type { MutationAck } from "@/ledger/domain/mutation-ack";
import { toPgBytea } from "@/shared/kernel/bytes";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { rpc } from "@/shared/backend/rpc";
import { loadGroup } from "@/groups/application/load-group";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { retryOnIncompleteWraps } from "@/keys/application/retry-incomplete-wraps";
import { loadGroupKeys } from "@/keys/application/load-group-keys";
import { newGroupKeyring } from "@/keys/application/rotate-group-key";
import { notify } from "@/notifications/application/announce-event";

/**
 * Opens the DM without wraps first: an existing DM needs none, and only a new
 * one makes the server answer keyring_required, so the peer's key is fetched
 * and an epoch key minted only when the DM is actually created.
 */
export async function startDirectMessage(userId: string): Promise<{ groupId: string; created: boolean }> {
  let ack: MutationAck;
  try {
    ack = await rpc("get_or_create_dm", { p_user_id: userId, p_wraps: null }, decodeMutationAck);
  } catch (error) {
    if (!(error instanceof RequestError && error.code === "keyring_required")) throw error;
    const groupId = crypto.randomUUID();
    const minted = await retryOnIncompleteWraps(async () => {
      const keyring = await newGroupKeyring({ groupId, memberIds: [userId] });
      const result = await rpc(
        "get_or_create_dm",
        {
          p_user_id: userId,
          p_wraps: keyring.wraps,
          p_group_id: keyring.groupId,
          p_commitment: toPgBytea(keyring.proof.commitment),
          p_signature: toPgBytea(keyring.proof.signature),
          p_creator_generation: keyring.proof.creatorGeneration,
        },
        decodeMutationAck,
      );
      return { keyring, result };
    });
    ack = minted.result;
    if (ack.created) await minted.keyring.commit();
    else await loadGroupKeys();
  }
  notify(ack.eventId);
  await loadGroup(ack.groupId);
  return { groupId: ack.groupId, created: ack.created ?? false };
}

export function dmErrorMessage(error: unknown): string {
  if (error instanceof RequestError && error.code === "member_excluded") {
    return "Essa pessoa não está aceitando conversas suas.";
  }
  return requestErrorMessage(error);
}
