import { GroupIdSchema } from "@/groups/application/create-group";
import type { InviteLink } from "@/groups/domain/invitation";
import { decodeInviteLink } from "@/groups/infrastructure/invite-wire";
import type { CachedClaimToken } from "@/keys/infrastructure/claim-link-storage";
import { toPgBytea, toBase64Url } from "@/shared/kernel/bytes";
import { rpc } from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
import { inviteLinkKeyring } from "@/keys/application/share-group-key";
import { withCurrentEpoch } from "@/keys/application/rotate-group-key";
import { sealInviteCapsule } from "@/groups/application/group-profile";
import { decodeWire } from "@/shared/kernel/wire";
import { useAppStore } from "@/store/app-store";
import { currentSession, type Session } from "@/shared/backend/session";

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

/** Mints a link whose fragment key opens the group's keyring. */
export async function createInviteLink(
  groupId: string,
  expiresAt: string | null,
  maxUses: number | null,
  onSend?: () => void,
): Promise<CreatedInviteLink> {
  const assertIssuer = issuerGuard();
  const issued = await withCurrentEpoch(groupId, async () => {
    assertIssuer();
    const keyring = await inviteLinkKeyring(groupId);
    assertIssuer();
    const capsule = await sealInviteCapsule({ groupId, linkKey: keyring.linkKey });
    onSend?.();
    const link = await rpc("create_invite_link", {
      p_group_id: groupId,
      p_sealed_keyring: toPgBytea(keyring.sealed),
      p_expires_at: expiresAt ?? undefined,
      p_max_uses: maxUses ?? undefined,
      p_profile_preview_ct: toPgBytea(capsule.ct),
      p_profile_epoch: capsule.epoch,
      p_profile_revision: capsule.revision,
    }, decodeInviteLink);
    assertIssuer();
    return {
      ...link,
      linkKey: toBase64Url(keyring.linkKey),
      sealedAt: { groupId, epoch: keyring.epoch },
    };
  });
  assertIssuer();
  return issued;
}

export async function deactivateInviteLink(groupId: string): Promise<void> {
  await rpc("deactivate_invite_link", { p_group_id: groupId }, (raw) => decodeWire(GroupIdSchema, raw));
}
