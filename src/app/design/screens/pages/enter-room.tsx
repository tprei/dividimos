import RoomLayout from "@/app/room/layout";
import { EnterRoomPage } from "@/shell/ui/enter-room/enter-room-page";
import type { RenderedScreen, Screens } from "../screen";

function enterScreen(typed: string, camera = true): RenderedScreen {
  return {
    path: "/sala",
    shell: "none",
    signedOut: true,
    prepare: () => {
      const devices = camera ? [{ kind: "videoinput" }] : [];
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: {
          enumerateDevices: () => Promise.resolve(devices),
          getUserMedia: () => Promise.withResolvers<MediaStream>().promise,
        },
      });
    },
    render: () => (
      <RoomLayout>
        <EnterRoomPage typed={typed} />
      </RoomLayout>
    ),
  };
}

export const screens: Screens = {
  filled: enterScreen("48"),
  empty: enterScreen(""),
  loading: enterScreen("4827"),
  wrong: { ...enterScreen("4827"), answers: { find_assignment_room_number: { inviteCt: null } } },
  "without-camera": enterScreen("", false),
};
