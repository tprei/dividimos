import { useKeyStore } from "@/keys/application/keys-store";
import { epochKey } from "@/keys/application/epoch-keys";
import { ensureSessionAccountKeys, settleAccountKeys } from "@/keys/application/unlock-account";
import type { UnlockedAccount } from "@/keys/infrastructure/key-storage";
import type { RoomView } from "@/rooms/domain/room";
import { getHostRoomKey, getRoomMemberToken, getRoomKeyBytes } from "@/rooms/infrastructure/room-credentials";
import { openRoomOwnerKey, openRoomGroupKey } from "@/rooms/infrastructure/room-key";
import { decodeLedgerRoomKey } from "@/rooms/infrastructure/room-key-wire";
import { rpc } from "@/shared/backend/rpc";
import { fromPgBytea } from "@/shared/kernel/bytes";
import { CryptoError } from "@/shared/kernel/crypto-error";
import { RequestError } from "@/shared/kernel/request-error";

export function roomAccount() {
  const account = useKeyStore.getState().account;
  if (!account) throw new RequestError("account_locked");
  return account;
}

export async function openOwnerWrap(input: {
  roomId: string;
  account: Pick<UnlockedAccount, "userId" | "selfDataKey">;
  ct: Uint8Array;
}): Promise<Uint8Array> {
  const { roomId, account, ct } = input;
  try {
    return await openRoomOwnerKey({ roomId, hostUserId: account.userId, ownerKey: account.selfDataKey, ct });
  } catch (cause) {
    if (cause instanceof CryptoError && cause.code === "decrypt_failed")
      throw new RequestError("room_key_replaced", { cause });
    throw cause;
  }
}

export async function readRoomKey(roomId: string, role: RoomView["role"]): Promise<Uint8Array> {
  if (role === "host") {
    const kept = getHostRoomKey(roomId);
    if (kept) return kept;
  } else if (getRoomMemberToken(roomId)) {
    const local = getRoomKeyBytes(roomId);
    if (local) return local;
  }
  const wrap = await rpc("get_assignment_room_key", { p_room_id: roomId }, decodeLedgerRoomKey);
  const ct = fromPgBytea(wrap.ct);
  if (wrap.kind === "owner") {
    if (!useKeyStore.getState().account) await ensureSessionAccountKeys();
    return openOwnerWrap({ roomId, account: roomAccount(), ct });
  }
  if (role === "host") throw new RequestError("room_host_required");
  await settleAccountKeys();
  const key = await epochKey(wrap.groupId, wrap.epoch);
  if (!key) throw new RequestError("group_locked");
  return openRoomGroupKey({ roomId, groupId: wrap.groupId, epoch: wrap.epoch, epochKey: key, ct });
}
