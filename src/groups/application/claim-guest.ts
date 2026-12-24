import type { ClaimCredential } from "@/groups/domain/claim-link";
import { parseClaimFragment } from "@/groups/domain/claim-link";
import type { CachedClaimToken } from "@/keys/infrastructure/claim-link-storage";
import { fromBase64Url, fromPgBytea, toBase64Url, toPgBytea } from "@/shared/kernel/bytes";
import {
  openGuestClaimPreview,
  sealGuestClaimPreview,
  type GuestClaimPreview,
} from "@/groups/infrastructure/claim-preview-format";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import {
  decodeIssuedLedgerClaim,
  decodeLedgerClaimCapability,
  decodeRevokedLedgerClaim,
} from "@/groups/infrastructure/invite-wire";
import { guestsOf } from "@/ledger/domain/ledger-views";
import { useAppStore } from "@/store/app-store";
import type { LedgerClaimCapability } from "@/groups/domain/invitation";
import type { MutationAck } from "@/ledger/domain/mutation-ack";
import { rpc } from "@/shared/backend/rpc";
import { getAuthGeneration } from "@/shared/backend/session";
import { refreshLedgerProjection } from "./load-group";
import { LedgerError, logSyncFailure } from "@/shared/kernel/request-error";
import { adoptInviteKeyring, inviteLinkKeyring } from "@/keys/application/share-group-key";
import { syncKeyrings } from "@/keys/application/load-group-keys";
import { withCurrentEpoch } from "@/keys/application/rotate-group-key";
import { ensureSessionAccountKeys } from "@/keys/application/unlock-account";
import { loadContentVersions } from "@/ledger/application/load-ledger";
import { requireReadyLedger } from "@/ledger/application/ready-ledger";
import { notify } from "@/notifications/application/announce-event";
import { groupProfileAtCurrentEpoch } from "./group-profile";

export type IssuedGuestClaim = CachedClaimToken;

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
      expenseTitle: string;
      shareCents: number;
      groupName: string;
      groupId: string;
      currentEpoch: number;
      sealedKeyring: string;
    };

async function mintGuestClaim(input: {
  groupId: string;
  guestId: string;
  versionNo: number;
  preview: GuestClaimPreview;
}): Promise<IssuedGuestClaim> {
  const auth = getAuthGeneration();
  const keyring = await inviteLinkKeyring(input.groupId);
  const sealedPreview = await sealGuestClaimPreview({
    linkKey: keyring.linkKey,
    scope: { groupId: input.groupId, guestId: input.guestId, versionNo: input.versionNo },
    preview: input.preview,
  });
  if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
  const issued = await rpc(
    "issue_ledger_guest_claim",
    {
      p_guest_id: input.guestId,
      p_sealed_keyring: toPgBytea(keyring.sealed),
      p_sealed_preview: toPgBytea(sealedPreview),
      p_expected_version_no: input.versionNo,
      p_current_epoch: keyring.epoch,
      p_preview_schema: 2,
    },
    decodeIssuedLedgerClaim,
  );
  return {
    token: issued.token,
    linkKey: toBase64Url(keyring.linkKey),
    expiresAt: issued.expiresAt,
    sealedAt: { groupId: input.groupId, epoch: keyring.epoch },
  };
}

/** Mints a claim link whose preview and keyring only the fragment key opens; a rotation retries at the fresh epoch. */
export function issueGuestClaim(input: {
  groupId: string;
  guestId: string;
  versionNo: number;
  preview: GuestClaimPreview;
}): Promise<IssuedGuestClaim> {
  return withCurrentEpoch(input.groupId, () => mintGuestClaim(input));
}

/** Issues a claim for a guest of the group's current verified fold, sealing the preview the fragment opens. */
export async function createGuestClaimToken(input: { guestId: string; groupId: string }): Promise<IssuedGuestClaim> {
  const { guestId, groupId } = input;
  const auth = getAuthGeneration();
  const state = await requireReadyLedger(groupId);
  const guest = guestsOf(state).find(({ id }) => id === guestId);
  const current = guest && state.expenses.get(guest.expenseId)?.current;
  if (!guest || !current) throw new LedgerError("guest_not_found");
  const index = current.money.participants.findIndex((p) => p.kind === "guest" && p.guestId === guestId);
  const ref = { expenseId: guest.expenseId, versionNo: current.versionNo };
  const row = (await loadContentVersions(groupId, [ref]))
    .find(({ expenseId, versionNo }) => expenseId === ref.expenseId && versionNo === ref.versionNo);
  const profile = await groupProfileAtCurrentEpoch(groupId);
  if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
  if (row === undefined) throw new LedgerError("invalid_wire");
  return issueGuestClaim({
    groupId,
    guestId,
    versionNo: current.versionNo,
    preview: {
      v: 2,
      displayName: guest.displayName,
      expenseTitle: row.content.title,
      shareCents: current.money.shares[index],
      groupName: profile.value.name,
    },
  });
}

