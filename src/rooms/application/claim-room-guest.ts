import { readGroup } from "@/groups/application/read-group";
import { loadGroupKeys } from "@/keys/application/load-group-keys";
import { adoptGroupKeyring } from "@/keys/application/share-group-key";
import { unlockedAccount } from "@/keys/application/unlock-account";
import type { MutationAck } from "@/ledger/domain/mutation-ack";
import { notify } from "@/notifications/application/announce-event";
import { mayBeLostResponse, loadRoom } from "@/rooms/application/load-room";
import { loadRoomCompletion } from "@/rooms/application/load-room-completion";
import { readRoomKey } from "@/rooms/application/read-room-key";
import { getRoomMemberToken } from "@/rooms/infrastructure/room-credentials";
import { openRoomGuestKeyring } from "@/rooms/infrastructure/room-key";
import { decodeRoomLedgerGuestRedeem } from "@/rooms/infrastructure/room-wire";
import { rpc } from "@/shared/backend/rpc";
import { currentSession } from "@/shared/backend/session";
import { fromPgBytea } from "@/shared/kernel/bytes";
import { RequestError, logSyncFailure } from "@/shared/kernel/request-error";

export async function claimRoomGuest(roomId: string, shownAtSeq: number): Promise<MutationAck> {
  const session = currentSession();
  const memberToken = getRoomMemberToken(roomId);
  if (!memberToken) throw new RequestError("invalid_token");
  await unlockedAccount();
  session.assertCurrent();
  const roomKey = await readRoomKey(roomId, "participant");
  await loadRoomCompletion(roomId);
  session.assertCurrent();
  const redeem = () =>
    rpc(
      "redeem_assignment_room_ledger_guest",
      {
        p_room_id: roomId,
        p_member_token: memberToken,
        p_shown_at_seq: shownAtSeq,
      },
      decodeRoomLedgerGuestRedeem,
    );
  const { ack, keyring } = await redeem()
    .catch((error: unknown) => {
      if (!mayBeLostResponse(error)) throw error;
      return redeem();
    })
    .catch((error: unknown) => {
      if (!(error instanceof RequestError) || error.code !== "stale_version") throw error;
      throw new RequestError("refund_changed", { cause: error });
    });
  if (!session.isCurrent()) return ack;
  if (keyring?.groupId === ack.groupId) {
    await adoptGroupKeyring(keyring, () =>
      openRoomGuestKeyring({
        roomId,
        roomKey,
        groupId: keyring.groupId,
        epoch: keyring.currentEpoch,
        ct: fromPgBytea(keyring.sealedKeyring),
      }),
    );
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
