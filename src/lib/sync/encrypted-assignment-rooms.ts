import { planRoomFinalize, withErasedParticipants, type HostRoomView } from "@/lib/assignment-room-bill";
import { assignmentRoomPath, readAssignmentRoomFragment } from "@/lib/assignment-room-qr";
import { generateSymmetricKeyBytes, importAeadKey } from "@/lib/e2ee/aead";
import { fromPgBytea, toPgBytea } from "@/lib/e2ee/bytes";
import { openRoomBill, sealRoomBill } from "@/lib/e2ee/room-bill";
import {
  openRoomGuestKeyring, roomGuestKeyringAad, roomLinkFragment, sealRoomGroupKey, sealRoomGuestKeyring, sealRoomOwnerKey,
} from "@/lib/e2ee/room-key";
import {
  decodeAssignmentRoomLedgerCompletion, decodeAssignmentRoomLedgerGuestRedeem,
  decodeRoomFinalizationParticipants, type RoomFinalizationParticipant,
} from "@/lib/ledger/decode-assignment-room";
import { decodeFinalizeSealedRoomResult, decodeSealedRoomView } from "@/lib/ledger/decode-sealed-room";
import { encodeMoneyV1 } from "@/lib/ledger/facts/codec";
import { sealExpenseVersion } from "@/lib/ledger/facts/envelope";
import { applyFacts, emptyGroupLedgerState } from "@/lib/ledger/facts/fold";
import type { DecryptedExpenseVersion } from "@/lib/ledger/facts/types";
import { validateExpenseVersion } from "@/lib/ledger/facts/validate";
import { sealCreationProfile } from "@/lib/sync/sealed-group-profile";
import { useAssignmentRoomStore } from "@/stores/assignment-room-store";
import type { AssignmentRoomCompletion, AssignmentRoomView } from "@/types/assignment-room";
import type { MutationAck } from "@/types/ledger";
import {
  assignmentRoomInviteToken, createRoom, forgetAssignmentRoomJoinToken, getAssignmentRoomJoinToken as localJoinToken,
  getAssignmentRoomKeyBytes, getAssignmentRoomMemberToken, mayBeLostResponse, openAssignmentRoomView, publishAssignmentRoom,
  refreshAssignmentRoom, rememberAssignmentRoomKey, rotateAssignmentRoomJoin as rotateJoin, type CreateAssignmentRoomInput,
  type FinalizeAssignmentRoomInput, type FinalizeAssignmentRoomOutput,
} from "./assignment-rooms";
import { getAuthGeneration, rpc } from "./client";
import { refreshLedgerProjection } from "./encrypted-ledger-refresh";
import { LedgerError, logSyncFailure } from "./errors";
import { adoptGroupKeyring } from "./keyring-invite";
import { identitiesFor } from "./key-directory";
import { newGroupKeyring, withCurrentEpoch } from "./keyring-rotation";
import { currentEpochKey, storedEpochsForUse, syncKeyrings, wrapEpochsFor } from "./keyring";
import { ensureSessionAccountKeys } from "./keys";
import { expenseVersionArgs } from "./ledger-append-args";
import { syncGroupLedger } from "./ledger-read";
import { confirmExpenseVersion } from "./ledger-write";
import { confirmAcknowledgedWrite } from "./ledger-write-common";
import { notify } from "./mutation-outcome";
import { keyedRoomArgs, sealCreateRoomDraft } from "./room-write-args";
import { readRoomKey, roomAccount } from "./room-ledger-version";

export { prepareRoomExpenseVersion } from "./room-ledger-version";

export {
  announceAssignmentRoom, cancelAssignmentRoom, clearAssignmentRoomAccess, closeAssignmentRoom,
  enterGroupAssignmentRoom, getAssignmentRoomJoinAccount, getAssignmentRoomMemberToken,
  getAssignmentRoomTopic, joinAssignmentRoom, refreshAssignmentRoom, refreshAssignmentRoomMember,
  removeAssignmentRoomParticipant, setAssignmentRoomClaim, setAssignmentRoomItemClaims,
  setAssignmentRoomItemSplitMode, setAssignmentRoomParticipantDone, setAssignmentRoomShareMember,
  splitAssignmentRoomLeftovers,
} from "./assignment-rooms";

function assertSession(auth: number): void {
  if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
}

export function captureAssignmentRoomLink(roomId: string): string | null {
  const { pathname, search, hash } = window.location;
  if (assignmentRoomPath(pathname) !== `/room/${roomId}`) return null;
  const invite = readAssignmentRoomFragment(roomId, hash);
  if (hash.startsWith("#armj1_") && hash.includes("~")) {
    window.history.replaceState(window.history.state, "", pathname + search);
  }
  return assignmentRoomInviteToken(roomId, invite ?? undefined);
}

