import { parseClaimFragment, type ClaimCredential } from "@/groups/domain/claim-link";
import type { CachedClaimToken } from "@/keys/infrastructure/claim-link-storage";
import { credentialsFromGuestSecret, newInviteSecret } from "@/keys/infrastructure/invite-secret";
import { fromPgBytea, toPgBytea } from "@/shared/kernel/bytes";
import {
  openGuestClaimPreview,
  sealGuestClaimPreview,
  type GuestClaimPreview,
  type OpenedClaimPreview,
} from "@/groups/infrastructure/claim-preview-format";
import { claimLinkCredentials } from "@/groups/infrastructure/invite-credentials";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import {
  decodeIssuedLedgerClaim,
  decodeLedgerClaimCapability,
  decodeRevokedLedgerClaim,
} from "@/groups/infrastructure/invite-wire";
import { guestsOf } from "@/ledger/domain/ledger-views";
import { isRefundBill } from "@/ledger/domain/refund-bill";
import { useAppStore } from "@/store/app-store";
import type { LedgerClaimCapability } from "@/groups/domain/invitation";
import { balancesOf, guestOwedCents } from "@/ledger/domain/group-balances";
import type { MutationAck } from "@/ledger/domain/mutation-ack";
import { rpc } from "@/shared/backend/rpc";
import { readGroup } from "./read-group";
import { RequestError, logSyncFailure } from "@/shared/kernel/request-error";
import { adoptInviteKeyring, inviteLinkKeyring } from "@/keys/application/share-group-key";
import { loadGroupKeys } from "@/keys/application/load-group-keys";
import { withCurrentEpoch } from "@/keys/application/rotate-group-key";
import { unlockedAccount } from "@/keys/application/unlock-account";
import { loadContentVersions } from "@/ledger/application/load-ledger";
import { requireReadyLedger } from "@/ledger/application/ready-ledger";
import { notify } from "@/notifications/application/announce-event";
import { groupProfileAtCurrentEpoch } from "./group-profile";
import { currentSession } from "@/shared/backend/session";

export type IssuedGuestClaim = Omit<CachedClaimToken, "generation" | "versionNo"> & { versionNo: number };

type ReadyClaimCapability = Extract<LedgerClaimCapability, { status: "ready" }>;

export type GuestClaimPreviewOutcome =
  | { kind: "not_found" }
  | { kind: "already_claimed" }
  | { kind: "unavailable" }
  | { kind: "invalid_link" }
  | {
      kind: "ready";
      guestId: string;
      displayName: string;
      groupName: string;
      billCount: number;
      /** Null once a bill or payment of the guest's changed after the link was made, because these would be wrong. */
      numbers: { expenseTitle: string; shareCents: number; owedCents: number | null } | null;
      /** Where their bills stand in this preview. Null when a database without migration 620 does not say. */
      shownAtSeq: number | null;
      groupId: string;
      currentEpoch: number;
      sealedKeyring: string;
    };

async function mintGuestClaim(input: {
  groupId: string;
  guestId: string;
  versionNo: number;
  preview: GuestClaimPreview;
  onSend?: () => void;
}): Promise<IssuedGuestClaim> {
  const session = currentSession();
  const secret = newInviteSecret();
  const { token, key } = await credentialsFromGuestSecret(secret);
  const keyring = await inviteLinkKeyring(input.groupId, key);
  const sealedPreview = await sealGuestClaimPreview({
    linkKey: key,
    scope: { groupId: input.groupId, guestId: input.guestId, versionNo: input.versionNo },
    preview: input.preview,
  });
  session.assertCurrent();
  input.onSend?.();
  const issued = await rpc(
    "issue_ledger_guest_claim",
    {
      p_guest_id: input.guestId,
      p_token: token,
      p_sealed_keyring: toPgBytea(keyring.sealed),
      p_sealed_preview: toPgBytea(sealedPreview),
      p_expected_version_no: input.versionNo,
      p_current_epoch: keyring.epoch,
      p_preview_schema: 3,
    },
    decodeIssuedLedgerClaim,
  );
  return {
    token: issued.token,
    linkKey: secret,
    expiresAt: issued.expiresAt,
    sealedAt: { groupId: input.groupId, epoch: keyring.epoch },
    versionNo: input.versionNo,
  };
}

