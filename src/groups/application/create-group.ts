import { WireString } from "@/shared/kernel/wire";
import * as z from "zod/mini";
import type { MutationAck } from "@/ledger/domain/mutation-ack";
import { toPgBytea } from "@/shared/kernel/bytes";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { rpc } from "@/shared/backend/rpc";
import { loadGroup } from "./load-group";
import { renameGroup } from "./rename-group";
import { retryOnIncompleteWraps } from "@/keys/application/retry-incomplete-wraps";
import { newGroupKeyring, type PendingGroupKeyring } from "@/keys/application/rotate-group-key";
import { notify } from "@/notifications/application/announce-event";
import { sealCreationProfile } from "@/groups/application/group-profile";
import { currentSession, type Session } from "@/shared/backend/session";
import { isUnknownOutcome, RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";

export const GroupIdSchema = z.object({ groupId: WireString });

type GroupCreation = {
  session: Session;
  memberIds: string[];
  storedName: string | null;
  keyring: PendingGroupKeyring;
  profileCt: Uint8Array;
};

let unansweredCreation: GroupCreation | null = null;

function creationToResend(name: string, memberIds: string[]): GroupCreation | null {
  const held = unansweredCreation;
  if (held === null || !held.session.isCurrent() || held.memberIds.join() !== memberIds.join()) return null;
  const listed = useAppStore.getState().groups[held.keyring.groupId];
  if (listed === undefined) return held;
  const isStillNew = listed.expenseCount === 0 && listed.members.length === memberIds.length + 1;
  return isStillNew && listed.group.name === name ? held : null;
}

async function newCreation(input: { groupId: string; name: string; memberIds: string[] }): Promise<GroupCreation> {
  const { groupId, name, memberIds } = input;
  const session = currentSession();
  const keyring = await newGroupKeyring({ groupId, memberIds });
  const profileCt = await sealCreationProfile({ groupId, key: await keyring.encryptionKey(), name });
  return { session, memberIds, storedName: name, keyring, profileCt };
}

export async function createGroup(name: string, memberIds: string[]): Promise<MutationAck> {
  const groupId = crypto.randomUUID();
  return retryOnIncompleteWraps(async () => {
    const resent = creationToResend(name, memberIds);
    const creation = resent ?? (await newCreation({ groupId, name, memberIds }));
    const { keyring, profileCt, storedName } = creation;
    let ack: MutationAck | null = null;
    try {
      ack = await rpc(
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
      await keyring.commit();
      if (storedName === name) await loadGroup(ack.groupId);
      else await renameGroup(ack.groupId, name);
    } catch (error) {
      const refusal = error instanceof RequestError ? error.code : null;
      const mayBeStored = ack !== null || isUnknownOutcome(error) || refusal === "unauthenticated";
      unansweredCreation = mayBeStored ? { ...creation, storedName: storedName === name ? name : null } : null;
      const wasDeletedSince = resent !== null && !mayBeStored && refusal === "invalid_argument";
      if (wasDeletedSince) return createGroup(name, memberIds);
      throw error;
    }
    unansweredCreation = null;
    notify(ack.eventId);
    return ack;
  });
}
