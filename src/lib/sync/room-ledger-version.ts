import { projectRoomBill } from "@/lib/assignment-room-bill";
import { importAeadKey } from "@/lib/e2ee/aead";
import { fromPgBytea, toPgBytea } from "@/lib/e2ee/bytes";
import { openRoomBill, sealRoomBill } from "@/lib/e2ee/room-bill";
import { openRoomGroupKey, openRoomOwnerKey } from "@/lib/e2ee/room-key";
import { decodeLedgerRoomKey } from "@/rooms/infrastructure/room-key-wire";
import type { ContentV1, MoneyV1 } from "@/lib/ledger/facts/types";
import { decodeWire, PgByteaHex } from "@/lib/wire";
import { useKeyStore } from "@/stores/key-store";
import type { AssignmentRoomView } from "@/types/assignment-room";
import type { UserProfile } from "@/people/domain/person";
import { getAssignmentRoomKeyBytes, getAssignmentRoomMemberToken } from "./assignment-rooms";
import { rpc } from "./client";
import { getAuthGeneration } from "@/shared/backend/session";
import { LedgerError } from "./errors";
import { epochKey } from "./keyring";
import { ensureSessionAccountKeys } from "./keys";
import { decodeExpenseAppendAck, type ExpenseAppendAck, type ExpenseVersionArgs } from "./ledger-append-args";
import { loadExpenseHistory } from "./ledger-read";
import { readSealedGroupMetadata } from "./sealed-chat-read";

export function roomAccount() {
  const account = useKeyStore.getState().account;
  if (!account) throw new LedgerError("account_locked");
  return account;
}

export async function readRoomKey(roomId: string, role: AssignmentRoomView["role"]): Promise<Uint8Array> {
  if (role === "participant" && getAssignmentRoomMemberToken(roomId)) {
    const local = getAssignmentRoomKeyBytes(roomId);
    if (local) return local;
  }
  const wrap = await rpc("get_assignment_room_key", { p_room_id: roomId }, decodeLedgerRoomKey);
  const ct = fromPgBytea(wrap.ct);
  if (wrap.kind === "owner") {
    if (!useKeyStore.getState().account) await ensureSessionAccountKeys();
    const { userId, selfDataKey } = roomAccount();
    return openRoomOwnerKey({ roomId, hostUserId: userId, ownerKey: selfDataKey, ct });
  }
  if (role === "host") throw new LedgerError("room_host_required");
  const key = await epochKey(wrap.groupId, wrap.epoch);
  if (!key) throw new LedgerError("group_locked");
  return openRoomGroupKey({ roomId, groupId: wrap.groupId, epoch: wrap.epoch, epochKey: key, ct });
}

export type RoomExpenseDispatch = {
  p_room_id: string;
  p_version: ExpenseVersionArgs;
  p_room_bill_ct: string;
};

export async function prepareRoomExpenseVersion({ roomId, args, money, content, auth }: {
  roomId: string; args: ExpenseVersionArgs; money: MoneyV1; content: ContentV1; auth: number;
}): Promise<RoomExpenseDispatch> {
  const key = await importAeadKey(await readRoomKey(roomId, "host"));
  const { p_version_no: versionNo, p_lifecycle: lifecycle } = args;
  let original;
  let profiles: UserProfile[] = [];
  if (lifecycle === "active") {
    const [initialCt, history, { members, formerMembers }] = await Promise.all([
      rpc("get_assignment_room_initial_bill", { p_room_id: roomId }, (value) => decodeWire(PgByteaHex, value)),
      loadExpenseHistory(args.p_expense_id),
      readSealedGroupMetadata(args.p_group_id),
    ]);
    const first = history.versions[0];
    if (!first?.signatureValid || first.versionNo !== 1 || first.money?.assignmentRoomId !== roomId || first.groupId !== args.p_group_id) {
      throw new LedgerError("invalid_wire");
    }
    const projection = await openRoomBill({ roomId, key, versionNo: 1, lifecycle: "active", ct: fromPgBytea(initialCt) });
    original = { money: first.money, projection };
    profiles = [...members.map(({ user }) => user), ...formerMembers];
  }
  const projection = projectRoomBill({ money, content, versionNo, lifecycle, profiles, original });
  const ct = await sealRoomBill({ ...projection, roomId, key });
  if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
  return { p_room_id: roomId, p_version: args, p_room_bill_ct: toPgBytea(ct) };
}

export function dispatchRoomExpenseVersion(outer: RoomExpenseDispatch): Promise<ExpenseAppendAck> {
  return rpc("append_room_expense_version", outer, decodeExpenseAppendAck);
}
