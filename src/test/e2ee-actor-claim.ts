import { fromBase64Url, fromPgBytea, toPgBytea } from "@/shared/kernel/bytes";
import { openGuestClaimPreview, sealGuestClaimPreview, type GuestClaimPreview } from "@/groups/infrastructure/claim-preview-format";
import { decodeIssuedLedgerClaim } from "@/groups/infrastructure/invite-wire";
import type { Database } from "@/shared/backend/database";
import type { LedgerClaimCapability } from "@/groups/domain/invitation";
import { todayIsoDate } from "@/shared/kernel/dates";
import type { E2eeActor } from "./e2ee-actor";
import { actorRpcValue, openActorGroupMetadata } from "./e2ee-actor-rpc";

export type ReadyActorClaim = Extract<LedgerClaimCapability, { status: "ready" }>;

type OneBill = "displayName" | "expenseTitle" | "shareCents";
type AllBills = "billCount" | "owedCents" | "countedOn";

/** What the guest reads. Left at one unpaid bill unless the test is about several. */
export type ClaimPreviewInput = Pick<GuestClaimPreview, OneBill> & Partial<Pick<GuestClaimPreview, AllBills>>;

type IssueInput = {
  groupId: string;
  guestId: string;
  versionNo: number;
  epoch: number;
  preview: ClaimPreviewInput;
};

type IssueArgs = Database["public"]["Functions"]["issue_ledger_guest_claim"]["Args"];

async function sealActorPreview(actor: E2eeActor, linkKey: string, input: Omit<IssueInput, "epoch">) {
  const { group } = await openActorGroupMetadata(actor, input.groupId);
  return sealGuestClaimPreview({
    linkKey: fromBase64Url(linkKey),
    scope: { groupId: input.groupId, guestId: input.guestId, versionNo: input.versionNo },
    preview: {
      v: 3, billCount: 1, owedCents: input.preview.shareCents, countedOn: todayIsoDate(), ...input.preview, groupName: group.name,
    },
  });
}

export async function prepareActorClaim(actor: E2eeActor, input: IssueInput) {
  const { sealed, linkKey } = await actor.sealLinkKeyring(input.groupId);
  const sealedPreview = await sealActorPreview(actor, linkKey, input);
  const args: IssueArgs = {
    p_guest_id: input.guestId,
    p_sealed_keyring: toPgBytea(sealed),
    p_sealed_preview: toPgBytea(sealedPreview),
    p_expected_version_no: input.versionNo,
    p_current_epoch: input.epoch,
    p_preview_schema: 2,
  };
  return {
    args,
    async send() {
      return { ...actorRpcValue(await actor.client.rpc("issue_ledger_guest_claim", args), decodeIssuedLedgerClaim), linkKey };
    },
  };
}

/** The link keeps its token and key. Only what it says and how long it lasts change. */
export async function renewActorClaim(
  actor: E2eeActor,
  link: { token: string; linkKey: string },
  input: Omit<IssueInput, "epoch">,
) {
  const sealedPreview = await sealActorPreview(actor, link.linkKey, input);
  return actorRpcValue(await actor.client.rpc("renew_ledger_guest_claim", {
    p_guest_id: input.guestId, p_token: link.token, p_sealed_preview: toPgBytea(sealedPreview),
  }), decodeIssuedLedgerClaim);
}

export function openActorClaimPreview(claim: ReadyActorClaim, linkKey: string): Promise<GuestClaimPreview> {
  return openGuestClaimPreview({
    linkKey: fromBase64Url(linkKey),
    scope: { groupId: claim.groupId, guestId: claim.guestId, versionNo: claim.versionNo },
    sealed: fromPgBytea(claim.sealedPreview),
  });
}
