import { projectRoomBill } from "@/rooms/domain/room-bill";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { fromPgBytea, toPgBytea } from "@/shared/kernel/bytes";
import { openRoomBill, sealRoomBill } from "@/rooms/infrastructure/room-bill-format";
import { decodeWire, PgByteaHex } from "@/shared/kernel/wire";
import type { Person } from "@/people/domain/person";
import { rpc } from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
import type { RoomExpenseDispatch, RoomExpenseVersion } from "@/expenses/application/room-expense-version";
import { loadExpenseHistory } from "@/ledger/application/load-ledger";
import { readSealedGroupMetadata } from "@/groups/infrastructure/group-rpc";
import { readRoomKey } from "@/rooms/application/read-room-key";

export async function prepareRoomExpenseVersion({
  roomId,
  args,
  money,
  content,
  guestClaims,
  session,
}: RoomExpenseVersion): Promise<RoomExpenseDispatch> {
  const key = await importAeadKey(await readRoomKey(roomId, "host"));
  const { p_version_no: versionNo, p_lifecycle: lifecycle } = args;
  let original;
  let profiles: Person[] = [];
  if (lifecycle === "active") {
    const [initialCt, history, { members, formerMembers }] = await Promise.all([
      rpc("get_assignment_room_initial_bill", { p_room_id: roomId }, (value) => decodeWire(PgByteaHex, value)),
      loadExpenseHistory(args.p_expense_id),
      readSealedGroupMetadata(args.p_group_id),
    ]);
    const first = history.versions[0];
    if (
      !first?.signatureValid ||
      first.versionNo !== 1 ||
      first.money?.assignmentRoomId !== roomId ||
      first.groupId !== args.p_group_id
    ) {
      throw new RequestError("invalid_wire");
    }
    const projection = await openRoomBill({
      roomId,
      key,
      versionNo: 1,
      lifecycle: "active",
      ct: fromPgBytea(initialCt),
    });
    original = { money: first.money, projection, guestClaims };
    profiles = [...members.map(({ user }) => user), ...formerMembers];
  }
  const projection = projectRoomBill({ money, content, versionNo, lifecycle, profiles, original });
  const ct = await sealRoomBill({ ...projection, roomId, key });
  session.assertCurrent();
  return { p_room_id: roomId, p_version: args, p_room_bill_ct: toPgBytea(ct) };
}
