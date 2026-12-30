import { GroupIdSchema } from "@/groups/application/create-group";
import type { InviteLink } from "@/groups/domain/invitation";
import { decodeInviteLink, decodeInvitePreview } from "@/groups/infrastructure/invite-wire";
import {
  clearClaimToken,
  readClaimTokenEntry,
  writeClaimToken,
  type CachedClaimToken,
} from "@/keys/infrastructure/claim-link-storage";
import { toPgBytea } from "@/shared/kernel/bytes";
import { rpc } from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
import { useKeyStore } from "@/keys/application/keys-store";
import { loadGroupKeys } from "@/keys/application/load-group-keys";
import { inviteLinkKeyring } from "@/keys/application/share-group-key";
import { credentialsFromInviteSecret, newInviteSecret } from "@/keys/infrastructure/invite-secret";
import { unlockedAccount } from "@/keys/application/unlock-account";
import { withCurrentEpoch } from "@/keys/application/rotate-group-key";
import { sealInviteCapsule } from "@/groups/application/group-profile";
import { decodeWire } from "@/shared/kernel/wire";
import { useAppStore } from "@/store/app-store";
import { currentSession, type Session } from "@/shared/backend/session";

/** A link with less than this left would expire on whoever gets it now. */
const LEAST_TIME_LEFT_MS = 24 * 60 * 60 * 1000;

export type CreatedInviteLink = InviteLink & Pick<CachedClaimToken, "linkKey" | "sealedAt">;

export function assertLinkGeneration(session: Session, isCurrent?: () => boolean): void {
  if (!session.isCurrent() || isCurrent?.() === false) throw new RequestError("unauthenticated");
}

function issuerGuard(): () => void {
  const owner = useAppStore.getState().me?.id;
  const session = currentSession();
  if (!owner) throw new RequestError("unauthenticated");
  return () => {
    assertLinkGeneration(session);
    if (useAppStore.getState().me?.id !== owner) throw new RequestError("unauthenticated");
  };
}

/**
 * The link this device already made for the group, or null when it lets nobody in anymore or is about to stop.
 * Making another one turns it off in every chat it was sent to, so the invite screen asks for this first.
 */
export async function savedInviteLink(groupId: string): Promise<CachedClaimToken | null> {
  const session = currentSession();
  const { userId } = await unlockedAccount();
  const saved = readClaimTokenEntry(groupId, userId);
  if (saved === null || Date.parse(saved.expiresAt) - Date.now() < LEAST_TIME_LEFT_MS) return null;
  const epochKnown = useKeyStore.getState().groupEpochs[groupId] !== undefined;
  const [{ valid }] = await Promise.all([
    rpc("preview_invite_link", { p_token: saved.token, p_preview_version: 1 }, decodeInvitePreview),
    epochKnown ? undefined : loadGroupKeys(),
  ]);
  assertLinkGeneration(session);
  if (valid) return saved;
  clearClaimToken(groupId);
  return null;
}

/** Mints a link whose secret opens the group's keyring, and keeps it on this device until it expires. */
export async function createInviteLink(
  groupId: string,
  expiresAt: string | null,
  maxUses: number | null,
  onSend?: () => void,
): Promise<CreatedInviteLink> {
  const assertIssuer = issuerGuard();
  const issued = await withCurrentEpoch(groupId, async () => {
    assertIssuer();
    const secret = newInviteSecret();
    const { token, key } = await credentialsFromInviteSecret(secret);
    const keyring = await inviteLinkKeyring(groupId, key);
    assertIssuer();
    const capsule = await sealInviteCapsule({ groupId, linkKey: key });
    onSend?.();
    const link = await rpc(
      "create_invite_link",
      {
        p_group_id: groupId,
        p_token: token,
        p_sealed_keyring: toPgBytea(keyring.sealed),
        p_expires_at: expiresAt ?? undefined,
        p_max_uses: maxUses ?? undefined,
        p_profile_preview_ct: toPgBytea(capsule.ct),
        p_profile_epoch: capsule.epoch,
        p_profile_revision: capsule.revision,
      },
      decodeInviteLink,
    );
    assertIssuer();
    return {
      ...link,
      linkKey: secret,
      sealedAt: { groupId, epoch: keyring.epoch },
    };
  });
  assertIssuer();
  const ownerId = useAppStore.getState().me?.id;
  if (ownerId && issued.expiresAt !== null) {
    writeClaimToken(groupId, ownerId, {
      token: issued.token,
      linkKey: issued.linkKey,
      expiresAt: issued.expiresAt,
      sealedAt: issued.sealedAt,
    });
  }
  return issued;
}

export async function deactivateInviteLink(groupId: string): Promise<void> {
  await rpc("deactivate_invite_link", { p_group_id: groupId }, (raw) => decodeWire(GroupIdSchema, raw));
  clearClaimToken(groupId);
}
