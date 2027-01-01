import type { SupabaseClient } from "@supabase/supabase-js";
import { fromBase64Url, fromPgBytea, toPgBytea, utf8 } from "@/shared/kernel/bytes";
import {
  claimPreviewAad,
  openGuestClaimPreview,
  sealGuestClaimPreview,
  type GuestClaimPreview,
  type OpenedClaimPreview,
} from "@/groups/infrastructure/claim-preview-format";
import { decodeIssuedLedgerClaim, decodeLedgerClaimCapability } from "@/groups/infrastructure/invite-wire";
import type { Database } from "@/shared/backend/database";
import type { LedgerClaimCapability } from "@/groups/domain/invitation";
import { aeadSeal, importAeadKey } from "@/keys/infrastructure/encryption";
import { credentialsFromGuestSecret, newInviteSecret, type LinkCredentials } from "@/keys/infrastructure/invite-secret";
import type { E2eeActor } from "./e2ee-actor";
import { actorRpcValue, openActorGroupMetadata } from "./e2ee-actor-rpc";

export type ReadyActorClaim = Extract<LedgerClaimCapability, { status: "ready" }>;

/** What the guest reads. Left at one unpaid bill unless the test is about several. */
export type ClaimPreviewInput = Pick<GuestClaimPreview, "displayName" | "expenseTitle" | "shareCents"> &
  Partial<Pick<GuestClaimPreview, "owedCents">>;

type IssueInput = {
  groupId: string;
  guestId: string;
  versionNo: number;
  epoch: number;
  preview: ClaimPreviewInput;
};

type IssueArgs = Database["public"]["Functions"]["issue_ledger_guest_claim"]["Args"];

/** What an app that was not updated seals into a link. */
async function sealOneBillPreview(actor: E2eeActor, linkKey: string, input: Omit<IssueInput, "epoch">) {
  const { group } = await openActorGroupMetadata(actor, input.groupId);
  const { displayName, expenseTitle, shareCents } = input.preview;
  const words = JSON.stringify({ v: 2, displayName, expenseTitle, shareCents, groupName: group.name });
  const key = await importAeadKey(fromBase64Url(linkKey));
  return aeadSeal(key, utf8(words), claimPreviewAad(input));
}

async function sealActorPreview(actor: E2eeActor, linkKey: string, input: Omit<IssueInput, "epoch">) {
  const [{ group }, { lastSeq }] = await Promise.all([
    openActorGroupMetadata(actor, input.groupId),
    actor.sync(input.groupId),
  ]);
  return sealGuestClaimPreview({
    linkKey: fromBase64Url(linkKey),
    scope: { groupId: input.groupId, guestId: input.guestId, versionNo: input.versionNo },
    preview: {
      v: 3,
      owedCents: input.preview.shareCents,
      ...input.preview,
      groupName: group.name,
      countedAtSeq: lastSeq,
    },
  });
}

async function claimArgs(actor: E2eeActor, input: IssueInput, previewSchema: 2 | 3, made?: LinkCredentials) {
  const { sealed, linkKey } = await actor.sealLinkKeyring(input.groupId, made?.key);
  const seal = previewSchema === 2 ? sealOneBillPreview : sealActorPreview;
  const args: IssueArgs = {
    p_guest_id: input.guestId,
    p_sealed_keyring: toPgBytea(sealed),
    p_sealed_preview: toPgBytea(await seal(actor, linkKey, input)),
    p_expected_version_no: input.versionNo,
    p_current_epoch: input.epoch,
    p_preview_schema: previewSchema,
    ...(made && { p_token: made.token }),
  };
  return { args, linkKey };
}

async function issueActorClaim(actor: E2eeActor, { args, linkKey }: { args: IssueArgs; linkKey: string }) {
  return {
    ...actorRpcValue(await actor.client.rpc("issue_ledger_guest_claim", args), decodeIssuedLedgerClaim),
    linkKey,
  };
}

/** A link as this app makes one. Each `send` after the first makes another, like asking for a new link. */
export async function prepareActorClaim(actor: E2eeActor, input: IssueInput, made?: LinkCredentials) {
  const make = async () => claimArgs(actor, input, 3, await credentialsFromGuestSecret(newInviteSecret()));
  const first = made === undefined ? await make() : await claimArgs(actor, input, 3, made);
  let sent = false;
  return {
    args: first.args,
    async send() {
      const next = sent ? await make() : first;
      sent = true;
      return issueActorClaim(actor, next);
    },
  };
}

/** A link as an app that was not updated makes one: long with the server's token, or short with its own. */
export async function prepareOneBillClaim(actor: E2eeActor, input: IssueInput, made?: LinkCredentials) {
  const prepared = await claimArgs(actor, input, 2, made);
  return { args: prepared.args, send: () => issueActorClaim(actor, prepared) };
}

/** The link keeps its token and key. Only what it says and how long it lasts change. */
export async function renewActorClaim(
  actor: E2eeActor,
  link: { token: string; linkKey: string },
  input: Omit<IssueInput, "epoch">,
) {
  const sealedPreview = await sealActorPreview(actor, link.linkKey, input);
  return actorRpcValue(
    await actor.client.rpc("renew_ledger_guest_claim", {
      p_guest_id: input.guestId,
      p_token: link.token,
      p_sealed_preview: toPgBytea(sealedPreview),
    }),
    decodeIssuedLedgerClaim,
  );
}

/** What a guest's link answers to this version of the app. */
export async function resolveActorClaim(
  client: SupabaseClient<Database>,
  token: string,
): Promise<LedgerClaimCapability> {
  return actorRpcValue(
    await client.rpc("resolve_ledger_guest_claim", { p_token: token, p_preview_version: 3 }),
    decodeLedgerClaimCapability,
  );
}

/** Where the link says the guest's bills and payments changed last, which a first claim sends back. */
export async function changedAtSeqOf(client: SupabaseClient<Database>, token: string): Promise<number> {
  const claim = await resolveActorClaim(client, token);
  if (claim.status !== "ready" || claim.changedAtSeq === undefined) throw new Error("missing claim capability");
  return claim.changedAtSeq;
}

export function openActorClaimPreview(claim: ReadyActorClaim, linkKey: string): Promise<OpenedClaimPreview> {
  return openGuestClaimPreview({
    linkKey: fromBase64Url(linkKey),
    scope: { groupId: claim.groupId, guestId: claim.guestId, versionNo: claim.versionNo },
    sealed: fromPgBytea(claim.sealedPreview),
  });
}
