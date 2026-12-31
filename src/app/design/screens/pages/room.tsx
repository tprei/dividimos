import type { ReactElement } from "react";
import RoomLayout from "@/app/room/layout";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { RoomView } from "@/rooms/domain/room";
import { RoomGuide } from "@/rooms/ui/guide/room-guide";
import { RoomJoin } from "@/rooms/ui/join/room-join";
import { RoomFinished } from "@/shell/ui/room-page/room-finished";
import { RoomPageClient } from "@/shell/ui/room-page/room-page-client";
import { unitsCrowd, unitsPair, unitsPairGuest, unitsTable } from "../sample/breakfast";
import type { ExpenseDetail } from "@/ledger/domain/expense-record";
import { discountedBill } from "../sample/bills";
import { completionOf, endedBill, endedRoom, guestCompletionOf } from "../sample/ended-room";
import { groupsState } from "../sample/groups";
import { answerGroupKey } from "../sample/keys";
import { marina } from "../sample/people";
import { busyRoom, closedRoom, deliveryRoom, newRoom, openSampleRoom, ROOM_ID } from "../sample/rooms";
import { roomOwed, roomSettled } from "../sample/truco-balances";
import type { RenderedScreen, Screens } from "../screen";

const address = { path: `/room/${ROOM_ID}`, params: { roomId: ROOM_ID } };

function RoomScreen(): ReactElement {
  return (
    <RoomLayout>
      <RoomPageClient roomId={ROOM_ID} />
    </RoomLayout>
  );
}

function roomScreen(view: RoomView): RenderedScreen {
  return { ...address, shell: "none", prepare: () => openSampleRoom(view), render: () => <RoomScreen /> };
}

function guideScreen(view: RoomView): RenderedScreen {
  return {
    ...roomScreen(view),
    render: () => (
      <>
        <RoomScreen />
        <RoomGuide role={view.role} open onClose={() => undefined} />
      </>
    ),
  };
}

function endedScreen(group: GroupSnapshot, bill: ExpenseDetail = endedBill): RenderedScreen {
  return {
    ...address,
    shell: "none",
    state: { ...groupsState(group), expenseDetails: { [bill.expense.id]: bill } },
    prepare: () => answerGroupKey(bill.group.id),
    render: () => (
      <RoomLayout>
        <RoomFinished
          view={endedRoom}
          finished={completionOf(bill)}
          pageError={null}
          justRecorded={false}
          onBack={() => undefined}
        />
      </RoomLayout>
    ),
  };
}

function guestEndedScreen(kind: "claim_guest" | "unavailable"): RenderedScreen {
  return {
    ...address,
    shell: "none",
    render: () => (
      <RoomLayout>
        <RoomFinished
          view={endedRoom}
          finished={guestCompletionOf(endedBill, kind)}
          pageError={null}
          justRecorded={false}
          onBack={undefined}
        />
      </RoomLayout>
    ),
  };
}

export const screens: Screens = {
  filled: roomScreen(busyRoom),
  empty: roomScreen(newRoom),
  loading: { ...address, shell: "none", render: () => <RoomScreen /> },
  invite: { ...roomScreen(newRoom), search: "invite=1" },
  "invite-expired": {
    ...roomScreen(newRoom),
    search: "invite=1",
    prepare: () => openSampleRoom(newRoom, null),
    answers: { set_assignment_room_number: { lifetimeSeconds: 0 } },
  },
  "joining-by-number": {
    ...address,
    shell: "none",
    signedOut: true,
    render: () => (
      <RoomLayout>
        <RoomJoin
          bill={{ title: newRoom.room.title, host: marina.name }}
          identity={{ status: "guest" }}
          onRetryIdentity={() => undefined}
          pending={false}
          onJoin={() => undefined}
          onBack={() => undefined}
        />
      </RoomLayout>
    ),
  },
  "units-pair": roomScreen(unitsPair),
  "units-pair-guest": roomScreen(unitsPairGuest),
  "units-table": roomScreen(unitsTable),
  "units-crowd": roomScreen(unitsCrowd),
  "guide-host": guideScreen(newRoom),
  "guide-participant": guideScreen(unitsPairGuest),
  discount: roomScreen(deliveryRoom),
  ended: endedScreen(roomOwed),
  "ended-settled": endedScreen(roomSettled),
  "ended-locked": { ...endedScreen(roomOwed), prepare: undefined },
  "ended-guest": guestEndedScreen("claim_guest"),
  "ended-tied": guestEndedScreen("unavailable"),
  "ended-discount": endedScreen(roomSettled, discountedBill),
  review: {
    ...roomScreen(closedRoom),
    answers: {
      get_room_finalization_participants: closedRoom.room.participants.map(({ id }) => ({
        roomParticipantId: id,
        userId: id,
      })),
    },
  },
};
