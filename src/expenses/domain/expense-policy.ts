import type { ExpenseDetail } from "@/ledger/domain/expense-record";

type UserId = string | null | undefined;
type LinkedRoom = { hostUserId: string } | undefined;

/** An expense that came from a room can only be changed by the person who opened the room. */
export function canManageExpense(room: LinkedRoom, meId: UserId): boolean {
  return room === undefined || room.hostUserId === meId;
}

export function canRestoreExpense(
  detail: Pick<ExpenseDetail, "expense" | "current">,
  room: LinkedRoom,
  meId: UserId,
): boolean {
  if (!canManageExpense(room, meId)) return false;
  return (
    detail.expense.creatorId === meId ||
    detail.current.payload.participants.some(
      (participant) => participant.kind === "user" && participant.userId === meId,
    )
  );
}
