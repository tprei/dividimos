import type { ReactElement } from "react";
import RoomLayout from "@/app/room/layout";
import type { RoomView } from "@/rooms/domain/room";
import { RoomGuide } from "@/rooms/ui/guide/room-guide";
import { RoomPageClient } from "@/shell/ui/room-page/room-page-client";
import { unitsCrowd, unitsPair, unitsPairGuest, unitsTable } from "../sample/breakfast";
import { busyRoom, closedRoom, newRoom, openSampleRoom, ROOM_ID } from "../sample/rooms";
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

export const screens: Screens = {
  filled: roomScreen(busyRoom),
  empty: roomScreen(newRoom),
  loading: { ...address, shell: "none", render: () => <RoomScreen /> },
  invite: { ...roomScreen(newRoom), search: "invite=1" },
  "units-pair": roomScreen(unitsPair),
  "units-pair-guest": roomScreen(unitsPairGuest),
  "units-table": roomScreen(unitsTable),
  "units-crowd": roomScreen(unitsCrowd),
  "guide-host": guideScreen(newRoom),
  "guide-participant": guideScreen(unitsPairGuest),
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
