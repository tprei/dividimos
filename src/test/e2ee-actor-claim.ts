import { fromBase64Url, fromPgBytea } from "@/lib/e2ee/bytes";
import { openGuestClaimPreview, type GuestClaimPreview } from "@/lib/e2ee/claim-preview";
import type { LedgerClaimCapability } from "@/types/ledger";

export type ReadyActorClaim = Extract<LedgerClaimCapability, { status: "ready" }>;

export function openActorClaimPreview(claim: ReadyActorClaim, linkKey: string): Promise<GuestClaimPreview> {
  return openGuestClaimPreview({
    linkKey: fromBase64Url(linkKey),
    scope: { groupId: claim.groupId, guestId: claim.guestId, versionNo: claim.versionNo },
    sealed: fromPgBytea(claim.sealedPreview),
  });
}
