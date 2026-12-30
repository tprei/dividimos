"use client";

import { motion, useReducedMotion } from "framer-motion";
import { ChevronRight, ListChecks } from "lucide-react";
import { ClaimerAvatars, itemsWithOwnerText } from "@/rooms/ui/board/claimer-avatars";
import { ProtectedRoomSummary } from "@/rooms/ui/join/protected-room-summary";
import { BrandMark } from "@/shared/ui/brand-mark";
import { Money } from "@/shared/ui/money";
import { SectionHeading } from "@/shared/ui/section-heading";
import { Button } from "@/shared/ui/button";
import { Chip } from "@/shared/ui/chip";
import { ListRow, type ListRowProps } from "@/shared/ui/list-row";
import { SectionCard } from "@/shared/ui/section-card";
import { haptics } from "@/shared/device/haptics";
import { fadeUp } from "@/shared/ui/animations";
import { useShowAllRooms } from "./use-show-all-rooms";
import type { OpenRoom, HomeRoomCardItem } from "@/rooms/domain/room";

interface HomeOpenRoomsCardProps {
  rooms: HomeRoomCardItem[];
  pendingRoomId: string | null;
  onOpen: (room: OpenRoom) => void;
}

function HomeRoomRow({
  item,
  pending,
  disabled,
  onOpen,
}: {
  item: HomeRoomCardItem;
  pending: boolean;
  disabled: boolean;
  onOpen: (room: OpenRoom) => void;
}) {
  const { room, hostLabel, placeLabel } = item;
  if (room.locked) {
    return (
      <ProtectedRoomSummary
        room={room}
        hostLabel={hostLabel}
        hostIsViewer={item.kind === "hosted"}
        context={<span className="min-w-0 wrap-anywhere">{placeLabel}</span>}
      />
    );
  }

  const inReview = item.kind === "hosted" && room.status === "closed";
  const navigation: ListRowProps =
    item.kind === "hosted"
      ? { title: room.title, href: `/room/${room.id}` }
      : {
          title: room.title,
          disabled,
          onClick: () => {
            haptics.tap();
            onOpen(item.room);
          },
        };

  return (
    <ListRow
      {...navigation}
      subtitle={`${hostLabel} abriu em ${placeLabel}`}
      className="py-3"
      leading={
        <span className="flex size-10 items-center justify-center rounded-xl bg-muted text-primary-text">
          <ListChecks aria-hidden="true" className="size-5" />
        </span>
      }
      trailing={
        <span className="flex flex-col items-end gap-1">
          <Money cents={room.totalCents} size="sm" />
          {pending ? (
            <>
              <BrandMark state="working" className="size-4" />
              <span className="sr-only">Abrindo sala</span>
            </>
          ) : (
            <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
          )}
        </span>
      }
      footer={
        <span className="flex min-w-0 items-center justify-between gap-3 pt-1 pl-13">
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            {inReview ? (
              <span className="text-xs font-semibold text-primary-text">Falta registrar a conta</span>
            ) : (
              <span className="text-xs font-normal tabular-nums text-muted-foreground">
                {itemsWithOwnerText(room.ownedItemCount, room.itemCount)}
              </span>
            )}
            {inReview && <Chip tone="primary">Em revisão</Chip>}
            {item.kind === "open" && !item.room.joined && <Chip tone="neutral">Nova</Chip>}
          </span>
          <ClaimerAvatars claimers={room.claimers} />
        </span>
      }
    />
  );
}

export function HomeOpenRoomsCard({ rooms, pendingRoomId, onOpen }: HomeOpenRoomsCardProps) {
  const { listRef, visibleRooms, hasHidden, showAll } = useShowAllRooms(rooms);
  const reducedMotion = useReducedMotion();

  if (rooms.length === 0) return null;

  return (
    <motion.section
      aria-label="Salas abertas"
      variants={fadeUp()}
      initial={reducedMotion ? false : "hidden"}
      animate="visible"
    >
      <SectionHeading title="Salas abertas" count={rooms.length} />
      <SectionCard ref={listRef}>
        {visibleRooms.map((item) => (
          <HomeRoomRow
            key={item.room.id}
            item={item}
            pending={pendingRoomId === item.room.id}
            disabled={pendingRoomId !== null}
            onOpen={onOpen}
          />
        ))}
        {hasHidden && (
          <Button
            variant="ghost"
            size="sm"
            className="w-full rounded-none border-t border-border text-xs font-semibold text-muted-foreground"
            onClick={() => {
              haptics.selectionChanged();
              showAll();
            }}
          >
            Ver todas ({rooms.length})
          </Button>
        )}
      </SectionCard>
    </motion.section>
  );
}
