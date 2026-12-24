import type { MutationAck } from "@/ledger/domain/mutation-ack";
import { toPgBytea } from "@/lib/e2ee/bytes";
import { decodeMutationAck } from "@/lib/ledger/decode-mutation-ack";
import { rpc } from "@/lib/sync/client";
import { refreshGroup } from "@/groups/application/refresh-group";
import { LedgerError, ledgerErrorMessage } from "@/lib/sync/errors";
import { retryOnIncompleteWraps } from "@/lib/sync/incomplete-wraps";
import { syncKeyrings } from "@/lib/sync/keyring";
import { newGroupKeyring } from "@/lib/sync/keyring-rotation";
import { notify } from "@/lib/sync/mutation-outcome";

/**
 * Opens the DM without wraps first: an existing DM needs none, and only a new
 * one makes the server answer keyring_required, so the peer's key is fetched
 * and an epoch key minted only when the DM is actually created.
 */
export async function getOrCreateDm(userId: string): Promise<{ groupId: string; created: boolean }> {
  let ack: MutationAck;
  try {
    ack = await rpc("get_or_create_dm", { p_user_id: userId, p_wraps: null }, decodeMutationAck);
  } catch (error) {
    if (!(error instanceof LedgerError && error.code === "keyring_required")) throw error;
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
    else await syncKeyrings();
  }
  notify(ack.eventId);
  await refreshGroup(ack.groupId);
  return { groupId: ack.groupId, created: ack.created ?? false };
}

export function dmErrorMessage(error: unknown): string {
  if (error instanceof LedgerError && error.code === "member_excluded") {
    return "Essa pessoa não está aceitando conversas suas.";
  }
  return ledgerErrorMessage(error);
}
