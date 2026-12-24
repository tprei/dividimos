import type { ContentV1, MoneyV1 } from "@/lib/ledger/facts/types";
import { rpc } from "@/lib/sync/client";
import { decodeExpenseAppendAck, type ExpenseAppendAck, type ExpenseVersionArgs } from "@/lib/sync/ledger-append-args";
import { connection } from "@/shared/kernel/connection";

export type RoomExpenseDispatch = {
  p_room_id: string;
  p_version: ExpenseVersionArgs;
  p_room_bill_ct: string;
};

export interface RoomExpenseVersion {
  roomId: string;
  args: ExpenseVersionArgs;
  money: MoneyV1;
  content: ContentV1;
  auth: number;
}

/** Seals the bill the room shows for a new version of its expense. Only the rooms context can open the room key. */
export const sealRoomExpenseVersion = connection<[version: RoomExpenseVersion], Promise<RoomExpenseDispatch>>(
  "sealRoomExpenseVersion",
);

export function dispatchRoomExpenseVersion(outer: RoomExpenseDispatch): Promise<ExpenseAppendAck> {
  return rpc("append_room_expense_version", outer, decodeExpenseAppendAck);
}
