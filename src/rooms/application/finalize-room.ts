import { loadLedger } from "@/ledger/application/load-ledger";
import { confirmAcknowledgedWrite } from "@/ledger/application/append-fact";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { ensureSessionAccountKeys } from "@/keys/application/unlock-account";
import { identitiesFor } from "@/keys/application/trusted-keys";
import { newGroupKeyring, withCurrentEpoch } from "@/keys/application/rotate-group-key";
import { loadGroupKeys, currentEpochKey } from "@/keys/application/load-group-keys";
import { wrapEpochsFor } from "@/keys/application/wrap-epochs";
import { storedEpochsForUse } from "@/keys/application/epoch-keys";
import { readGroup } from "@/groups/application/read-group";
import { sealCreationProfile } from "@/groups/application/group-profile";
import { confirmExpenseVersion } from "@/expenses/application/append-expense";
import type { ExpensePayload } from "@/ledger/domain/expense-record";
import { emptyGroupLedgerState, applyFacts } from "@/ledger/domain/fold";
import { guestsOf } from "@/ledger/domain/ledger-views";
import type { DecryptedExpenseVersion } from "@/ledger/domain/facts";
import { checkNewExpenseVersion } from "@/ledger/domain/new-fact-rules";
import { encodeMoneyV1 } from "@/ledger/domain/fact-codec";
import type { MutationAck } from "@/ledger/domain/mutation-ack";
import { notify } from "@/notifications/application/announce-event";
import { sealExpenseVersion } from "@/ledger/infrastructure/fact-envelope";
import { expenseVersionArgs } from "@/ledger/infrastructure/append-wire";
import type { RoomRevisionInput } from "@/rooms/application/close-room";
import { useRoomStore } from "@/rooms/application/room-store";
import { readRoomKey, roomAccount } from "@/rooms/application/read-room-key";
import { readCompletion } from "@/rooms/application/load-room-completion";
import { loadRoom, openRoomView, publishRoom } from "@/rooms/application/load-room";
import type { RoomFinalizationParticipant, RoomView } from "@/rooms/domain/room";
import { RequestError, logSyncFailure } from "@/shared/kernel/request-error";
import { toPgBytea } from "@/shared/kernel/bytes";
import { type Session, currentSession } from "@/shared/backend/session";
import { rpc } from "@/shared/backend/rpc";
import { withinDeadline } from "@/shared/backend/write-deadline";
import { decodeFinalizeSealedRoomResult } from "@/rooms/infrastructure/sealed-room-wire";
import { decodeRoomFinalizationParticipants } from "@/rooms/infrastructure/room-wire";
import { sealRoomGroupKey, roomGuestKeyringAad, sealRoomGuestKeyring } from "@/rooms/infrastructure/room-key";
import { forgetRoomJoinToken } from "@/rooms/infrastructure/room-credentials";
import { sealRoomBill } from "@/rooms/infrastructure/room-bill-format";
import { type HostRoomView, planRoomFinalize } from "@/rooms/domain/room-bill";

export interface FinalizeRoomInput extends RoomRevisionInput {
  payload: ExpensePayload;
  /** People of the room the host tied to a guest of the group, and whether that guest already had an account. */
  knownGuests?: ReadonlyMap<string, { id: string; displayName: string; claimed: boolean }>;
}

export interface FinalizeRoomOutput {
  room: RoomView;
  ack: MutationAck;
}

async function replayFinalization(view: HostRoomView, session: Session): Promise<FinalizeRoomOutput> {
  const [wire] = await confirmAcknowledgedWrite(session, () =>
    Promise.all([readCompletion(view.room.id), loadGroupKeys()]),
  );
  if (wire.lifecycle === "deleted") throw new RequestError("expense_deleted");
  if (wire.action.kind !== "view_expense" || wire.action.expenseId !== view.room.id)
    throw new RequestError("not_a_member");
  const { groupId, expenseId } = wire.action;
  const first = await confirmAcknowledgedWrite(session, async () => {
    const ledger = await loadLedger(groupId);
    if (ledger.blockedAtSeq !== null) throw new RequestError("group_locked");
    const entry = ledger.state.expenses.get(expenseId);
    const recorded = entry?.versions[0];
    if (!recorded?.valid || recorded.versionNo !== 1 || entry?.v1AssignmentRoomId !== view.room.id)
      throw new RequestError("invalid_wire");
    return recorded;
  });
  forgetRoomJoinToken(view.room.id);
  return { room: view, ack: { groupId, expenseId, versionNo: 1, ledgerVersion: first.seq, eventId: null } };
}

