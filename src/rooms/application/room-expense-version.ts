import { projectRoomBill } from "@/rooms/domain/room-bill";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { fromPgBytea, toPgBytea } from "@/shared/kernel/bytes";
import { openRoomBill, sealRoomBill } from "@/rooms/infrastructure/room-bill-format";
import { openRoomGroupKey, openRoomOwnerKey } from "@/rooms/infrastructure/room-key";
import { decodeLedgerRoomKey } from "@/rooms/infrastructure/room-key-wire";
import { decodeWire, PgByteaHex } from "@/shared/kernel/wire";
import { useKeyStore } from "@/keys/application/keys-store";
import type { AssignmentRoomView } from "@/rooms/domain/room";
import type { UserProfile } from "@/people/domain/person";
import { getAssignmentRoomKeyBytes, getAssignmentRoomMemberToken } from "./room-actions";
import { rpc } from "@/shared/backend/rpc";
import { getAuthGeneration } from "@/shared/backend/session";
import { LedgerError } from "@/shared/kernel/request-error";
import { epochKey } from "@/keys/application/load-group-keys";
import { ensureSessionAccountKeys } from "@/keys/application/unlock-account";
import type { RoomExpenseDispatch, RoomExpenseVersion } from "@/expenses/application/room-expense-version";
import { loadExpenseHistory } from "@/ledger/application/load-ledger";
import { readSealedGroupMetadata } from "@/groups/infrastructure/group-rpc";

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

export async function prepareRoomExpenseVersion(
  { roomId, args, money, content, auth }: RoomExpenseVersion,
): Promise<RoomExpenseDispatch> {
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
