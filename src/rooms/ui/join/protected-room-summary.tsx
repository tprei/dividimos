import { LockKeyhole } from "lucide-react";
import type { ReactNode } from "react";
import { itemsWithOwnerText } from "@/rooms/ui/board/claimer-avatars";
import { cn } from "@/shared/ui/cn";
import type { RoomStatus, LockedRoomSummary } from "@/rooms/domain/room";

export const ROOM_SUMMARY_STATUS_LABELS: Record<Exclude<RoomStatus, "open">, string> = {
  closed: "Em revisão",
  finalized: "Conta registrada",
  cancelled: "Cancelada",
};

interface ProtectedRoomSummaryProps {
  room: LockedRoomSummary;
  hostLabel: string;
  hostIsViewer: boolean;
  context?: ReactNode;
  compact?: boolean;
}

export function ProtectedRoomSummary({
  room,
  hostLabel,
  hostIsViewer,
  context,
  compact = false,
}: ProtectedRoomSummaryProps) {
  return (
    <div className={cn("flex items-start", compact ? "gap-2" : "gap-3 px-3 py-3")}>
      <span
        className={cn(
          "flex shrink-0 items-center justify-center text-muted-foreground",
          compact ? "mt-0.5 size-4" : "size-8 rounded-full bg-muted",
        )}
      >
        <LockKeyhole aria-hidden="true" className="size-4" />
      </span>
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className={cn("text-pretty leading-5 font-semibold", compact ? "text-sm" : "text-base")}>
          Divisão protegida neste aparelho
        </p>
        <div className="flex flex-wrap items-baseline gap-x-3 text-xs leading-4 text-muted-foreground">
          <span className="min-w-0 wrap-anywhere">Criada por {hostIsViewer ? "você" : hostLabel}</span>
          {context}
        </div>
        {room.status === "open" ? (
          <p className="text-xs leading-4 text-muted-foreground">
            {itemsWithOwnerText(room.ownedItemCount, room.itemCount)}
          </p>
        ) : (
          <p className="text-xs leading-4 font-semibold text-muted-foreground">
            {ROOM_SUMMARY_STATUS_LABELS[room.status]}
          </p>
        )}
      </div>
    </div>
  );
}