export async function revokeGuestClaimToken(guestId: string): Promise<void> {
  await rpc("revoke_ledger_guest_claim", { p_guest_id: guestId }, decodeRevokedLedgerClaim);
}

/** Resolves a claim fragment and opens its preview locally; the fragment key never leaves the device. */
export async function previewGuestClaim(fragment: string): Promise<GuestClaimPreviewOutcome> {
  const credential = parseClaimFragment(fragment);
  if (credential === null || credential.linkKey === null) return { kind: "invalid_link" };
  let capability: LedgerClaimCapability;
  try {
    capability = await rpc(
      "resolve_ledger_guest_claim",
      { p_token: credential.token, p_preview_version: 2 },
      decodeLedgerClaimCapability,
    );
  } catch {
    return { kind: "unavailable" };
  }
  if (capability.status !== "ready") return { kind: capability.status };
  try {
    const preview = await openGuestClaimPreview({
      linkKey: fromBase64Url(credential.linkKey),
      scope: { groupId: capability.groupId, guestId: capability.guestId, versionNo: capability.versionNo },
      sealed: fromPgBytea(capability.sealedPreview),
    });
    return {
      kind: "ready",
      guestId: capability.guestId,
      displayName: preview.displayName,
      expenseTitle: preview.expenseTitle,
      shareCents: preview.shareCents,
      groupName: preview.groupName,
      groupId: capability.groupId,
      currentEpoch: capability.currentEpoch,
      sealedKeyring: capability.sealedKeyring,
    };
  } catch {
    return { kind: "invalid_link" };
  }
}

async function resolveClaimCapability(credential: ClaimCredential & { linkKey: string }): Promise<ReadyClaimCapability> {
  const capability = await rpc(
    "resolve_ledger_guest_claim",
    { p_token: credential.token, p_preview_version: 2 },
    decodeLedgerClaimCapability,
  );
  if (capability.status === "already_claimed") throw new LedgerError("already_claimed");
  if (capability.status !== "ready") throw new LedgerError("invalid_token");
  return capability;
}

async function adoptClaimKeyring(claim: ReadyClaimCapability, linkKey: string): Promise<void> {
  await adoptInviteKeyring({
    groupId: claim.groupId,
    currentEpoch: claim.currentEpoch,
    linkKey: fromBase64Url(linkKey),
    sealed: fromPgBytea(claim.sealedKeyring),
  });
}

/**
 * Claims a guest: keys first, the fragment's preview opened before anything is
 * redeemed, then epoch adoption and self-wrapping after the membership commits.
 * A failed adoption keeps the membership, refreshes and notifies, then rethrows;
 * claiming again resumes through resolve and redeem.
 */
export async function claimGuest(credential: ClaimCredential): Promise<MutationAck> {
  const auth = getAuthGeneration();
  const { token, linkKey } = credential;
  if (linkKey === null) throw new LedgerError("invalid_token");
  await ensureSessionAccountKeys();
  const capability = await resolveClaimCapability({ token, linkKey });
  await openGuestClaimPreview({
    linkKey: fromBase64Url(linkKey),
    scope: { groupId: capability.groupId, guestId: capability.guestId, versionNo: capability.versionNo },
    sealed: fromPgBytea(capability.sealedPreview),
  });
  if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
  const ack = await rpc("redeem_ledger_guest_claim", { p_token: token }, decodeMutationAck);
  if (!useAppStore.getState().hydrated) await useAppStore.persist.rehydrate();
  let adoption: { error: unknown } | null = null;
  if (getAuthGeneration() === auth) {
    try {
      await adoptClaimKeyring(capability, linkKey);
    } catch (error) {
      adoption = { error };
    }
    await syncKeyrings().catch((error: unknown) => {
      logSyncFailure("[claim] the claimed group's keyring could not be synced:", error);
    });
  }
  await refreshLedgerProjection(ack.groupId).catch((error: unknown) => {
    logSyncFailure("[claim] the claimed group's ledger could not be refreshed:", error);
  });
  notify(ack.eventId, { groupId: ack.groupId, kind: "guest_claimed" });
  if (adoption !== null) throw adoption.error;
  return ack;
}
