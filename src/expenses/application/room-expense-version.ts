import type { ExpenseContent, MoneyV1 } from "@/ledger/domain/facts";
import { rpc } from "@/shared/backend/rpc";
import {
  decodeExpenseAppendAck,
  type ExpenseAppendAck,
  type ExpenseVersionArgs,
} from "@/ledger/infrastructure/append-wire";
import { connection } from "@/shared/kernel/connection";
import { type Session } from "@/shared/backend/session";

export type RoomExpenseDispatch = {
  p_room_id: string;
  p_version: ExpenseVersionArgs;
  p_room_bill_ct: string;
};

export interface RoomExpenseVersion {
  roomId: string;
  args: ExpenseVersionArgs;
  money: MoneyV1;
  content: ExpenseContent;
  guestClaims: ReadonlyMap<string, string>;
  session: Session;
}

/** Seals the bill the room shows for a new version of its expense. Only the rooms context can open the room key. */
export const sealRoomExpenseVersion = connection<[version: RoomExpenseVersion], Promise<RoomExpenseDispatch>>(
  "sealRoomExpenseVersion",
);

export function dispatchRoomExpenseVersion(outer: RoomExpenseDispatch): Promise<ExpenseAppendAck> {
  return rpc("append_room_expense_version", outer, decodeExpenseAppendAck);
}
