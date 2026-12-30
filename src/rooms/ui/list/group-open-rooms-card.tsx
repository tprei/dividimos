"use client";

import { useMemo, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { displayNames, type PersonRef } from "@/people/domain/display-name";
import type { OpenRoom } from "@/rooms/domain/room";
import { ProtectedRoomSummary } from "@/rooms/ui/join/protected-room-summary";
import { haptics } from "@/shared/device/haptics";
import { fadeUp } from "@/shared/ui/animations";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";
import { SectionHeading } from "@/shared/ui/section-heading";
import { claimerPersonId, RoomRow, RoomToMark } from "./open-room-entry";
import { useShowAllRooms } from "./use-show-all-rooms";

interface OpenRoomsCardProps {
  rooms: OpenRoom[];
  viewerId: string;
  pendingRoomId: string | null;
  onOpenRoom: (room: OpenRoom) => void;
}

function actionFor(room: OpenRoom, viewerId: string): "mark" | "view" {
  return room.joined || room.host.id === viewerId ? "view" : "mark";
}

function peopleIn(rooms: readonly OpenRoom[]): PersonRef[] {
  return rooms.flatMap((room): PersonRef[] => [
    room.host,
    ...(room.locked ? [] : room.claimers).map((claimer) => ({
      id: claimerPersonId(claimer),
      name: claimer.name,
      isGuest: claimer.userId === null,
    })),
  ]);
}

export function OpenRoomsCard({ rooms, viewerId, pendingRoomId, onOpenRoom }: OpenRoomsCardProps) {
  const [roomsAtTap, setRoomsAtTap] = useState(rooms);
  const shown = pendingRoomId === null ? rooms : roomsAtTap;
  const toMark = shown.find((room) => !room.locked && actionFor(room, viewerId) === "mark");
  const ordered = toMark ? [toMark, ...shown.filter((room) => room !== toMark)] : shown;
  const { listRef, visibleRooms, hasHidden, showAll } = useShowAllRooms(ordered);
  const reducedMotion = useReducedMotion();
  const names = useMemo(() => displayNames(peopleIn(shown), { style: "short", viewerId }), [shown, viewerId]);

  if (shown.length === 0) return null;

  return (
    <motion.section
      aria-label="Salas abertas"
      variants={fadeUp()}
      initial={reducedMotion ? false : "hidden"}
      animate="visible"
      className="mt-5"
    >
      {shown.length > 1 && <SectionHeading title="Salas abertas" count={shown.length} />}
      <div
        ref={listRef}
        className={cn(
          "divide-y divide-border overflow-hidden rounded-2xl border bg-card *:outline-none *:focus-visible:ring-3 *:focus-visible:ring-ring *:focus-visible:ring-inset",
          toMark ? "border-primary/40" : "border-border",
        )}
      >
        {visibleRooms.map((room) => {
          if (room.locked) {
            return (
              <div key={room.id} className="p-1">
                <ProtectedRoomSummary
                  room={room}
                  hostLabel={names.get(room.host.id) ?? room.host.name}
                  hostIsViewer={room.host.id === viewerId}
                />
              </div>
            );
          }
          const entry = {
            room,
            names,
            pending: pendingRoomId === room.id,
            disabled: pendingRoomId !== null,
            onOpen: () => {
              setRoomsAtTap(rooms);
              onOpenRoom(room);
            },
          };
          return room === toMark ? (
            <RoomToMark key={room.id} {...entry} />
          ) : (
            <RoomRow key={room.id} {...entry} action={actionFor(room, viewerId)} />
          );
        })}
        {hasHidden && (
          <Button
            variant="ghost"
            size="sm"
            className="w-full rounded-none text-xs font-semibold text-muted-foreground"
            onClick={() => {
              haptics.selectionChanged();
              showAll();
            }}
          >
            Ver todas ({shown.length})
          </Button>
        )}
      </div>
    </motion.section>
  );
}
