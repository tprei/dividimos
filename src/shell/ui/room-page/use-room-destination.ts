"use client";

import { useEffect, useState } from "react";
import { loadGroup } from "@/groups/application/load-group";
import { acceptedMembers } from "@/groups/domain/membership";
import type { RoomFinalizationParticipant, RoomView } from "@/rooms/domain/room";
import { joinedByRecording } from "@/rooms/domain/room-joiners";
import type { RoomDestinationSectionProps } from "@/rooms/ui/review/room-destination-section";
import { logSyncFailure, requestErrorMessage } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";

type HostView = Extract<RoomView, { role: "host" }>;

type RoomDestinationState =
  | { status: "shown"; shown: RoomDestinationSectionProps }
  | { status: "failed"; message: string; retrying: boolean; retry: () => void };

interface GroupReadResult {
  groupId: string;
  attempt: number;
  error: unknown;
}

const NOT_READ_YET: RoomDestinationState = {
  status: "shown",
  shown: { destination: { kind: "group", snapshot: null }, joining: [] },
};

export function useRoomDestination(
  view: HostView,
  routes: readonly RoomFinalizationParticipant[] | null,
): RoomDestinationState {
  const { groupTarget, room } = view;
  const groupId = groupTarget.kind === "existing" ? groupTarget.groupId : null;
  const snapshot = useAppStore((state) => (groupId === null ? null : state.groups[groupId] ?? null));
  const [attempt, setAttempt] = useState(0);
  const [lastRead, setLastRead] = useState<GroupReadResult | null>(null);

  useEffect(() => {
    if (groupId === null) return;
    let active = true;
    void loadGroup(groupId).then(
      () => {
        if (active) setLastRead({ groupId, attempt, error: null });
      },
      (error: unknown) => {
        logSyncFailure("[assignment-room] the group could not be read for the review:", error);
        if (active) setLastRead({ groupId, attempt, error: error ?? new Error("group read failed") });
      },
    );
    return () => {
      active = false;
    };
  }, [groupId, attempt]);

  const joiningBeyond = (acceptedIds: string[]) =>
    routes === null ? [] : joinedByRecording({ room, routes, acceptedIds });

  if (groupTarget.kind === "new") {
    return { status: "shown", shown: { destination: groupTarget, joining: joiningBeyond([]) } };
  }
  if (lastRead?.groupId !== groupId) return NOT_READ_YET;
  if (lastRead.error !== null || snapshot === null) {
    return {
      status: "failed",
      message: requestErrorMessage(lastRead.error),
      retrying: lastRead.attempt !== attempt,
      retry: () => setAttempt(attempt + 1),
    };
  }
  return {
    status: "shown",
    shown: {
      destination: { kind: "group", snapshot },
      joining: snapshot.group.kind === "dm"
        ? []
        : joiningBeyond(acceptedMembers(snapshot.members).map(({ userId }) => userId)),
    },
  };
}
