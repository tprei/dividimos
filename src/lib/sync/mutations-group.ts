import type { ValidationResult } from "@/lib/expense-money";
import {
  decodeInviteLink,
  decodeInvitePreview,
  decodeMe,
  decodeMutationAck,
  decodeUserProfileWithKey,
} from "@/lib/ledger/decode";
import { CLAIM_TOKEN_RE } from "@/lib/claim-qr";
import { decodeSealedVendorCharge } from "@/lib/ledger/decode-vendor-charge";
import type { CachedClaimToken } from "@/lib/claim-token-cache";
import { fromBase64Url, fromPgBytea, toBase64Url, toPgBytea } from "@/lib/e2ee/bytes";
import { sealVendorCharge } from "@/lib/e2ee/vendor-charge";
import { openInviteKeyring } from "@/lib/e2ee/invite-keyring";
import { balancesOf, transfersOf, userNetCents } from "@/lib/ledger/facts/fold";
import { getAuthGeneration, rpc, rpcVoid } from "@/lib/sync/client";
import { LedgerError, isUnknownOutcome, ledgerErrorMessage, type LedgerErrorCode } from "@/lib/sync/errors";
import { retryOnIncompleteWraps } from "@/lib/sync/incomplete-wraps";
import { adoptInviteKeyring, inviteeWraps, inviteLinkKeyring } from "@/lib/sync/keyring-invite";
import { ensureSessionAccountKeys } from "@/lib/sync/keys";
import { rememberContactKey } from "@/lib/sync/key-directory";
import { newGroupKeyring, rotateGroupIfRequired, withCurrentEpoch } from "@/lib/sync/keyring-rotation";
import { syncKeyrings } from "@/lib/sync/keyring";
import { requireReadyLedger } from "@/lib/sync/ledger-read-context";
import { loadVendorCharges, refreshGroup } from "@/lib/sync/refresh";
import { openInviteCapsule, sealCreationProfile, sealInviteCapsule } from "@/lib/sync/sealed-group-profile";
import { openChargeWire, vendorAccount } from "@/lib/sync/vendor-charges";
import { useAppStore } from "@/stores/app-store";
import type {
  GroupArchiveAck,
  InviteLink,
  InvitePreview,
  Me,
  MutationAck,
  NotificationPreferences,
  UserProfileWithKey,
  VendorCharge,
  WireIssue,
} from "@/types/ledger";
import {
  dispatchNotification,
  notify,
  rollbackAndReconcile,
  type NotifyOutcome,
  type RollbackStep,
} from "./mutations";

export type IssuedGuestClaim = CachedClaimToken;

/** What a link preview says about the keyring sealed into the link. */
export type SealedLinkKeyring = Pick<InvitePreview, "groupId" | "currentEpoch" | "sealedKeyring" | "profilePreview" | "valid">;

function isObject(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}
const pendingVendorChargeCancellations = new Map<string, number>();
const inFlightVendorChargeCancellations = new Map<string, Promise<void>>();
let pendingVendorChargeCancellationDrain: Promise<void> | null = null;

const TERMINAL_CANCELLATION_CODES: ReadonlySet<LedgerErrorCode> = new Set([
  "charge_not_found",
  "charge_already_received",
]);

function shouldRetryVendorChargeCancellation(error: unknown): boolean {
  return !(
    error instanceof LedgerError &&
    TERMINAL_CANCELLATION_CODES.has(error.code)
  );
}