export function readRoomFinalizationRoutes(
  roomId: string,
  expectedRevision: number,
): Promise<RoomFinalizationParticipant[]> {
  return withinDeadline(
    rpc(
      "get_room_finalization_participants",
      { p_room_id: roomId, p_expected_revision: expectedRevision },
      decodeRoomFinalizationParticipants,
    ),
  );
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
    target.kind === "existing" ? loadGroupKeys() : undefined,
  ]);
  const billKey = await importAeadKey(roomKey);
  const { userId, generation, signingKey } = roomAccount();
  const send = async () => {
    session.assertCurrent();
    const ledger = target.kind === "existing" ? await loadLedger(groupId) : null;
    if (ledger && ledger.blockedAtSeq !== null) throw new RequestError("group_locked");
    const state = ledger?.state ?? emptyGroupLedgerState(groupId);
    const isRecorded = state.expenses.get(roomId)?.v1AssignmentRoomId === roomId;
    const hasNewAccount = [...(input.knownGuests?.values() ?? [])].some(
      ({ id, claimed }) => state.guestClaims.has(id) !== claimed,
    );
    if (hasNewAccount && !isRecorded) throw new RequestError("guest_already_claimed");
    const plan = planRoomFinalize(view, routes, input.payload.payers, {
      known: input.knownGuests,
      groupGuests: guestsOf(state),
    });
    const billCt = toPgBytea(
      await sealRoomBill({ roomId, key: billKey, bill: plan.bill, participantIndexes: plan.participantIndexes }),
    );
    const { money, content } = plan;
    const participantUserIds = money.participants.flatMap((p) => (p.kind === "user" ? [p.userId] : [])).sort();
    const guestIds = money.participants.flatMap((p) => (p.kind === "guest" ? [p.guestId] : [])).sort();
    const joiners = participantUserIds.filter((id) => id !== userId && state.members.get(id) !== "accepted");
    const invitees = joiners.filter((id) => state.members.get(id) !== "invited");
    const pending = target.kind === "new" ? await newGroupKeyring({ groupId, memberIds: invitees }) : null;
    const { epoch, key } = pending ? { epoch: 1, key: await pending.encryptionKey() } : await currentEpochKey(groupId);
    const newGroup =
      target.kind === "new"
        ? {
            profileCt: toPgBytea(await sealCreationProfile({ groupId, key, name: target.name })),
            roomKey: {
              epoch,
              ct: toPgBytea(await sealRoomGroupKey({ roomId, groupId, epoch, roomKey, epochKey: key })),
            },
          }
        : null;
    const createdAt = new Date().toISOString();
    const newMembers = ledger ? joiners : [userId, ...joiners];
    const preflight = applyFacts(
      state,
      newMembers.map((id, index) => ({
        kind: "membership",
        seq: state.lastSeq + index + 1,
        groupId,
        userId: id,
        change: "accepted",
        createdAt,
      })),
    );
    const candidate: DecryptedExpenseVersion = {
      kind: "expense_version",
      seq: preflight.lastSeq + 1,
      groupId,
      expenseId: roomId,
      versionNo: 1,
      authorId: userId,
      authorGeneration: generation,
      epoch,
      schemaVersion: 1,
      lifecycle: "active",
      participantUserIds,
      guestIds,
      createdAt,
      money,
      moneyJson: encodeMoneyV1(money),
      signatureValid: true,
    };
    const verdict = checkNewExpenseVersion(preflight, candidate);
    if (!verdict.ok && !isRecorded) {
      throw new RequestError("fact_rejected", { cause: verdict.reason });
    }
    const epochs = Array.from({ length: epoch }, (_, i) => i + 1);
    const existingInviteeWraps = async () => {
      if (invitees.length === 0) return [];
      const identities = await identitiesFor(invitees);
      return (
        await Promise.all(
          invitees.map((id) => {
            const recipient = identities.get(id);
            if (recipient === undefined) throw new RequestError("recipient_has_no_keys");
            if (recipient === null) throw new RequestError("identity_changed");
            return wrapEpochsFor({ groupId, recipient, epochs });
          }),
        )
      ).flat();
    };
    const [inviteeWraps, guestKeyring] = await Promise.all([
      pending ? pending.wraps.filter(({ recipientId }) => recipientId !== userId) : existingInviteeWraps(),
      guestIds.length === 0
        ? null
        : (async () => {
            const ct = pending
              ? await pending.sealKeyring({ key: billKey, aad: roomGuestKeyringAad(roomId, groupId, epoch) })
              : await sealRoomGuestKeyring({
                  roomId,
                  roomKey,
                  groupId,
                  epochs: await storedEpochsForUse(groupId, epochs),
                });
            return { epoch, ct: toPgBytea(ct) };
          })(),
    ]);
    const sealed = await sealExpenseVersion({
      metadata: candidate,
      money,
      content,
      epochKey: key,
      signingKey,
      prevHash: new Uint8Array(32),
    });
    session.assertCurrent();
    const result = await rpc(
      "finalize_assignment_room",
      {
        p_room_id: roomId,
        p_expected_revision: input.expectedRevision,
        p_ledger: { ...expenseVersionArgs(sealed, { clientId: roomId }), p_room_bill_ct: billCt },
        p_group_keyring: pending && {
          groupId,
          wraps: pending.wraps.filter(({ recipientId }) => recipientId === userId),
          creatorGeneration: generation,
          commitment: toPgBytea(pending.proof.commitment),
          signature: toPgBytea(pending.proof.signature),
        },
        p_invitee_wraps: inviteeWraps,
        p_guest_keyring: guestKeyring,
        p_bindings: plan.bindings,
        p_new_group_profile_ct: newGroup?.profileCt,
        p_new_group_room_key: newGroup?.roomKey,
      },
      decodeFinalizeSealedRoomResult,
    );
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
  publishRoom(result.room, attempt, session);
  forgetRoomJoinToken(roomId);
  await readGroup(result.ack.groupId).catch((error: unknown) =>
    logSyncFailure("[assignment-room] the ledger could not be refreshed after finalize:", error),
  );
  if (session.isCurrent()) notify(result.ack.eventId, { groupId: result.ack.groupId, kind: "expense_created" });
  return result;
}