export function getAssignmentRoomJoinToken(roomId: string): string | null {
  const token = localJoinToken(roomId);
  const key = getAssignmentRoomKeyBytes(roomId);
  return token && key ? roomLinkFragment(token, key) : null;
}

export async function createAssignmentRoom(input: CreateAssignmentRoomInput): Promise<AssignmentRoomView> {
  const auth = getAuthGeneration();
  await ensureSessionAccountKeys();
  assertSession(auth);
  const { userId, selfDataKey } = roomAccount();
  const roomKey = generateSymmetricKeyBytes();
  return createRoom(input, async (roomId, joinToken) => {
    const ownerKeyCt = await sealRoomOwnerKey({ roomId, hostUserId: userId, roomKey, ownerKey: selfDataKey });
    const groupId = input.groupTarget.kind === "existing" ? input.groupTarget.groupId : null;
    const draft = await sealCreateRoomDraft(input, roomId, roomKey);
    const send = async () => {
      let groupRoomKey = null;
      if (groupId) {
        const { epoch, key } = await currentEpochKey(groupId);
        groupRoomKey = { epoch, ct: await sealRoomGroupKey({ roomId, groupId, epoch, roomKey, epochKey: key }) };
      }
      assertSession(auth);
      rememberAssignmentRoomKey(roomId, roomKey);
      const wire = await rpc("create_assignment_room",
        keyedRoomArgs(input, { roomId, joinToken, ownerKeyCt, groupRoomKey, draft }), decodeSealedRoomView);
      return openAssignmentRoomView(roomId, wire, roomKey);
    };
    return groupId ? withCurrentEpoch(groupId, send) : send();
  });
}

export async function rotateAssignmentRoomJoin(roomId: string): Promise<AssignmentRoomView> {
  const auth = getAuthGeneration();
  const roomKey = await readRoomKey(roomId, "host");
  assertSession(auth);
  rememberAssignmentRoomKey(roomId, roomKey);
  return rotateJoin(roomId);
}

function readCompletion(roomId: string) {
  return rpc("get_assignment_room_ledger_completion", {
    p_room_id: roomId, p_member_token: getAssignmentRoomMemberToken(roomId) ?? undefined,
  }, decodeAssignmentRoomLedgerCompletion);
}

export async function refreshAssignmentRoomCompletion(roomId: string): Promise<AssignmentRoomCompletion> {
  const auth = getAuthGeneration();
  const [wire, view] = await Promise.all([readCompletion(roomId), refreshAssignmentRoom(roomId)]);
  if (wire.roomId !== roomId || view.room.id !== roomId) throw new LedgerError("invalid_wire");
  const { bill, participantIndexes } = await openRoomBill({
    roomId, key: await importAeadKey(await readRoomKey(roomId, view.role)), versionNo: wire.versionNo,
    lifecycle: wire.lifecycle, ct: fromPgBytea(wire.billCt),
  });
  assertSession(auth);
  return { roomId, bill: withErasedParticipants({ bill, participantIndexes, roomParticipants: view.room.participants }), action: wire.action,
    selfParticipantIndex: participantIndexes.find(({ roomParticipantId }) => roomParticipantId === view.room.selfParticipantId)?.index ?? null };
}

export async function claimAssignmentRoomGuest(roomId: string): Promise<MutationAck> {
  const auth = getAuthGeneration();
  const memberToken = getAssignmentRoomMemberToken(roomId);
  if (!memberToken) throw new LedgerError("invalid_token");
  await ensureSessionAccountKeys();
  assertSession(auth);
  const roomKey = await readRoomKey(roomId, "participant");
  await refreshAssignmentRoomCompletion(roomId);
  assertSession(auth);
  const redeem = () => rpc("redeem_assignment_room_ledger_guest", {
    p_room_id: roomId, p_member_token: memberToken,
  }, decodeAssignmentRoomLedgerGuestRedeem);
  const { ack, keyring } = await redeem().catch((error: unknown) => {
    if (!mayBeLostResponse(error)) throw error;
    return redeem();
  });
  if (getAuthGeneration() !== auth) return ack;
  if (keyring?.groupId === ack.groupId) {
    await adoptGroupKeyring(keyring, () => openRoomGuestKeyring({
      roomId, roomKey, groupId: keyring.groupId, epoch: keyring.currentEpoch, ct: fromPgBytea(keyring.sealedKeyring),
    }));
  }
  if (getAuthGeneration() !== auth) return ack;
  await syncKeyrings();
  if (getAuthGeneration() === auth) {
    await Promise.all([
      refreshLedgerProjection(ack.groupId).catch((error: unknown) =>
        logSyncFailure("[assignment-room] the ledger could not be refreshed after claim:", error),
      ),
      refreshAssignmentRoom(roomId).catch((error: unknown) =>
        logSyncFailure("[assignment-room] the room could not be refreshed after claim:", error),
      ),
    ]);
    if (getAuthGeneration() === auth) notify(ack.eventId, { groupId: ack.groupId, kind: "guest_claimed" });
  }
  return ack;
}