function runVendorChargeCancellation(
  chargeId: string,
  authGeneration: number,
): Promise<void> {
  const key = `${authGeneration}:${chargeId}`;
  const existing = inFlightVendorChargeCancellations.get(key);
  if (existing) return existing;

  const task = Promise.resolve()
    .then(() => {
      if (getAuthGeneration() !== authGeneration) {
        throw new LedgerError("unauthenticated");
      }
      return rpcVoid("cancel_vendor_charge", { p_charge_id: chargeId, p_wire_version: 1 });
    })
    .then(
      () => {
        if (pendingVendorChargeCancellations.get(chargeId) === authGeneration) {
          pendingVendorChargeCancellations.delete(chargeId);
        }
        // The server drops a cancelled charge from its totals, so reload them rather than moving them here.
        void loadVendorCharges().catch(() => undefined);
      },
      (error: unknown) => {
        if (
          !shouldRetryVendorChargeCancellation(error) &&
          pendingVendorChargeCancellations.get(chargeId) === authGeneration
        ) {
          pendingVendorChargeCancellations.delete(chargeId);
        }
        throw error;
      },
    );

  inFlightVendorChargeCancellations.set(key, task);
  void task.then(
    () => {
      if (inFlightVendorChargeCancellations.get(key) === task) {
        inFlightVendorChargeCancellations.delete(key);
      }
    },
    () => {
      if (inFlightVendorChargeCancellations.get(key) === task) {
        inFlightVendorChargeCancellations.delete(key);
      }
    },
  );
  return task;
}

function decodeGroupId(raw: unknown): ValidationResult<{ groupId: string }, WireIssue> {
  if (isObject(raw) && typeof raw.groupId === "string") {
    return { ok: true, value: { groupId: raw.groupId } };
  }
  return { ok: false, issue: { code: "invalid_wire", path: ["groupId"] } };
}

function decodeGroupArchiveAck(raw: unknown): ValidationResult<GroupArchiveAck, WireIssue> {
  if (
    isObject(raw) &&
    typeof raw.groupId === "string" &&
    (raw.archivedAt === null || typeof raw.archivedAt === "string")
  ) {
    return { ok: true, value: { groupId: raw.groupId, archivedAt: raw.archivedAt } };
  }
  return { ok: false, issue: { code: "invalid_wire", path: ["archivedAt"] } };
}

export async function createGroup(name: string, memberIds: string[]): Promise<MutationAck> {
  const groupId = crypto.randomUUID();
  const created = await retryOnIncompleteWraps(async () => {
    const keyring = await newGroupKeyring({ groupId, memberIds });
    const profileCt = await sealCreationProfile({ groupId, key: await keyring.encryptionKey(), name });
    const ack = await rpc(
      "create_group",
      {
        p_group_id: keyring.groupId,
        p_profile_ct: toPgBytea(profileCt),
        p_member_ids: memberIds,
        p_wraps: keyring.wraps,
        p_commitment: toPgBytea(keyring.proof.commitment),
        p_signature: toPgBytea(keyring.proof.signature),
        p_creator_generation: keyring.proof.creatorGeneration,
      },
      decodeMutationAck,
    );
    return { keyring, ack };
  });
  await created.keyring.commit();
  await refreshGroup(created.ack.groupId);
  notify(created.ack.eventId);
  return created.ack;
}

export async function inviteMember(groupId: string, userId: string): Promise<MutationAck> {
  const ack = await retryOnIncompleteWraps(async () => {
    const wraps = await inviteeWraps({ groupId, inviteeId: userId });
    return rpc("invite_member", { p_group_id: groupId, p_user_id: userId, p_wraps: wraps }, decodeMutationAck);
  }, syncKeyrings);
  void refreshGroup(groupId);
  notify(ack.eventId);
  return ack;
}

export async function acceptInvitation(groupId: string): Promise<MutationAck> {
  const generation = getAuthGeneration();
  const ack = await rpc("accept_invitation", { p_group_id: groupId }, decodeMutationAck);

  // Confirm against authoritative membership before reporting success, so the
  // screen never unlocks chat and payment on an unconfirmed transition.
  await refreshGroup(groupId);
  if (getAuthGeneration() !== generation) return ack;

  const meId = useAppStore.getState().me?.id;
  const mine = useAppStore
    .getState()
    .groups[groupId]?.members.find((member) => member.userId === meId);
  if (mine?.status !== "accepted") {
    throw new LedgerError("unknown");
  }
  notify(ack.eventId, { groupId, kind: "member_joined" });
  return ack;
}

