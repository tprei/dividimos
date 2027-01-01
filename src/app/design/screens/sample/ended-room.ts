import type { ExpenseDetail } from "@/ledger/domain/expense-record";
import type { GuestBills, RoomCompletion, RoomView } from "@/rooms/domain/room";
import type { RoomCompletionState } from "@/shell/ui/room-page/use-room-completion";
import { itemizedBill } from "./bills";
import { bia } from "./people";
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

function roomBillOf({ current: version, participants }: ExpenseDetail): RoomCompletion["bill"] {
  const { versionNo, title, occurredOn, payload, totalCents, serviceFeeBasisPoints, fixedFeeCents, discountCents } =
    version;
  return {
    status: "active",
    versionNo,
    title,
    occurredOn,
    items: payload.items,
    itemAssignments: payload.itemAssignments,
    participants: participants.map(({ participantIndex, user, guest }) => ({
      participantIndex,
      displayName: user?.name ?? guest?.displayName ?? "",
      avatarUrl: null,
      isGuest: guest !== null,
      erased: false,
    })),
    shares: payload.shares,
    payers: payload.payers,
    totalCents,
    serviceFeeBasisPoints,
    fixedFeeCents,
    discountCents,
  };
}

export function completionOf(bill: ExpenseDetail): RoomCompletionState {
  return {
    completion: {
      roomId: ROOM_ID,
      selfParticipantIndex: 0,
      action: { kind: "view_expense", expenseId: bill.expense.id, groupId: bill.group.id },
      guestBills: null,
      bill: roomBillOf(bill),
      seats: [],
    },
    error: null,
    pending: false,
    actionPending: false,
    retry: () => undefined,
    runAction: () => Promise.resolve(),
  };
}

/** The same bill on the phone of Léo, who came into the room without an account. */
export function guestCompletionOf(
  bill: ExpenseDetail,
  kind: "claim_guest" | "unavailable",
  guestBills?: GuestBills,
): RoomCompletionState {
  const recorded = roomBillOf(bill);
  const [first, ...others] = recorded.participants;
  return {
    ...completionOf(bill),
    completion: {
      roomId: ROOM_ID,
      selfParticipantIndex: first.participantIndex,
      action: { kind },
      guestBills: guestBills ?? null,
      bill: { ...recorded, participants: [{ ...first, displayName: "Léo Andrade", isGuest: true }, ...others] },
      seats: [{ roomParticipantId: bia.id, index: first.participantIndex }],
    },
  };
}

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
