import type { ExpenseDetail } from "@/ledger/domain/expense-record";
import type { RoomCompletion, RoomView } from "@/rooms/domain/room";
import type { RoomCompletionState } from "@/shell/ui/room-page/use-room-completion";
import { itemizedBill } from "./bills";
import { closedRoom, ROOM_ID } from "./rooms";

const CAIO_INDEX = 1;
const { current } = itemizedBill;
const payers = [{ participantIndex: CAIO_INDEX, amountCents: current.totalCents }];

export const endedBill: ExpenseDetail = {
  ...itemizedBill,
  current: { ...current, payload: { ...current.payload, payers } },
  participants: itemizedBill.participants.map((participant) => ({
    ...participant,
    paidCents: participant.participantIndex === CAIO_INDEX ? current.totalCents : 0,
  })),
};

const completion: RoomCompletion = {
  roomId: ROOM_ID,
  selfParticipantIndex: 0,
  action: { kind: "view_expense", expenseId: endedBill.expense.id, groupId: endedBill.group.id },
  bill: {
    status: "active",
    versionNo: current.versionNo,
    title: current.title,
    occurredOn: current.occurredOn,
    items: current.payload.items,
    itemAssignments: current.payload.itemAssignments,
    participants: endedBill.participants.map(({ participantIndex, user, guest }) => ({
      participantIndex,
      displayName: user?.name ?? guest?.displayName ?? "",
      avatarUrl: null,
      isGuest: guest !== null,
      erased: false,
    })),
    shares: current.payload.shares,
    payers,
    totalCents: current.totalCents,
    serviceFeeBasisPoints: current.serviceFeeBasisPoints,
    fixedFeeCents: current.fixedFeeCents,
  },
};

export const endedCompletion: RoomCompletionState = {
  completion,
  error: null,
  pending: false,
  actionPending: false,
  retry: () => undefined,
  runAction: () => Promise.resolve(),
};

export const endedRoom: RoomView = {
  role: "participant",
  room: {
    ...closedRoom.room,
    status: "finalized",
    participants: closedRoom.room.participants
      .toSorted((a, b) => Number(b.id === "caio") - Number(a.id === "caio"))
      .map((participant, ordinal) => ({ ...participant, ordinal })),
  },
};