async function replayFinalization(view: HostRoomView, auth: number): Promise<FinalizeAssignmentRoomOutput> {
  const [wire] = await confirmAcknowledgedWrite(auth, () => Promise.all([readCompletion(view.room.id), syncKeyrings()]));
  if (wire.lifecycle === "deleted") throw new LedgerError("expense_deleted");
  if (wire.action.kind !== "view_expense" || wire.action.expenseId !== view.room.id) throw new LedgerError("not_a_member");
  const { groupId, expenseId } = wire.action;
  const first = await confirmAcknowledgedWrite(auth, async () => {
    const ledger = await syncGroupLedger(groupId);
    if (ledger.blockedAtSeq !== null) throw new LedgerError("group_locked");
    const entry = ledger.state.expenses.get(expenseId);
    const recorded = entry?.versions[0];
    if (!recorded?.valid || recorded.versionNo !== 1 || entry?.v1AssignmentRoomId !== view.room.id) throw new LedgerError("invalid_wire");
    return recorded;
  });
  forgetAssignmentRoomJoinToken(view.room.id);
  return { room: view, ack: { groupId, expenseId, versionNo: 1, ledgerVersion: first.seq, eventId: null } };
}

export function readRoomFinalizationRoutes(roomId: string, expectedRevision: number): Promise<RoomFinalizationParticipant[]> {
  return rpc("get_room_finalization_participants", { p_room_id: roomId, p_expected_revision: expectedRevision },
    decodeRoomFinalizationParticipants);
}

