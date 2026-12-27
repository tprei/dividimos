import { connection } from "@/shared/kernel/connection";

export interface ExpenseRoomEntry {
  groupId: string;
  roomId: string;
}

export const enterExpenseRoom = connection<[entry: ExpenseRoomEntry], Promise<void>>("enterExpenseRoom");
