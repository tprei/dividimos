import { fromBase64Url, fromPgBytea, toPgBytea } from "@/shared/kernel/bytes";
import {
  openGuestClaimPreview,
  sealGuestClaimPreview,
  type GuestClaimPreview,
} from "@/groups/infrastructure/claim-preview-format";
import { decodeIssuedLedgerClaim } from "@/groups/infrastructure/invite-wire";
import type { Database } from "@/shared/backend/database";
import type { LedgerClaimCapability } from "@/groups/domain/invitation";
import type { LinkCredentials } from "@/keys/infrastructure/invite-secret";
import type { E2eeActor } from "./e2ee-actor";
import { actorRpcValue, openActorGroupMetadata } from "./e2ee-actor-rpc";

export type ReadyActorClaim = Extract<LedgerClaimCapability, { status: "ready" }>;

export type ClaimPreviewInput = Omit<GuestClaimPreview, "v" | "groupName">;

type IssueInput = {
  groupId: string;
  guestId: string;
  versionNo: number;
  epoch: number;
  preview: ClaimPreviewInput;
};

type IssueArgs = Database["public"]["Functions"]["issue_ledger_guest_claim"]["Args"];

/** Without `short` this issues what installed apps still do: the server's token, and a key of its own. */
export async function prepareActorClaim(actor: E2eeActor, input: IssueInput, short?: LinkCredentials) {
  const { sealed, linkKey } = await actor.sealLinkKeyring(input.groupId, short?.key);
  const { group } = await openActorGroupMetadata(actor, input.groupId);
  const sealedPreview = await sealGuestClaimPreview({
    linkKey: fromBase64Url(linkKey),
    scope: { groupId: input.groupId, guestId: input.guestId, versionNo: input.versionNo },
    preview: { v: 2, ...input.preview, groupName: group.name },
  });
  const args: IssueArgs = {
    p_guest_id: input.guestId,
    p_sealed_keyring: toPgBytea(sealed),
    p_sealed_preview: toPgBytea(sealedPreview),
    p_expected_version_no: input.versionNo,
    p_current_epoch: input.epoch,
    p_preview_schema: 2,
    ...(short && { p_token: short.token }),
  };
  return {
    args,
    async send() {
      return {
        ...actorRpcValue(await actor.client.rpc("issue_ledger_guest_claim", args), decodeIssuedLedgerClaim),
        linkKey,
      };
    },
  };
}

export function openActorClaimPreview(claim: ReadyActorClaim, linkKey: string): Promise<GuestClaimPreview> {
  return openGuestClaimPreview({
    linkKey: fromBase64Url(linkKey),
    scope: { groupId: claim.groupId, guestId: claim.guestId, versionNo: claim.versionNo },
    sealed: fromPgBytea(claim.sealedPreview),
  });
}