export async function declineInvitation(groupId: string): Promise<MutationAck> {
  const generation = getAuthGeneration();
  const ack = await rpc("decline_invitation", { p_group_id: groupId }, decodeMutationAck);
  if (getAuthGeneration() !== generation) return ack;
  useAppStore.getState().removeGroup(groupId);
  notify(ack.eventId);
  return ack;
}

export async function readInvitationNetForConsent(groupId: string): Promise<number | null> {
  const viewer = useAppStore.getState().me;
  if (viewer === null) return null;
  const auth = getAuthGeneration();
  const state = await requireReadyLedger(groupId).catch(() => null);
  if (state === null || getAuthGeneration() !== auth) return null;
  return userNetCents(balancesOf(state), viewer.id);
}

async function freshConfirmedLedger(groupId: string) {
  const auth = getAuthGeneration();
  const state = await requireReadyLedger(groupId);
  if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
  return state;
}

/** Null when the group could not be read just now; never a guessed zero. */
export async function readGroupNetForConsent(
  groupId: string,
  targetUserId: string,
): Promise<{ netCents: number | null }> {
  const state = await freshConfirmedLedger(groupId).catch(() => null);
  return { netCents: state === null ? null : userNetCents(balancesOf(state), targetUserId) };
}

async function assertSettledInGroup(groupId: string, userId: string): Promise<void> {
  const net = userNetCents(balancesOf(await freshConfirmedLedger(groupId)), userId);
  if (net !== 0) throw new LedgerError("outstanding_balance");
}

export async function leaveGroup(groupId: string): Promise<MutationAck> {
  const generation = getAuthGeneration();
  const meId = useAppStore.getState().me?.id;
  if (meId === undefined) throw new LedgerError("unauthenticated");
  await assertSettledInGroup(groupId, meId);
  const priorGroup = useAppStore.getState().groups[groupId];
  const rollback: RollbackStep[] = [];
  if (priorGroup) {
    useAppStore.getState().patch((s) => {
      const groups = { ...s.groups };
      delete groups[groupId];
      return { groups, groupOrder: s.groupOrder.filter((id) => id !== groupId) };
    });
    rollback.push(() => {
      const state = useAppStore.getState();
      if (state.groups[groupId]) return;
      state.patch((s) => ({
        groups: { ...s.groups, [groupId]: priorGroup },
        groupOrder: s.groupOrder.includes(groupId) ? s.groupOrder : [...s.groupOrder, groupId],
      }));
    });
  }

  try {
    const ack = await rpc("leave_group", { p_group_id: groupId }, decodeMutationAck);
    if (getAuthGeneration() !== generation) return ack;
    useAppStore.getState().removeGroup(groupId);
    notify(ack.eventId, { groupId, kind: "member_left", group: priorGroup?.group });
    return ack;
  } catch (error) {
    // A sign-out or account switch reset the store while this was in flight;
    // restoring the snapshot would hand the old account's group to the new one.
    if (getAuthGeneration() !== generation) throw error;
    rollbackAndReconcile(rollback, groupId, error, refreshGroup);
  }
}

export async function removeMember(groupId: string, userId: string): Promise<MutationAck> {
  await assertSettledInGroup(groupId, userId);
  const ack = await rpc("remove_member", { p_group_id: groupId, p_user_id: userId }, decodeMutationAck);
  void refreshGroup(groupId);
  // The removed member still holds the current key; the remover moves the group past it now.
  void rotateGroupIfRequired(groupId).catch((error: unknown) => {
    console.error("[keyring] the group could not move to a new key after a removal:", error);
  });
  notify(ack.eventId, { groupId, kind: "member_removed" });
  return ack;
}

export type NudgeDelivery =
  | "delivered"
  | "suppressed"
  | "unavailable"
  | "failed";

export interface NudgeResult {
  ack: MutationAck;
  delivery: NudgeDelivery;
}

function nudgeDelivery(outcome: NotifyOutcome | null): NudgeDelivery {
  if (outcome === null) return "failed";
  if (outcome.sent > 0) return "delivered";
  if (outcome.failed > 0 || outcome.skipped > 0) return "failed";
  if (outcome.recipients === 0) return "suppressed";
  return "unavailable";
}