export async function finalizeAssignmentRoom(input: FinalizeAssignmentRoomInput): Promise<FinalizeAssignmentRoomOutput> {
  const auth = getAuthGeneration();
  const { roomId } = input;
  await ensureSessionAccountKeys();
  assertSession(auth);
  const view = await refreshAssignmentRoom(roomId);
  assertSession(auth);
  if (view.role !== "host") throw new LedgerError("room_host_required");
  if (view.room.status === "finalized") return replayFinalization(view, auth);
  const target = view.groupTarget;
  const groupId = target.kind === "existing" ? target.groupId : crypto.randomUUID();
  const attempt = useAssignmentRoomStore.getState().capture(roomId);
  const [routes, roomKey] = await Promise.all([
    readRoomFinalizationRoutes(roomId, input.expectedRevision),
    readRoomKey(roomId, "host"),
  ]);
  const plan = planRoomFinalize(view, routes, input.payload.payers);
  const billKey = await importAeadKey(roomKey);
  const billCt = toPgBytea(await sealRoomBill({ roomId, key: billKey, bill: plan.bill, participantIndexes: plan.participantIndexes }));
  const { money, content } = plan;
  const participantUserIds = money.participants.flatMap((p) => p.kind === "user" ? [p.userId] : []).sort();
  const guestIds = money.participants.flatMap((p) => p.kind === "guest" ? [p.guestId] : []).sort();
  const { userId, generation, signingKey } = roomAccount();
  const send = async () => {
    assertSession(auth);
    const ledger = target.kind === "existing" ? await syncGroupLedger(groupId) : null;
    if (ledger && ledger.blockedAtSeq !== null) throw new LedgerError("group_locked");
    const state = ledger?.state ?? emptyGroupLedgerState(groupId);
    const invitees = participantUserIds.filter((id) => {
      const status = state.members.get(id);
      return id !== userId && status !== "accepted" && status !== "invited";
    });
    const pending = target.kind === "new" ? await newGroupKeyring({ groupId, memberIds: invitees }) : null;
    const { epoch, key } = pending ? { epoch: 1, key: await pending.encryptionKey() } : await currentEpochKey(groupId);
    const newGroup = target.kind === "new" ? {
      profileCt: toPgBytea(await sealCreationProfile({ groupId, key, name: target.name })),
      roomKey: { epoch, ct: toPgBytea(await sealRoomGroupKey({ roomId, groupId, epoch, roomKey, epochKey: key })) },
    } : null;
    const createdAt = new Date().toISOString();
    const changes = ledger ? invitees : [userId, ...invitees];
    const preflight = applyFacts(state, changes.map((id, index) => ({
      kind: "membership", seq: state.lastSeq + index + 1, groupId, userId: id,
      change: id === userId ? "accepted" : "invited", createdAt,
    })));
    const candidate: DecryptedExpenseVersion = {
      kind: "expense_version", seq: preflight.lastSeq + 1, groupId, expenseId: roomId, versionNo: 1,
      authorId: userId, authorGeneration: generation, epoch, schemaVersion: 1, lifecycle: "active",
      participantUserIds, guestIds, createdAt, money, moneyJson: encodeMoneyV1(money), signatureValid: true,
    };
    const verdict = validateExpenseVersion(preflight, candidate);
    if (!verdict.ok && state.expenses.get(roomId)?.v1AssignmentRoomId !== roomId) {
      throw new LedgerError("fact_rejected", { cause: verdict.reason });
    }
    const epochs = Array.from({ length: epoch }, (_, i) => i + 1);
    const existingInviteeWraps = async () => {
      if (invitees.length === 0) return [];
      const identities = await identitiesFor(invitees);
      return (await Promise.all(invitees.map((id) => {
        const identity = identities.get(id);
        if (!identity) throw new LedgerError("recipient_has_no_keys");
        if (!identity.trusted) throw new LedgerError("identity_changed");
        if (identity.newerUntrusted?.unendorsed) return [];
        if (identity.newerUntrusted) throw new LedgerError("identity_changed");
        return wrapEpochsFor({ groupId, recipient: identity.trusted, epochs });
      }))).flat();
    };
    const [inviteeWraps, guestKeyring] = await Promise.all([
      pending ? pending.wraps.filter(({ recipientId }) => recipientId !== userId) : existingInviteeWraps(),
      guestIds.length === 0 ? null : (async () => {
        const ct = pending
          ? await pending.sealKeyring({ key: billKey, aad: roomGuestKeyringAad(roomId, groupId, epoch) })
          : await sealRoomGuestKeyring({ roomId, roomKey, groupId, epochs: await storedEpochsForUse(groupId, epochs) });
        return { epoch, ct: toPgBytea(ct) };
      })(),
    ]);
    const sealed = await sealExpenseVersion({ metadata: candidate, money, content, epochKey: key, signingKey, prevHash: new Uint8Array(32) });
    assertSession(auth);
    const result = await rpc("finalize_assignment_room", {
      p_room_id: roomId, p_expected_revision: input.expectedRevision,
      p_ledger: { ...expenseVersionArgs(sealed, { clientId: roomId }), p_room_bill_ct: billCt },
      p_group_keyring: pending && { groupId, wraps: pending.wraps.filter(({ recipientId }) => recipientId === userId),
        creatorGeneration: generation, commitment: toPgBytea(pending.proof.commitment), signature: toPgBytea(pending.proof.signature) },
      p_invitee_wraps: inviteeWraps, p_guest_keyring: guestKeyring, p_bindings: plan.bindings,
      p_new_group_profile_ct: newGroup?.profileCt, p_new_group_room_key: newGroup?.roomKey,
    }, decodeFinalizeSealedRoomResult);
    assertSession(auth);
    return confirmAcknowledgedWrite(auth, async () => {
      const opened = await openAssignmentRoomView(roomId, result.room, roomKey);
      if (opened.role !== "host" || result.ack.expenseId !== roomId || result.ack.versionNo !== 1) {
        throw new LedgerError("invalid_wire");
      }
      if (pending && result.ack.groupId === groupId) await pending.commit();
      assertSession(auth);
      if (result.ack.groupId !== groupId) {
        if (result.ack.eventId !== null) throw new LedgerError("invalid_wire");
        return replayFinalization(opened, auth);
      }
      await confirmExpenseVersion(sealed, { ...result.ack, expenseId: roomId, versionNo: 1 });
      return { room: opened, ack: result.ack };
    });
  };
  const result = target.kind === "existing" ? await withCurrentEpoch(groupId, send) : await send();
  assertSession(auth);
  publishAssignmentRoom(result.room, attempt, auth);
  forgetAssignmentRoomJoinToken(roomId);
  await refreshLedgerProjection(result.ack.groupId).catch((error: unknown) =>
    logSyncFailure("[assignment-room] the ledger could not be refreshed after finalize:", error),
  );
  if (getAuthGeneration() === auth) notify(result.ack.eventId, { groupId: result.ack.groupId, kind: "expense_created" });
  return result;
}
