import { GroupIdSchema } from "@/groups/application/create-group";
import type { InviteLink } from "@/groups/domain/invitation";
import { decodeInviteLink } from "@/groups/infrastructure/invite-wire";
import type { CachedClaimToken } from "@/lib/claim-token-cache";
import { toPgBytea, toBase64Url } from "@/lib/e2ee/bytes";
import { rpc } from "@/lib/sync/client";
import { LedgerError } from "@/lib/sync/errors";
import { inviteLinkKeyring } from "@/lib/sync/keyring-invite";
import { withCurrentEpoch } from "@/lib/sync/keyring-rotation";
import { sealInviteCapsule } from "@/lib/sync/sealed-group-profile";
import { decodeWire } from "@/lib/wire";
import { getAuthGeneration } from "@/shared/backend/session";
import { useAppStore } from "@/stores/app-store";

export type CreatedInviteLink = InviteLink & Pick<CachedClaimToken, "linkKey" | "sealedAt">;

export function assertLinkGeneration(auth: number, isCurrent?: () => boolean): void {
  if (getAuthGeneration() !== auth || isCurrent?.() === false) throw new LedgerError("unauthenticated");
}

function issuerGuard(): () => void {
  const owner = useAppStore.getState().me?.id;
  const auth = getAuthGeneration();
  if (!owner) throw new LedgerError("unauthenticated");
  return () => {
    assertLinkGeneration(auth);
    if (useAppStore.getState().me?.id !== owner) throw new LedgerError("unauthenticated");
  };
}

/** Mints a link whose fragment key opens the group's keyring. */
export async function createInviteLink(
  groupId: string,
  expiresAt: string | null,
  maxUses: number | null,
): Promise<CreatedInviteLink> {
  const assertIssuer = issuerGuard();
  const issued = await withCurrentEpoch(groupId, async () => {
    assertIssuer();
    const keyring = await inviteLinkKeyring(groupId);
    assertIssuer();
    const capsule = await sealInviteCapsule({ groupId, linkKey: keyring.linkKey });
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
