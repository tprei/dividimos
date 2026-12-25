import type { ReactElement } from "react";
import RoomLayout from "@/app/room/layout";
import type { RoomView } from "@/rooms/domain/room";
import { RoomPageClient } from "@/shell/ui/room-page/room-page-client";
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

export const screens: Screens = {
  filled: roomScreen(busyRoom),
  empty: roomScreen(newRoom),
  loading: { ...address, shell: "none", render: () => <RoomScreen /> },
  invite: { ...roomScreen(newRoom), search: "invite=1" },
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
