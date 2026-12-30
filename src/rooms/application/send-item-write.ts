import {
  moveRoomShareMember,
  setRoomClaim,
  setRoomItemClaims,
  setRoomItemSplitMode,
  setRoomShareMember,
} from "@/rooms/application/claim-item";
import { splitRoomLeftovers } from "@/rooms/application/divide-leftovers";
import type { ItemWrite } from "@/rooms/domain/item-edits";
import type { RoomView } from "@/rooms/domain/room";

export function sendItemWrite(roomId: string, itemId: string, write: ItemWrite): Promise<RoomView> {
  switch (write.kind) {
    case "member":
      return setRoomShareMember({ roomId, itemId, participantId: write.participantId, member: write.member });
    case "move":
      return moveRoomShareMember({
        roomId,
        fromItemId: itemId,
        toItemId: write.toItemId,
        participantId: write.participantId,
      });
    case "claim":
      return setRoomClaim({
        roomId,
        itemId,
        participantId: write.participantId,
        expectedItemRevision: write.revision,
        ticks: write.ticks,
      });
    case "claims":
      return setRoomItemClaims({ roomId, itemId, expectedItemRevision: write.revision, shares: write.shares });
    case "mode":
      return setRoomItemSplitMode({ roomId, itemId, expectedItemRevision: write.revision, splitMode: write.mode });
    case "leftovers":
      return splitRoomLeftovers({
        roomId,
        items: [{ itemId, expectedItemRevision: write.revision }],
        participantIds: write.participantIds,
      });
  }
}
