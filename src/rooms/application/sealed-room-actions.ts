import { planRoomFinalize, withErasedParticipants, type HostRoomView } from "@/rooms/domain/room-bill";
import { roomPath, readRoomFragment } from "@/rooms/domain/room-link";
import { generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import { fromPgBytea, toPgBytea } from "@/shared/kernel/bytes";
import { openRoomBill, sealRoomBill } from "@/rooms/infrastructure/room-bill-format";
import {
  openRoomGuestKeyring,
  roomGuestKeyringAad,
  sealRoomGroupKey,
  sealRoomGuestKeyring,
  sealRoomOwnerKey,
} from "@/rooms/infrastructure/room-key";
import { roomLinkFragment } from "../domain/room-fragment";
import {
  decodeRoomLedgerCompletion,
  decodeRoomLedgerGuestRedeem,
  decodeRoomFinalizationParticipants,
} from "@/rooms/infrastructure/room-wire";
import { type RoomFinalizationParticipant } from "@/rooms/domain/room";
import { decodeFinalizeSealedRoomResult, decodeSealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { encodeMoneyV1 } from "@/ledger/domain/fact-codec";
import { sealExpenseVersion } from "@/ledger/infrastructure/fact-envelope";
import { applyFacts, emptyGroupLedgerState } from "@/ledger/domain/fold";
import type { DecryptedExpenseVersion } from "@/ledger/domain/facts";
import { validateExpenseVersion } from "@/ledger/domain/fact-rules";
import { sealCreationProfile } from "@/groups/application/group-profile";
import { useRoomStore } from "@/rooms/application/room-store";
import type { RoomCompletion, RoomView } from "@/rooms/domain/room";
import type { MutationAck } from "@/ledger/domain/mutation-ack";
import {
  roomInviteToken,
  createRoomWith,
  forgetRoomJoinToken,
  localJoinToken as localJoinToken,
  getRoomKeyBytes,
  getRoomMemberToken,
  mayBeLostResponse,
  openRoomView,
  publishAssignmentRoom,
  loadRoom,
  rememberRoomKey,
  rotateJoin as rotateJoin,
  type FinalizeRoomInput,
  type FinalizeRoomOutput,
} from "./room-actions";
import { type CreateRoomInput } from "../domain/room";
import { rpc } from "@/shared/backend/rpc";
import { readGroup } from "@/groups/application/read-group";
import { RequestError, logSyncFailure } from "@/shared/kernel/request-error";
import { adoptGroupKeyring } from "@/keys/application/share-group-key";
import { identitiesFor } from "@/keys/application/trusted-keys";
import { newGroupKeyring, withCurrentEpoch } from "@/keys/application/rotate-group-key";
import {
  currentEpochKey,
  storedEpochsForUse,
  loadGroupKeys,
  wrapEpochsFor,
} from "@/keys/application/load-group-keys";
import { ensureSessionAccountKeys } from "@/keys/application/unlock-account";
import { expenseVersionArgs } from "@/ledger/infrastructure/append-wire";
import { loadLedger } from "@/ledger/application/load-ledger";
import { confirmExpenseVersion } from "@/expenses/application/append-expense";
import { confirmAcknowledgedWrite } from "@/ledger/application/append-fact";
import { notify } from "@/notifications/application/announce-event";
import { keyedRoomArgs, sealCreateRoomDraft } from "@/rooms/infrastructure/room-write-args";
import { readRoomKey, roomAccount } from "./room-expense-version";
import { currentSession, type Session } from "@/shared/backend/session";

export function captureRoomLink(roomId: string): string | null {
  const { pathname, search, hash } = window.location;
  if (roomPath(pathname) !== `/room/${roomId}`) return null;
  const invite = readRoomFragment(roomId, hash);
  if (hash.startsWith("#armj1_") && hash.includes("~")) {
    window.history.replaceState(window.history.state, "", pathname + search);
  }
  return roomInviteToken(roomId, invite ?? undefined);
}

export function getRoomJoinToken(roomId: string): string | null {
  const token = localJoinToken(roomId);
  const key = getRoomKeyBytes(roomId);
  return token && key ? roomLinkFragment(token, key) : null;
}

export async function createRoom(input: CreateRoomInput): Promise<RoomView> {
  const session = currentSession();
  await ensureSessionAccountKeys();
  session.assertCurrent();
  const { userId, selfDataKey } = roomAccount();
  const roomKey = generateSymmetricKeyBytes();
  return createRoomWith(input, async (roomId, joinToken) => {
    const ownerKeyCt = await sealRoomOwnerKey({ roomId, hostUserId: userId, roomKey, ownerKey: selfDataKey });
    const groupId = input.groupTarget.kind === "existing" ? input.groupTarget.groupId : null;
    const draft = await sealCreateRoomDraft(input, roomId, roomKey);
    const send = async () => {
      let groupRoomKey = null;
      if (groupId) {
        const { epoch, key } = await currentEpochKey(groupId);
        groupRoomKey = { epoch, ct: await sealRoomGroupKey({ roomId, groupId, epoch, roomKey, epochKey: key }) };
      }
      session.assertCurrent();
      rememberRoomKey(roomId, roomKey);
      const wire = await rpc("create_assignment_room",
        keyedRoomArgs(input, { roomId, joinToken, ownerKeyCt, groupRoomKey, draft }), decodeSealedRoomView);
      return openRoomView(roomId, wire, roomKey);
    };
    return groupId ? withCurrentEpoch(groupId, send) : send();
  });
}

export async function rotateRoomJoin(roomId: string): Promise<RoomView> {
  const session = currentSession();
  const roomKey = await readRoomKey(roomId, "host");
  session.assertCurrent();
  rememberRoomKey(roomId, roomKey);
  return rotateJoin(roomId);
}

function readCompletion(roomId: string) {
  return rpc("get_assignment_room_ledger_completion", {
    p_room_id: roomId, p_member_token: getRoomMemberToken(roomId) ?? undefined,
  }, decodeRoomLedgerCompletion);
}

export async function loadRoomCompletion(roomId: string): Promise<RoomCompletion> {
  const session = currentSession();
  const [wire, view] = await Promise.all([readCompletion(roomId), loadRoom(roomId)]);
  if (wire.roomId !== roomId || view.room.id !== roomId) throw new RequestError("invalid_wire");
  const { bill, participantIndexes } = await openRoomBill({
    roomId, key: await importAeadKey(await readRoomKey(roomId, view.role)), versionNo: wire.versionNo,
    lifecycle: wire.lifecycle, ct: fromPgBytea(wire.billCt),
  });
  session.assertCurrent();
  return { roomId, bill: withErasedParticipants({ bill, participantIndexes, roomParticipants: view.room.participants }), action: wire.action,
    selfParticipantIndex: participantIndexes.find(({ roomParticipantId }) => roomParticipantId === view.room.selfParticipantId)?.index ?? null };
}

export async function claimRoomGuest(roomId: string): Promise<MutationAck> {
  const session = currentSession();
  const memberToken = getRoomMemberToken(roomId);
  if (!memberToken) throw new RequestError("invalid_token");
  await ensureSessionAccountKeys();
  session.assertCurrent();
  const roomKey = await readRoomKey(roomId, "participant");
  await loadRoomCompletion(roomId);
  session.assertCurrent();
  const redeem = () => rpc("redeem_assignment_room_ledger_guest", {
    p_room_id: roomId, p_member_token: memberToken,
  }, decodeRoomLedgerGuestRedeem);
  const { ack, keyring } = await redeem().catch((error: unknown) => {
    if (!mayBeLostResponse(error)) throw error;
    return redeem();
  });
  if (!session.isCurrent()) return ack;
  if (keyring?.groupId === ack.groupId) {
    await adoptGroupKeyring(keyring, () => openRoomGuestKeyring({
      roomId, roomKey, groupId: keyring.groupId, epoch: keyring.currentEpoch, ct: fromPgBytea(keyring.sealedKeyring),
    }));
  }
  if (!session.isCurrent()) return ack;
  await loadGroupKeys();
  if (session.isCurrent()) {
    await Promise.all([
      readGroup(ack.groupId).catch((error: unknown) =>
        logSyncFailure("[assignment-room] the ledger could not be refreshed after claim:", error),
      ),
      loadRoom(roomId).catch((error: unknown) =>
        logSyncFailure("[assignment-room] the room could not be refreshed after claim:", error),
      ),
    ]);
    if (session.isCurrent()) notify(ack.eventId, { groupId: ack.groupId, kind: "guest_claimed" });
  }
  return ack;
}

async function replayFinalization(view: HostRoomView, session: Session): Promise<FinalizeRoomOutput> {
  const [wire] = await confirmAcknowledgedWrite(session, () => Promise.all([readCompletion(view.room.id), loadGroupKeys()]));
  if (wire.lifecycle === "deleted") throw new RequestError("expense_deleted");
  if (wire.action.kind !== "view_expense" || wire.action.expenseId !== view.room.id) throw new RequestError("not_a_member");
  const { groupId, expenseId } = wire.action;
  const first = await confirmAcknowledgedWrite(session, async () => {
    const ledger = await loadLedger(groupId);
    if (ledger.blockedAtSeq !== null) throw new RequestError("group_locked");
    const entry = ledger.state.expenses.get(expenseId);
    const recorded = entry?.versions[0];
    if (!recorded?.valid || recorded.versionNo !== 1 || entry?.v1AssignmentRoomId !== view.room.id) throw new RequestError("invalid_wire");
    return recorded;
  });
  forgetRoomJoinToken(view.room.id);
  return { room: view, ack: { groupId, expenseId, versionNo: 1, ledgerVersion: first.seq, eventId: null } };
}

export function readRoomFinalizationRoutes(roomId: string, expectedRevision: number): Promise<RoomFinalizationParticipant[]> {
  return rpc("get_room_finalization_participants", { p_room_id: roomId, p_expected_revision: expectedRevision },
    decodeRoomFinalizationParticipants);
}

export async function finalizeRoom(input: FinalizeRoomInput): Promise<FinalizeRoomOutput> {
  const session = currentSession();
  const { roomId } = input;
  await ensureSessionAccountKeys();
  session.assertCurrent();
  const view = await loadRoom(roomId);
  session.assertCurrent();
  if (view.role !== "host") throw new RequestError("room_host_required");
  if (view.room.status === "finalized") return replayFinalization(view, session);
  const target = view.groupTarget;
  const groupId = target.kind === "existing" ? target.groupId : crypto.randomUUID();
  const attempt = useRoomStore.getState().capture(roomId);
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
    session.assertCurrent();
    const ledger = target.kind === "existing" ? await loadLedger(groupId) : null;
    if (ledger && ledger.blockedAtSeq !== null) throw new RequestError("group_locked");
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
      throw new RequestError("fact_rejected", { cause: verdict.reason });
    }
    const epochs = Array.from({ length: epoch }, (_, i) => i + 1);
    const existingInviteeWraps = async () => {
      if (invitees.length === 0) return [];
      const identities = await identitiesFor(invitees);
      return (await Promise.all(invitees.map((id) => {
        const recipient = identities.get(id);
        if (recipient === undefined) throw new RequestError("recipient_has_no_keys");
        if (recipient === null) throw new RequestError("identity_changed");
        return wrapEpochsFor({ groupId, recipient, epochs });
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
    session.assertCurrent();
    const result = await rpc("finalize_assignment_room", {
      p_room_id: roomId, p_expected_revision: input.expectedRevision,
      p_ledger: { ...expenseVersionArgs(sealed, { clientId: roomId }), p_room_bill_ct: billCt },
      p_group_keyring: pending && { groupId, wraps: pending.wraps.filter(({ recipientId }) => recipientId === userId),
        creatorGeneration: generation, commitment: toPgBytea(pending.proof.commitment), signature: toPgBytea(pending.proof.signature) },
      p_invitee_wraps: inviteeWraps, p_guest_keyring: guestKeyring, p_bindings: plan.bindings,
      p_new_group_profile_ct: newGroup?.profileCt, p_new_group_room_key: newGroup?.roomKey,
    }, decodeFinalizeSealedRoomResult);
    session.assertCurrent();
    return confirmAcknowledgedWrite(session, async () => {
      const opened = await openRoomView(roomId, result.room, roomKey);
      if (opened.role !== "host" || result.ack.expenseId !== roomId || result.ack.versionNo !== 1) {
        throw new RequestError("invalid_wire");
      }
      if (pending && result.ack.groupId === groupId) await pending.commit();
      session.assertCurrent();
      if (result.ack.groupId !== groupId) {
        if (result.ack.eventId !== null) throw new RequestError("invalid_wire");
        return replayFinalization(opened, session);
      }
      await confirmExpenseVersion(sealed, { ...result.ack, expenseId: roomId, versionNo: 1 });
      return { room: opened, ack: result.ack };
    });
  };
  const result = target.kind === "existing" ? await withCurrentEpoch(groupId, send) : await send();
  session.assertCurrent();
  publishAssignmentRoom(result.room, attempt, session);
  forgetRoomJoinToken(roomId);
  await readGroup(result.ack.groupId).catch((error: unknown) =>
    logSyncFailure("[assignment-room] the ledger could not be refreshed after finalize:", error),
  );
  if (session.isCurrent()) notify(result.ack.eventId, { groupId: result.ack.groupId, kind: "expense_created" });
  return result;
}
