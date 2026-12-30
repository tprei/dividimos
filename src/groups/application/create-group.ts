import { WireString } from "@/shared/kernel/wire";
import * as z from "zod/mini";
import type { MutationAck } from "@/ledger/domain/mutation-ack";
import { toPgBytea } from "@/shared/kernel/bytes";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { rpc } from "@/shared/backend/rpc";
import { loadGroup } from "./load-group";
import { renameGroup } from "./rename-group";
import { isOutOfGroup } from "./answer-invitation";
import { retryOnIncompleteWraps } from "@/keys/application/retry-incomplete-wraps";
import { newGroupKeyring, type PendingGroupKeyring } from "@/keys/application/rotate-group-key";
import { notify } from "@/notifications/application/announce-event";
import { sealCreationProfile } from "@/groups/application/group-profile";
import { currentSession, type Session } from "@/shared/backend/session";
import { createUnansweredWrites } from "@/shared/backend/unanswered-writes";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";

export const GroupIdSchema = z.object({ groupId: WireString });

type GroupCreation = {
  id: string;
  formId: string;
  name: string;
  storedName: string | null;
  session: Session;
  keyring: PendingGroupKeyring;
  profileCt: Uint8Array;
};

const creations = createUnansweredWrites<GroupCreation>(new Set(["incomplete_wraps", "stale_account_key"]));

function creationToResend(name: string, formId: string): GroupCreation | undefined {
  return creations.find((sent) => {
    if (!sent.session.isCurrent()) return false;
    const listed = useAppStore.getState().groups[sent.id];
    if (listed === undefined) return sent.formId === formId || sent.name === name;
    return listed.group.name === name && listed.expenseCount === 0 && listed.members.length === 1;
  });
}

async function newCreation(input: { groupId: string; formId: string; name: string }): Promise<GroupCreation> {
  const { groupId, formId, name } = input;
  const session = currentSession();
  const keyring = await newGroupKeyring({ groupId, memberIds: [] });
  const profileCt = await sealCreationProfile({ groupId, key: await keyring.encryptionKey(), name });
  return { id: keyring.groupId, formId, name, storedName: name, session, keyring, profileCt };
}

async function storeGroup(creation: GroupCreation, markStored: () => void): Promise<MutationAck> {
  const { id, name, storedName, keyring, profileCt } = creation;
  const ack = await rpc(
    "create_group",
    {
      p_group_id: id,
      p_profile_ct: toPgBytea(profileCt),
      p_member_ids: [],
      p_wraps: keyring.wraps,
      p_commitment: toPgBytea(keyring.proof.commitment),
      p_signature: toPgBytea(keyring.proof.signature),
      p_creator_generation: keyring.proof.creatorGeneration,
    },
    decodeMutationAck,
  );
  markStored();
  await keyring.commit();
  if (storedName === name) {
    await loadGroup(ack.groupId);
  } else {
    creation.storedName = null;
    await renameGroup(ack.groupId, name);
  }
  return ack;
}

export async function createGroup(name: string, formId: string): Promise<MutationAck> {
  const groupId = crypto.randomUUID();
  return retryOnIncompleteWraps(async () => {
    const resent = creationToResend(name, formId);
    const creation = resent ?? (await newCreation({ groupId, formId, name }));
    creation.name = name;
    creation.formId = formId;
    let isStored = false;
    try {
      const ack = await creations.send(creation, (markStored) =>
        storeGroup(creation, () => {
          isStored = true;
          markStored();
        }),
      );
      notify(ack.eventId);
      return ack;
    } catch (error) {
      const isRefusedRepeat =
        resent !== undefined && !isStored && error instanceof RequestError && error.code === "invalid_argument";
      if (!isRefusedRepeat || !(await isOutOfGroup(creation.id))) throw error;
      creation.session.assertCurrent();
      creations.forget(creation.id);
      return createGroup(name, formId);
    }
  });
}
