import { assertLinkGeneration } from "@/groups/application/share-invite-link";
import type { InvitePreview } from "@/groups/domain/invitation";
import { useAppStore } from "@/store/app-store";
import { getAuthGeneration } from "@/shared/backend/session";
import { openInviteCapsule } from "@/groups/application/group-profile";
import { notify } from "@/notifications/application/announce-event";
import { ensureSessionAccountKeys } from "@/keys/application/unlock-account";
import { adoptInviteKeyring } from "@/keys/application/share-group-key";
import { syncKeyrings } from "@/keys/application/load-group-keys";
import { logSyncFailure, LedgerError } from "@/shared/kernel/request-error";
import { refreshGroup } from "./refresh-group";
import { rpc } from "@/shared/backend/rpc";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { openInviteKeyring } from "@/keys/infrastructure/invite-keyring";
import { fromBase64Url, fromPgBytea } from "@/shared/kernel/bytes";
import type { MutationAck } from "@/ledger/domain/mutation-ack";
import { decodeInvitePreview } from "@/groups/infrastructure/invite-wire";

/** What a link preview says about the keyring sealed into the link. */
export type SealedLinkKeyring = Pick<InvitePreview, "groupId" | "currentEpoch" | "sealedKeyring" | "profilePreview" | "valid">;

/**
 * Joins through a link and opens its sealed keyring so the group reads at
 * once. `preview` is the page's own preview when it already fetched one;
 * otherwise it is read before joining, because a join can use up the link.
 */
export async function joinViaLink(
  token: string,
  { linkKey, preview, isCurrent }: { linkKey: string; preview?: SealedLinkKeyring; isCurrent?: () => boolean },
): Promise<MutationAck> {
  const auth = getAuthGeneration();
  assertLinkGeneration(auth, isCurrent);
  await ensureSessionAccountKeys();
  assertLinkGeneration(auth, isCurrent);
  const keyring = preview ?? (await rpc("preview_invite_link", { p_token: token, p_preview_version: 1 }, decodeInvitePreview));
  assertLinkGeneration(auth, isCurrent);
  if (keyring.valid) await assertLinkOpens(linkKey, keyring);
  const ack = await rpc("join_via_link", { p_token: token }, decodeMutationAck);
  assertLinkGeneration(auth, isCurrent);
  // /join renders outside the app shell, so the persisted store may not be
  // loaded yet; writing a refresh into it would overwrite the saved cache.
  if (!useAppStore.getState().hydrated) await useAppStore.persist.rehydrate();
  assertLinkGeneration(auth, isCurrent);
  if (ack.eventId !== null) {
    await adoptLinkKeyring({ groupId: ack.groupId, linkKey, keyring, isCurrent });
    assertLinkGeneration(auth, isCurrent);
    await syncKeyrings().catch((error: unknown) => {
      logSyncFailure("[join] the new group's keyring could not be synced:", error);
    });
  }
  assertLinkGeneration(auth, isCurrent);
  await refreshGroup(ack.groupId);
  assertLinkGeneration(auth, isCurrent);
  notify(ack.eventId, { groupId: ack.groupId, kind: "member_joined" });
  return ack;
}

async function assertLinkOpens(linkKey: string, keyring: SealedLinkKeyring): Promise<void> {
  const { groupId, currentEpoch, sealedKeyring, profilePreview } = keyring;
  if (groupId === null || currentEpoch === null || sealedKeyring === null || profilePreview === null) {
    throw new LedgerError("invalid_payload");
  }
  try {
    const key = fromBase64Url(linkKey);
    const epochs = await openInviteKeyring(groupId, key, fromPgBytea(sealedKeyring));
    if (epochs.length !== currentEpoch || epochs.some(({ epoch }, index) => epoch !== index + 1)) {
      throw new LedgerError("stale_epoch");
    }
    await openInviteCapsule({ groupId, linkKey: key, wire: profilePreview });
  } catch (error) {
    if (error instanceof LedgerError) throw error;
    throw new LedgerError("invalid_payload", { cause: error });
  }
}

async function adoptLinkKeyring({ groupId, linkKey, keyring, isCurrent }: {
  groupId: string; linkKey: string; keyring: SealedLinkKeyring; isCurrent?: () => boolean;
}): Promise<void> {
  if (keyring.groupId !== groupId || keyring.currentEpoch === null || keyring.sealedKeyring === null) return;
  try {
    await adoptInviteKeyring({
      groupId,
      currentEpoch: keyring.currentEpoch,
      linkKey: fromBase64Url(linkKey),
      sealed: fromPgBytea(keyring.sealedKeyring),
      ...(isCurrent ? { isCurrent } : {}),
    });
  } catch (error) {
    // The membership stands; the group stays locked until a member releases it.
    logSyncFailure("[link] the link's keyring could not be opened:", error);
  }
}