export async function sendNudge(groupId: string, userId: string): Promise<NudgeResult> {
  const fold = await freshConfirmedLedger(groupId);
  const me = useAppStore.getState().me;
  if (!me) throw new LedgerError("unauthenticated");
  const owesMe = transfersOf(fold).some((t) => t.fromId === userId && t.toId === me.id && t.amountCents > 0);
  if (!owesMe) throw new LedgerError("no_debt");

  const ack = await rpc("send_nudge", { p_group_id: groupId, p_user_id: userId }, decodeMutationAck);
  if (ack.eventId === null) return { ack, delivery: "suppressed" };

  const outcome = await dispatchNotification(ack.eventId, { groupId, kind: "nudge" });
  return { ack, delivery: nudgeDelivery(outcome) };
}

/** Re-dispatches a nudge event whose delivery failed. */
export async function retryNudgeDispatch(eventId: number, groupId: string): Promise<NudgeDelivery> {
  return nudgeDelivery(await dispatchNotification(eventId, { groupId, kind: "nudge" }));
}

export async function deleteGroup(groupId: string): Promise<void> {
  const generation = getAuthGeneration();
  if (balancesOf(await freshConfirmedLedger(groupId)).length > 0) throw new LedgerError("outstanding_balance");
  await rpc("delete_group", { p_group_id: groupId }, decodeGroupId);
  if (getAuthGeneration() !== generation) return;
  useAppStore.getState().removeGroup(groupId);
}

async function commitGroupArchive(
  groupId: string,
  optimisticArchivedAt: string | null,
  name: "archive_group" | "unarchive_group",
): Promise<void> {
  const generation = getAuthGeneration();
  const prior = useAppStore.getState().groups[groupId];
  useAppStore.getState().setGroupArchivedAt(groupId, optimisticArchivedAt);
  const patched = useAppStore.getState().groups[groupId];
  try {
    const ack = await rpc(name, { p_group_id: groupId }, decodeGroupArchiveAck);
    if (getAuthGeneration() !== generation) return;
    const state = useAppStore.getState();
    if (state.groups[groupId] !== patched) return;
    state.setGroupArchivedAt(groupId, ack.archivedAt);
  } catch (error) {
    if (getAuthGeneration() !== generation) throw error;
    rollbackAndReconcile(
      [
        () => {
          const state = useAppStore.getState();
          if (prior === undefined || state.groups[groupId] !== patched) return;
          state.patch((s) => ({ groups: { ...s.groups, [groupId]: prior } }));
        },
      ],
      groupId,
      error,
      refreshGroup,
    );
  }
}

export async function archiveGroup(groupId: string): Promise<void> {
  const meId = useAppStore.getState().me?.id;
  if (meId === undefined) throw new LedgerError("unauthenticated");
  await assertSettledInGroup(groupId, meId);
  await commitGroupArchive(groupId, new Date().toISOString(), "archive_group");
}

export async function unarchiveGroup(groupId: string): Promise<void> {
  await commitGroupArchive(groupId, null, "unarchive_group");
}

/**
 * Opens the DM without wraps first: an existing DM needs none, and only a new
 * one makes the server answer keyring_required, so the peer's key is fetched
 * and an epoch key minted only when the DM is actually created.
 */
export async function getOrCreateDm(userId: string): Promise<{ groupId: string; created: boolean }> {
  let ack: MutationAck;
  try {
    ack = await rpc("get_or_create_dm", { p_user_id: userId, p_wraps: null }, decodeMutationAck);
  } catch (error) {
    if (!(error instanceof LedgerError && error.code === "keyring_required")) throw error;
    const groupId = crypto.randomUUID();
    const minted = await retryOnIncompleteWraps(async () => {
      const keyring = await newGroupKeyring({ groupId, memberIds: [userId] });
      const result = await rpc(
        "get_or_create_dm",
        {
          p_user_id: userId,
          p_wraps: keyring.wraps,
          p_group_id: keyring.groupId,
          p_commitment: toPgBytea(keyring.proof.commitment),
          p_signature: toPgBytea(keyring.proof.signature),
          p_creator_generation: keyring.proof.creatorGeneration,
        },
        decodeMutationAck,
      );
      return { keyring, result };
    });
    ack = minted.result;
    if (ack.created) await minted.keyring.commit();
    else await syncKeyrings();
  }
  notify(ack.eventId);
  await refreshGroup(ack.groupId);
  return { groupId: ack.groupId, created: ack.created ?? false };
}

