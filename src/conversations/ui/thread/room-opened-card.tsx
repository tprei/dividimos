"use client";

import Link from "next/link";
import { DoorOpen } from "lucide-react";
import { TimelineCard } from "@/conversations/ui/thread/timeline-card";
import { ClaimerAvatars, itemsWithOwnerText } from "@/rooms/ui/board/claimer-avatars";
import { ProtectedRoomSummary, ROOM_SUMMARY_STATUS_LABELS } from "@/rooms/ui/join/protected-room-summary";
import { Money } from "@/shared/ui/money";
import { Button } from "@/shared/ui/button";
import { buttonVariants } from "@/shared/ui/button-variants";
import { haptics } from "@/shared/device/haptics";
import type { RoomSummary } from "@/rooms/domain/room";

interface RoomOpenedCardProps {
  summary: RoomSummary;
  actorName: string;
  viewerId: string;
  joined: boolean;
  removed: boolean;
  pending: boolean;
  disabled: boolean;
  onOpenRoom: () => void;
}

const REMOVED = "Você foi removido dessa conta";

function BillLink({ expenseId }: { expenseId: string }) {
  return (
    <Link
      href={`/app/bill/${expenseId}`}
      className={buttonVariants({ variant: "outline", className: "w-full" })}
      data-testid="room-opened-card-link"
    >
      Ver conta
    </Link>
  );
}

export function RoomOpenedCard({
  summary,
  actorName,
  viewerId,
  joined,
  removed,
  pending,
  disabled,
  onOpenRoom,
}: RoomOpenedCardProps) {
  const { status } = summary;
  const running = status === "open" || status === "closed";
  const removedFromRoom = removed && running;
  const participates = joined || summary.host.id === viewerId;
  const billId = status === "finalized" ? summary.expenseId : null;

  if (summary.locked) {
    return (
      <div
        data-testid="room-opened-card"
        className="rounded-panel border border-dashed border-border bg-card px-3 py-2"
      >
        <ProtectedRoomSummary
          room={summary}
          hostLabel={actorName}
          hostIsViewer={summary.host.id === viewerId}
          compact
        />
        {removedFromRoom && <p className="mt-1.5 pl-6 text-xs font-semibold text-muted-foreground">{REMOVED}</p>}
        {billId !== null && (
          <div className="mt-2">
            <BillLink expenseId={billId} />
          </div>
        )}
      </div>
    );
  }

  const marking = status === "open" && !participates;
  const canOpen = !removedFromRoom && (status === "open" || (status === "closed" && participates));
  let footer;
  if (canOpen) {
    footer = (
      <Button
        variant={marking ? "default" : "outline"}
        className="h-auto min-h-11 w-full py-2 whitespace-normal"
        disabled={disabled}
        pending={pending}
        pendingLabel="Abrindo…"
        onClick={() => {
          haptics.tap();
          onOpenRoom();
        }}
        data-testid="room-opened-card-action"
      >
        {marking ? "Marcar meus itens" : "Ver conta"}
      </Button>
    );
  } else if (billId !== null) {
    footer = <BillLink expenseId={billId} />;
  }

  return (
    <TimelineCard
      tone={status === "open" ? "room" : "bill"}
      icon={<DoorOpen className={status === "open" ? "text-primary-text" : "text-muted-foreground"} />}
      title={
        <>
          <span className="sr-only">{actorName} abriu </span>
          {summary.title}
        </>
      }
      struck={status === "cancelled"}
      amount={
        <Money
          cents={summary.totalCents}
          size="sm"
          className={status === "cancelled" ? "text-muted-foreground line-through" : undefined}
        />
      }
      detail={
        status === "cancelled" ? (
          ROOM_SUMMARY_STATUS_LABELS.cancelled
        ) : (
          <span className="flex items-center gap-2">
            <ClaimerAvatars claimers={summary.claimers} />
            <span className="min-w-0">{itemsWithOwnerText(summary.ownedItemCount, summary.itemCount)}</span>
          </span>
        )
      }
      note={
        removedFromRoom ? REMOVED : status !== "open" && status !== "cancelled" && ROOM_SUMMARY_STATUS_LABELS[status]
      }
      footer={footer}
      data-testid="room-opened-card"
    />
  );
}
