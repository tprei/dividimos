import { assertLinkGeneration } from "@/groups/application/share-invite-link";
import type { InvitePreview } from "@/groups/domain/invitation";
import { useAppStore } from "@/store/app-store";
import { openInviteCapsule } from "@/groups/application/group-profile";
import { notify } from "@/notifications/application/announce-event";
import { ensureSessionAccountKeys } from "@/keys/application/unlock-account";
import { adoptInviteKeyring } from "@/keys/application/share-group-key";
import { loadGroupKeys } from "@/keys/application/load-group-keys";
import { logSyncFailure, RequestError } from "@/shared/kernel/request-error";
import { loadGroup } from "./load-group";
import { rpc } from "@/shared/backend/rpc";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { openInviteKeyring } from "@/keys/infrastructure/invite-keyring";
import { fromPgBytea } from "@/shared/kernel/bytes";
import type { MutationAck } from "@/ledger/domain/mutation-ack";
import { inviteLinkCredentials } from "@/groups/infrastructure/invite-credentials";
import { decodeInvitePreview } from "@/groups/infrastructure/invite-wire";
import { currentSession } from "@/shared/backend/session";

/** What a link preview says about the keyring sealed into the link. */
export type SealedLinkKeyring = Pick<
  InvitePreview,
  "groupId" | "currentEpoch" | "sealedKeyring" | "profilePreview" | "valid"
>;

/**
 * Joins through a link and opens its sealed keyring so the group reads at
 * once. `preview` is the page's own preview when it already fetched one;
 * otherwise it is read before joining, because a join can use up the link.
 */
export async function joinByLink(
  pathToken: string,
  { linkKey, preview, isCurrent }: { linkKey: string; preview?: SealedLinkKeyring; isCurrent?: () => boolean },
): Promise<MutationAck> {
  const session = currentSession();
  assertLinkGeneration(session, isCurrent);
  const { token, key } = await inviteLinkCredentials(pathToken, linkKey);
  await ensureSessionAccountKeys();
  assertLinkGeneration(session, isCurrent);
  const keyring =
    preview ?? (await rpc("preview_invite_link", { p_token: token, p_preview_version: 1 }, decodeInvitePreview));
  assertLinkGeneration(session, isCurrent);
  if (keyring.valid) await assertLinkOpens(key, keyring);
  const ack = await rpc("join_via_link", { p_token: token }, decodeMutationAck);
  assertLinkGeneration(session, isCurrent);
  // /join renders outside the app shell, so the persisted store may not be
  // loaded yet; writing a refresh into it would overwrite the saved cache.
  if (!useAppStore.getState().hydrated) await useAppStore.persist.rehydrate();
  assertLinkGeneration(session, isCurrent);
  if (ack.eventId !== null) {
    await adoptLinkKeyring({ groupId: ack.groupId, key, keyring, isCurrent });
    assertLinkGeneration(session, isCurrent);
    await loadGroupKeys().catch((error: unknown) => {
      logSyncFailure("[join] the new group's keyring could not be synced:", error);
    });
  }
  assertLinkGeneration(session, isCurrent);
  await loadGroup(ack.groupId);
  assertLinkGeneration(session, isCurrent);
  notify(ack.eventId, { groupId: ack.groupId, kind: "member_joined" });
  return ack;
}

async function assertLinkOpens(key: Uint8Array, keyring: SealedLinkKeyring): Promise<void> {
  const { groupId, currentEpoch, sealedKeyring, profilePreview } = keyring;
  if (groupId === null || currentEpoch === null || sealedKeyring === null || profilePreview === null) {
    throw new RequestError("invalid_payload");
  }
  try {
    const epochs = await openInviteKeyring(groupId, key, fromPgBytea(sealedKeyring));
    if (epochs.length !== currentEpoch || epochs.some(({ epoch }, index) => epoch !== index + 1)) {
      throw new RequestError("stale_epoch");
    }
    await openInviteCapsule({ groupId, linkKey: key, wire: profilePreview });
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError("invalid_payload", { cause: error });
  }
}

async function adoptLinkKeyring({
  groupId,
  key,
  keyring,
  isCurrent,
}: {
  groupId: string;
  key: Uint8Array;
  keyring: SealedLinkKeyring;
  isCurrent?: () => boolean;
}): Promise<void> {
  if (keyring.groupId !== groupId || keyring.currentEpoch === null || keyring.sealedKeyring === null) return;
  try {
    await adoptInviteKeyring({
      groupId,
      currentEpoch: keyring.currentEpoch,
      linkKey: key,
      sealed: fromPgBytea(keyring.sealedKeyring),
      ...(isCurrent ? { isCurrent } : {}),
    });
  } catch (error) {
    // The membership stands; the group stays locked until a member releases it.
    logSyncFailure("[link] the link's keyring could not be opened:", error);
  }
}