/** Mints a claim link whose preview and keyring only its secret opens; a rotation retries at the fresh epoch. */
export function issueGuestClaim(input: {
  groupId: string;
  guestId: string;
  versionNo: number;
  preview: GuestClaimPreview;
  onSend?: () => void;
}): Promise<IssuedGuestClaim> {
  return withCurrentEpoch(input.groupId, () => mintGuestClaim(input));
}

/** What the link tells the guest, from the group's current verified fold. */
async function claimPreviewOf(
  groupId: string,
  guestId: string,
): Promise<{ versionNo: number; preview: GuestClaimPreview }> {
  const session = currentSession();
  const state = await requireReadyLedger(groupId);
  const guest = guestsOf(state).find(({ id }) => id === guestId);
  const current = guest && state.expenses.get(guest.expenseId)?.current;
  if (!guest || !current) throw new RequestError("guest_not_found");
  const index = current.money.participants.findIndex((p) => p.kind === "guest" && p.guestId === guestId);
  const ref = { expenseId: guest.expenseId, versionNo: current.versionNo };
  const row = (await loadContentVersions(groupId, [ref])).find(
    ({ expenseId, versionNo }) => expenseId === ref.expenseId && versionNo === ref.versionNo,
  );
  const profile = await groupProfileAtCurrentEpoch(groupId);
  session.assertCurrent();
  if (row === undefined) throw new RequestError("invalid_wire");
  return {
    versionNo: current.versionNo,
    preview: {
      v: 3,
      displayName: guest.displayName,
      expenseTitle: row.content.title,
      // Money given back is not a part anybody pays.
      shareCents: isRefundBill(guest.expenseId) ? 0 : current.money.shares[index],
      groupName: profile.value.name,
      owedCents: guestOwedCents(balancesOf(state), guestId),
      countedAtSeq: state.lastSeq,
    },
  };
}

/** Issues a claim for a guest of the group, sealing the preview the fragment opens. */
export async function createGuestClaimToken({
  guestId,
  groupId,
  onSend,
}: {
  guestId: string;
  groupId: string;
  onSend?: () => void;
}): Promise<IssuedGuestClaim> {
  return issueGuestClaim({ groupId, guestId, onSend, ...(await claimPreviewOf(groupId, guestId)) });
}

/**
 * Seals the numbers of today into a link this device made and starts its 30 days over. The link itself stays
 * the same, so the message somebody already got keeps working. Returns when it expires now.
 */
export async function renewGuestClaimToken({
  guestId,
  groupId,
  link,
}: {
  guestId: string;
  groupId: string;
  link: CachedClaimToken;
}): Promise<string> {
  const session = currentSession();
  const credentials = await claimLinkCredentials(link);
  if (credentials === null || link.versionNo === undefined) throw new RequestError("invalid_token");
  const { preview } = await claimPreviewOf(groupId, guestId);
  const sealed = await sealGuestClaimPreview({
    linkKey: credentials.key,
    scope: { groupId, guestId, versionNo: link.versionNo },
    preview,
  });
  session.assertCurrent();
  const { expiresAt } = await rpc(
    "renew_ledger_guest_claim",
    { p_guest_id: guestId, p_token: credentials.token, p_sealed_preview: toPgBytea(sealed) },
    decodeIssuedLedgerClaim,
  );
  return expiresAt;
}

export async function revokeGuestClaimToken(guestId: string): Promise<void> {
  await rpc("revoke_ledger_guest_claim", { p_guest_id: guestId }, decodeRevokedLedgerClaim);
}

/**
 * Asks what a link is for. A database without migration 620 refuses version 3, and its links are all about one bill,
 * so they are read as they were. Without this the links people already have would stop opening until it is applied.
 */
async function readClaimCapability(token: string): Promise<LedgerClaimCapability> {
  const ask = (version: 2 | 3) =>
    rpc("resolve_ledger_guest_claim", { p_token: token, p_preview_version: version }, decodeLedgerClaimCapability);
  try {
    return await ask(3);
  } catch (error) {
    if (!(error instanceof RequestError) || error.code !== "invalid_argument") throw error;
    return ask(2);
  }
}

