import { loadRoom, openRoomWire, publishRoomChange } from "@/rooms/application/load-room";
import { useRoomStore } from "@/rooms/application/room-store";
import type { RoomView } from "@/rooms/domain/room";
import { decodeSealedRoomView, type SealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { type FunctionArgs, rpc } from "@/shared/backend/rpc";
import { withinDeadline } from "@/shared/backend/write-deadline";
import { RequestError, type RequestErrorCode } from "@/shared/kernel/request-error";

type RoomChange =
  | "set_assignment_room_claim"
  | "set_assignment_room_item_claims"
  | "set_assignment_room_share_member"
  | "move_assignment_room_share_member"
  | "set_assignment_room_item_split_mode"
  | "close_assignment_room"
  | "cancel_assignment_room"
  | "split_assignment_room_leftovers"
  | "set_assignment_room_participant_done"
  | "remove_assignment_room_participant"
  | "rotate_assignment_room_join";

const OUTDATED: ReadonlySet<RequestErrorCode> = new Set(["stale_version", "item_unavailable", "invalid_operation"]);

type NoOtherKeys<Args, Known> = Args & Record<Exclude<keyof Args, keyof Known>, never>;

export async function changeRoom<Fn extends RoomChange, Args extends FunctionArgs<Fn>>(
  roomId: string,
  name: Fn,
  args: () => NoOtherKeys<Args, FunctionArgs<Fn>>,
): Promise<RoomView> {
  const { epoch } = useRoomStore.getState();
  try {
    const wire = await withinDeadline(rpc<SealedRoomView, Fn>(name, args(), decodeSealedRoomView));
    const view = await openRoomWire(roomId, wire);
    publishRoomChange(view, epoch);
    return view;
  } catch (error) {
    if (error instanceof RequestError && OUTDATED.has(error.code)) {
      await withinDeadline(loadRoom(roomId)).catch(() => undefined);
    }
    throw error;
  }
}