export function dmErrorMessage(error: unknown): string {
  if (error instanceof LedgerError && error.code === "member_excluded") {
    return "Essa pessoa não está aceitando conversas suas.";
  }
  return ledgerErrorMessage(error);
}

export type CreatedInviteLink = InviteLink & Pick<CachedClaimToken, "linkKey" | "sealedAt">;

function assertLinkGeneration(auth: number, isCurrent?: () => boolean): void {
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
  await rpc("deactivate_invite_link", { p_group_id: groupId }, decodeGroupId);
}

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
      console.error("[join] the new group's keyring could not be synced:", error);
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
    console.error("[link] the link's keyring could not be opened:", error);
  }
}

export async function updateProfile(input: {
  name?: string;
  handle?: string;
  notificationPreferences?: NotificationPreferences;
}): Promise<Me> {
  const priorMe = useAppStore.getState().me;
  if (!priorMe) throw new LedgerError("unauthenticated");
  const generation = getAuthGeneration();

  const optimisticMe: Me = {
    ...priorMe,
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.handle !== undefined ? { handle: input.handle } : {}),
    ...(input.notificationPreferences !== undefined
      ? {
          notificationPreferences: {
            ...priorMe.notificationPreferences,
            ...input.notificationPreferences,
          },
        }
      : {}),
  };
  useAppStore.getState().patch(() => ({ me: optimisticMe }));

  try {
    const me = await rpc(
      "update_profile",
      {
        p_name: input.name,
        p_handle: input.handle,
        p_notification_preferences: input.notificationPreferences,
      },
      decodeMe,
    );
    if (getAuthGeneration() !== generation) return me;
    useAppStore.getState().patch(() => ({ me }));
    return me;
  } catch (error) {
    if (getAuthGeneration() !== generation) throw error;
    rollbackAndReconcile(
      [
        () => {
          const state = useAppStore.getState();
          if (state.me !== optimisticMe) return;
          state.patch(() => ({ me: priorMe }));
        },
      ],
      undefined,
      error,
      refreshGroup,
    );
  }
}

export async function lookupUserByHandle(
  handle: string,
  signal?: AbortSignal,
): Promise<UserProfileWithKey | null> {
  const auth = getAuthGeneration();
  let response: Response;
  try {
    const url = `/api/users/lookup?handle=${encodeURIComponent(handle)}`;
    response = signal ? await fetch(url, { signal }) : await fetch(url);
  } catch (error) {
    throw new LedgerError("network", { cause: error });
  }

  if (response.status === 404) return null;
  if (!response.ok) {
    throw new LedgerError(response.status === 401 ? "unauthenticated" : "unknown", {
      cause: response.status,
    });
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    throw new LedgerError("invalid_wire", { cause: error });
  }
  const profile = isObject(body) ? body.profile : undefined;
  const decoded = decodeUserProfileWithKey(profile);
  if (!decoded.ok) {
    throw new LedgerError("invalid_wire", { cause: decoded.issue });
  }
  rememberContactKey(decoded.value.id, decoded.value.key, auth);
  return decoded.value;
}

type FrozenVendorCharge = {
  generation: number;
  amountCents: number;
  description: string | null;
  ct: Uint8Array;
};

const frozenVendorCharges = new Map<string, FrozenVendorCharge>();