/** A link from before says one bill's numbers, which hold while that is the guest's only bill. */
function numbersOf(preview: OpenedClaimPreview, billCount: number, changedAtSeq: number) {
  const { expenseTitle, shareCents } = preview;
  if (preview.v === 2) return billCount > 1 ? null : { expenseTitle, shareCents, owedCents: null };
  return changedAtSeq > preview.countedAtSeq ? null : { expenseTitle, shareCents, owedCents: preview.owedCents };
}

/** Resolves a claim fragment and opens its preview locally; what makes the key never leaves the device. */
export async function previewGuestClaim(fragment: string): Promise<GuestClaimPreviewOutcome> {
  const credential = parseClaimFragment(fragment);
  const link = credential && (await claimLinkCredentials(credential));
  if (link === null) return { kind: "invalid_link" };
  let capability: LedgerClaimCapability;
  try {
    capability = await readClaimCapability(link.token);
  } catch {
    return { kind: "unavailable" };
  }
  if (capability.status !== "ready") return { kind: capability.status };
  try {
    const preview = await openGuestClaimPreview({
      linkKey: link.key,
      scope: { groupId: capability.groupId, guestId: capability.guestId, versionNo: capability.versionNo },
      sealed: fromPgBytea(capability.sealedPreview),
    });
    const { billCount = 1, changedAtSeq = 0 } = capability;
    return {
      kind: "ready",
      guestId: capability.guestId,
      displayName: preview.displayName,
      groupName: preview.groupName,
      billCount,
      numbers: numbersOf(preview, billCount, changedAtSeq),
      shownAtSeq: capability.changedAtSeq ?? null,
      groupId: capability.groupId,
      currentEpoch: capability.currentEpoch,
      sealedKeyring: capability.sealedKeyring,
    };
  } catch {
    return { kind: "invalid_link" };
  }
}

async function resolveClaimCapability(token: string): Promise<ReadyClaimCapability> {
  const capability = await readClaimCapability(token);
  if (capability.status === "already_claimed") throw new RequestError("already_claimed");
  if (capability.status !== "ready") throw new RequestError("invalid_token");
  return capability;
}

async function adoptClaimKeyring(claim: ReadyClaimCapability, linkKey: Uint8Array): Promise<void> {
  await adoptInviteKeyring({
    groupId: claim.groupId,
    currentEpoch: claim.currentEpoch,
    linkKey,
    sealed: fromPgBytea(claim.sealedKeyring),
  });
}

/**
 * Claims a guest: keys first, the fragment's preview opened before anything is
 * redeemed, then epoch adoption and self-wrapping after the membership commits.
 * A failed adoption keeps the membership, refreshes and notifies, then rethrows;
 * claiming again resumes through resolve and redeem. `shownAtSeq` is where the
 * guest's bills stood in the preview the person confirmed. The server refuses the
 * claim with `stale_version` when they changed since.
 */
export async function claimGuest(credential: ClaimCredential, shownAtSeq: number | null): Promise<MutationAck> {
  const session = currentSession();
  const link = await claimLinkCredentials(credential);
  if (link === null) throw new RequestError("invalid_token");
  await unlockedAccount();
  const capability = await resolveClaimCapability(link.token);
  await openGuestClaimPreview({
    linkKey: link.key,
    scope: { groupId: capability.groupId, guestId: capability.guestId, versionNo: capability.versionNo },
    sealed: fromPgBytea(capability.sealedPreview),
  });
  session.assertCurrent();
  const shown = shownAtSeq === null ? {} : { p_shown_at_seq: shownAtSeq };
  const ack = await rpc("redeem_ledger_guest_claim", { p_token: link.token, ...shown }, decodeMutationAck);
  if (!useAppStore.getState().hydrated) await useAppStore.persist.rehydrate();
  let adoption: { error: unknown } | null = null;
  if (session.isCurrent()) {
    try {
      await adoptClaimKeyring(capability, link.key);
    } catch (error) {
      adoption = { error };
    }
    await loadGroupKeys().catch((error: unknown) => {
      logSyncFailure("[claim] the claimed group's keyring could not be synced:", error);
    });
  }
  await readGroup(ack.groupId).catch((error: unknown) => {
    logSyncFailure("[claim] the claimed group's ledger could not be refreshed:", error);
  });
  notify(ack.eventId, { groupId: ack.groupId, kind: "guest_claimed" });
  if (adoption !== null) throw adoption.error;
  return ack;
}
