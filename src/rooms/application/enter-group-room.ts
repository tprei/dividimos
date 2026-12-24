import { toPgBytea } from "@/shared/kernel/bytes";
import { currentSession } from "@/shared/backend/session";
import { rpc } from "@/shared/backend/rpc";
import { decodeSealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import {
  readCredentials,
  forgetRoomMemberToken,
  randomUuid,
  randomToken,
  writeCredentials,
} from "@/rooms/infrastructure/room-credentials";
import { readRoomKey } from "@/rooms/application/read-room-key";
import { openRoomWire, openRoomView, mayBeLostResponse } from "@/rooms/application/load-room";
import { getRoomJoinAccount, sealPerson, accountPerson } from "@/rooms/application/join-room";
import { loadGroup } from "@/groups/application/load-group";
import { RequestError, type RequestErrorCode } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";

export interface EnterGroupRoomInput {
  groupId: string;
  roomId: string;
}

const ENTER_REFRESH_GROUP_CODES: Partial<Record<RequestErrorCode, true>> = {
  invalid_token: true,
  not_a_member: true,
  room_closed: true,
  room_cancelled: true,
  room_not_found: true,
};

export async function enterGroupRoom(
  input: EnterGroupRoomInput
): Promise<void> {
  const session = currentSession();
  const markJoined = () => {
    if (!session.isCurrent()) return;
    useAppStore
      .getState()
      .markOpenAssignmentRoomJoined(input.groupId, input.roomId);
  };
  const existingMemberToken = readCredentials(input.roomId).memberToken;
  if (existingMemberToken) {
    try {
      const wire = await rpc(
        "refresh_assignment_room_member",
        { p_room_id: input.roomId, p_member_token: existingMemberToken },
        decodeSealedRoomView
      );
      await openRoomWire(input.roomId, wire);
      markJoined();
      return;
    } catch (error) {
      session.assertCurrent();
      if (!(error instanceof RequestError && error.code === "invalid_token")) {
        throw error;
      }
      forgetRoomMemberToken(input.roomId);
    }
  }
  if ((await getRoomJoinAccount()) === null) throw new RequestError("unauthenticated");
  const roomKey = await readRoomKey(input.roomId, "participant");
  const participantId = randomUuid();
  const memberToken = randomToken("armm1");
  const personCt = await sealPerson(input.roomId, participantId, roomKey, await accountPerson());
  writeCredentials(input.roomId, {
    ...readCredentials(input.roomId),
    memberToken,
  });
  try {
    const wire = await rpc(
      "enter_group_assignment_room",
      {
        p_room_id: input.roomId,
        p_member_token: memberToken,
        p_participant_id: participantId,
        p_person_ct: toPgBytea(personCt),
      },
      decodeSealedRoomView
    );
    session.assertCurrent();
    await openRoomView(input.roomId, wire, roomKey);
    writeCredentials(input.roomId, {
      ...readCredentials(input.roomId),
      memberToken,
    });
    markJoined();
  } catch (error) {
    session.assertCurrent();
    if (
      error instanceof RequestError &&
      ENTER_REFRESH_GROUP_CODES[error.code] === true
    ) {
      if (error.code === "invalid_token" && session.isCurrent()) {
        useAppStore
          .getState()
          .setAssignmentRoomAccess([{ roomId: input.roomId, access: "removed" }]);
      }
      void loadGroup(input.groupId).catch(() => undefined);
    }
    if (mayBeLostResponse(error)) {
      const recovered = await rpc(
        "refresh_assignment_room_member",
        { p_room_id: input.roomId, p_member_token: memberToken },
        decodeSealedRoomView
      ).catch(() => null);
      session.assertCurrent();
      if (recovered !== null) {
        await openRoomView(input.roomId, recovered, roomKey);
        writeCredentials(input.roomId, {
          ...readCredentials(input.roomId),
          memberToken,
        });
        markJoined();
        return;
      }
      throw error;
    }
    forgetRoomMemberToken(input.roomId);
    throw error;
  }
}
