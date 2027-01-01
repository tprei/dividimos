"use client";

import { useEffect, useState } from "react";
import { acceptedMembers } from "@/groups/domain/membership";
import { loadRoomGroup } from "@/rooms/application/load-room-group";
import type { RoomFinalizationParticipant, RoomView } from "@/rooms/domain/room";
import { joinedByRecording } from "@/rooms/domain/room-joiners";
import type { RoomDestination } from "@/rooms/ui/review/room-review";
import { logSyncFailure } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";

type HostView = Extract<RoomView, { role: "host" }>;

interface GroupReadResult {
  groupId: string;
  attempt: number;
  error: unknown;
}

const READING: RoomDestination = { status: "reading" };

export function useRoomDestination(
  view: HostView,
  routes: readonly RoomFinalizationParticipant[] | null,
): RoomDestination {
  const { groupTarget, room } = view;
  const groupId = groupTarget.kind === "existing" ? groupTarget.groupId : null;
  const snapshot = useAppStore((state) => (groupId === null ? null : (state.groups[groupId] ?? null)));
  const [attempt, setAttempt] = useState(0);
  const [lastRead, setLastRead] = useState<GroupReadResult | null>(null);

  useEffect(() => {
    if (groupId === null) return;
    let active = true;
    void loadRoomGroup(groupId).then(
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
    return { status: "read", place: groupTarget, joiningIds: joiningBeyond([]) };
  }
  if (snapshot?.group.kind === "dm") {
    return { status: "read", place: { kind: "group", snapshot }, joiningIds: [] };
  }
  if (lastRead?.groupId !== groupId) return READING;
  if (lastRead.error !== null || snapshot === null) {
    return {
      status: "failed",
      retrying: lastRead.attempt !== attempt,
      retry: () => setAttempt(attempt + 1),
    };
  }
  return {
    status: "read",
    place: { kind: "group", snapshot },
    joiningIds: joiningBeyond(acceptedMembers(snapshot.members).map(({ userId }) => userId)),
  };
}
