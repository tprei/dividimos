import { changeRoom } from "@/rooms/application/change-room";
import type {
  RoomView,
  ClaimItemInput,
  AssignItemInput,
  SetClaimModeInput,
  ShareItemInput,
} from "@/rooms/domain/room";
import { readCredentials } from "@/rooms/infrastructure/room-credentials";
import { decodeSealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { rpc } from "@/shared/backend/rpc";

export function setRoomClaim(input: ClaimItemInput): Promise<RoomView> {
  return changeRoom(input.roomId, () =>
    rpc(
      "set_assignment_room_claim",
      {
        p_room_id: input.roomId,
        p_member_token: (readCredentials(input.roomId).memberToken ?? null) as string,
        p_item_id: input.itemId,
        p_participant_id: input.participantId,
        p_expected_item_revision: input.expectedItemRevision,
        p_ticks: input.ticks,
      },
      decodeSealedRoomView,
    ),
  );
}

export function setRoomItemClaims(input: AssignItemInput): Promise<RoomView> {
  return changeRoom(input.roomId, () =>
    rpc(
      "set_assignment_room_item_claims",
      {
        p_room_id: input.roomId,
        p_item_id: input.itemId,
        p_expected_item_revision: input.expectedItemRevision,
        p_claims: input.shares.map(({ participantId, ticks }) => ({ participantId, ticks })),
      },
      decodeSealedRoomView,
    ),
  );
}

export function setRoomShareMember(input: ShareItemInput): Promise<RoomView> {
  return changeRoom(input.roomId, () =>
    rpc(
      "set_assignment_room_share_member",
      {
        p_room_id: input.roomId,
        p_member_token: (readCredentials(input.roomId).memberToken ?? null) as string,
        p_item_id: input.itemId,
        p_participant_id: input.participantId,
        p_member: input.member,
      },
      decodeSealedRoomView,
    ),
  );
}

export function setRoomItemSplitMode(input: SetClaimModeInput): Promise<RoomView> {
  return changeRoom(input.roomId, () =>
    rpc(
      "set_assignment_room_item_split_mode",
      {
        p_room_id: input.roomId,
        p_item_id: input.itemId,
        p_expected_item_revision: input.expectedItemRevision,
        p_split_mode: input.splitMode,
      },
      decodeSealedRoomView,
    ),
  );
}
