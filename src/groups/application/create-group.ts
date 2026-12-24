import { WireString } from "@/shared/kernel/wire";
import { z } from "zod/mini";
import type { MutationAck } from "@/ledger/domain/mutation-ack";
import { toPgBytea } from "@/shared/kernel/bytes";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { rpc } from "@/shared/backend/rpc";
import { refreshGroup } from "./refresh-group";
import { retryOnIncompleteWraps } from "@/keys/application/retry-incomplete-wraps";
import { newGroupKeyring } from "@/keys/application/rotate-group-key";
import { notify } from "@/notifications/application/announce-event";
import { sealCreationProfile } from "@/groups/application/group-profile";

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