export async function recordVendorCharge(input: {
  id: string;
  amountCents: number;
  description: string | null;
}): Promise<VendorCharge> {
  const existing = frozenVendorCharges.get(input.id);
  if (
    existing !== undefined &&
    (existing.amountCents !== input.amountCents || existing.description !== input.description)
  ) {
    throw new LedgerError("invalid_argument");
  }
  const account = await vendorAccount();
  const frozen = existing ?? {
    generation: account.generation,
    amountCents: input.amountCents,
    description: input.description,
    ct: await sealVendorCharge({
      account,
      id: input.id,
      value: { v: 1, amountCents: input.amountCents, description: input.description },
    }),
  };
  frozenVendorCharges.set(input.id, frozen);
  try {
    const wire = await rpc(
      "record_vendor_charge",
      {
        p_charge_id: input.id,
        p_account_generation: frozen.generation,
        p_ct: toPgBytea(frozen.ct),
      },
      decodeSealedVendorCharge,
    );
    const charge = await openChargeWire(account, wire);
    frozenVendorCharges.delete(input.id);
    return charge;
  } catch (error) {
    if (!isUnknownOutcome(error)) {
      frozenVendorCharges.delete(input.id);
    }
    throw error;
  }
}

export async function confirmVendorCharge(chargeId: string): Promise<VendorCharge> {
  const account = await vendorAccount();
  const wire = await rpc(
    "confirm_vendor_charge",
    { p_charge_id: chargeId, p_wire_version: 1 },
    decodeSealedVendorCharge,
  );
  const charge = await openChargeWire(account, wire);
  useAppStore.getState().upsertVendorCharge(charge);
  void loadVendorCharges().catch(() => undefined);
  return charge;
}

export async function cancelVendorCharge(chargeId: string): Promise<void> {
  const generation = getAuthGeneration();
  pendingVendorChargeCancellations.set(chargeId, generation);
  await runVendorChargeCancellation(chargeId, generation);
}

export async function retryPendingVendorChargeCancellations(): Promise<void> {
  if (pendingVendorChargeCancellationDrain) {
    return await pendingVendorChargeCancellationDrain;
  }

  const generation = getAuthGeneration();
  const drain = Promise.allSettled(
    [...pendingVendorChargeCancellations.entries()]
      .filter(([, queuedGeneration]) => queuedGeneration === generation)
      .map(([chargeId]) => runVendorChargeCancellation(chargeId, generation)),
  ).then(() => undefined);
  pendingVendorChargeCancellationDrain = drain;
  try {
    await drain;
  } finally {
    if (pendingVendorChargeCancellationDrain === drain) {
      pendingVendorChargeCancellationDrain = null;
    }
  }
}

export function clearPendingVendorChargeCancellations(): void {
  pendingVendorChargeCancellations.clear();
  inFlightVendorChargeCancellations.clear();
  pendingVendorChargeCancellationDrain = null;
  frozenVendorCharges.clear();
}

export async function createGuestClaimToken(guestId: string): Promise<GuestClaimToken> {
  return await rpc("create_guest_claim_token", { p_guest_id: guestId }, decodeGuestClaimToken);
}

export async function revokeGuestClaimToken(guestId: string): Promise<void> {
  await rpc("revoke_guest_claim_token", { p_guest_id: guestId }, decodeGuestId);
}

export { claimGuest } from "./encrypted-guest-claims";

export interface GuestClaimToken {
  token: string;
  expiresAt: string;
}

function decodeGuestClaimToken(raw: unknown): ValidationResult<GuestClaimToken, WireIssue> {
  if (
    isObject(raw) &&
    typeof raw.token === "string" &&
    CLAIM_TOKEN_RE.test(raw.token) &&
    typeof raw.expiresAt === "string" &&
    raw.expiresAt.length > 0
  ) {
    return { ok: true, value: { token: raw.token, expiresAt: raw.expiresAt } };
  }
  return { ok: false, issue: { code: "invalid_wire", path: ["token"] } };
}

function decodeGuestId(raw: unknown): ValidationResult<{ guestId: string }, WireIssue> {
  if (isObject(raw) && typeof raw.guestId === "string") {
    return { ok: true, value: { guestId: raw.guestId } };
  }
  return { ok: false, issue: { code: "invalid_wire", path: ["guestId"] } };
}
