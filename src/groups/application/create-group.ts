import { WireString } from "@/lib/wire";
import { z } from "zod/mini";
import type { MutationAck } from "@/ledger/domain/mutation-ack";
import { toPgBytea } from "@/lib/e2ee/bytes";
import { decodeMutationAck } from "@/lib/ledger/decode-mutation-ack";
import { rpc } from "@/lib/sync/client";
import { refreshGroup } from "./refresh-group";
import { retryOnIncompleteWraps } from "@/lib/sync/incomplete-wraps";
import { newGroupKeyring } from "@/lib/sync/keyring-rotation";
import { notify } from "@/lib/sync/mutation-outcome";
import { sealCreationProfile } from "@/lib/sync/sealed-group-profile";

export const GroupIdSchema = z.object({ groupId: WireString });

export async function createGroup(name: string, memberIds: string[]): Promise<MutationAck> {
  const groupId = crypto.randomUUID();
  const created = await retryOnIncompleteWraps(async () => {
    const keyring = await newGroupKeyring({ groupId, memberIds });
    const profileCt = await sealCreationProfile({ groupId, key: await keyring.encryptionKey(), name });
    const ack = await rpc(
      "create_group",
      {
        p_group_id: keyring.groupId,
        p_profile_ct: toPgBytea(profileCt),
        p_member_ids: memberIds,
        p_wraps: keyring.wraps,
        p_commitment: toPgBytea(keyring.proof.commitment),
        p_signature: toPgBytea(keyring.proof.signature),
        p_creator_generation: keyring.proof.creatorGeneration,
      },
      decodeMutationAck,
    );
    return { keyring, ack };
  });
  await created.keyring.commit();
  await refreshGroup(created.ack.groupId);
  notify(created.ack.eventId);
  return created.ack;
}
