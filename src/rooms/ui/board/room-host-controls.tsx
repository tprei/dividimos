"use client";

import { Ban, DoorClosed, ListChecks, MoreHorizontal } from "lucide-react";
import { useState } from "react";
import { RoomFooter, roomFooterActionClass } from "@/rooms/ui/board/room-footer";
import { RoomParticipantAvatar } from "@/rooms/ui/board/room-participant-avatar";
import { Money } from "@/shared/ui/money";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Popover, PopoverContent, PopoverDescription, PopoverTitle, PopoverTrigger } from "@/shared/ui/popover";
import type { RoomParticipantMoney } from "@/rooms/domain/room-preview";
import { reviewPendingLabel } from "@/rooms/domain/room-notices";
import { isRoomHost } from "@/rooms/domain/room-policy";
import type { RoomParticipant } from "@/rooms/domain/room";

interface RoomHostControlsProps {
  totalCents: number;
  leftoverItemCount: number;
  complete: boolean;
  closed: boolean;
  disabled?: boolean;
  closePending?: boolean;
  onReviewLeftovers: () => void;
  onReturnToReview?: () => void;
  onClose: () => void;
}

function HostAction({ leftoverItemCount, complete, closed, disabled, closePending, onReviewLeftovers, onReturnToReview, onClose }: Omit<RoomHostControlsProps, "totalCents" | "disabled" | "closePending"> & { disabled: boolean; closePending: boolean }) {
  if (closed) {
    return (
      <Button type="button" className={roomFooterActionClass} disabled={disabled || !onReturnToReview} onClick={onReturnToReview}>
        Voltar à revisão
      </Button>
    );
  }
  if (leftoverItemCount > 0) {
    return (
      <Button type="button" className={roomFooterActionClass} disabled={disabled} onClick={onReviewLeftovers}>
        <ListChecks aria-hidden="true" />
        {reviewPendingLabel(leftoverItemCount)}
      </Button>
    );
  }
  return (
    <Button type="button" className={roomFooterActionClass} disabled={disabled || !complete} pending={closePending} pendingLabel="Encerrando…" onClick={onClose}>
      <DoorClosed aria-hidden="true" />
      Encerrar sala
    </Button>
  );
}

export function RoomHostControls({ totalCents, disabled = false, closePending = false, ...action }: RoomHostControlsProps) {
  return (
    <RoomFooter
      summary={<><p className="text-xs text-muted-foreground">Total</p><Money cents={totalCents} size="lg" /></>}
      action={<HostAction {...action} disabled={disabled} closePending={closePending} />}
    />
  );
}

export function RoomHostMenu({ disabled = false, cancelPending, onCancel }: { disabled?: boolean; cancelPending: boolean; onCancel: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);

  async function cancelRoom() {
    await onCancel();
    setCancelOpen(false);
  }
  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger aria-label="Mais" className="flex size-11 shrink-0 items-center justify-center rounded-xl hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary">
          <MoreHorizontal aria-hidden="true" className="size-5" />
        </PopoverTrigger>
        <PopoverContent align="end" className="w-52">
          <Button variant="ghost" className="justify-start text-destructive-text" disabled={disabled} onClick={() => { setOpen(false); setCancelOpen(true); }}><Ban aria-hidden="true" className="size-4" />Cancelar sala</Button>
        </PopoverContent>
      </Popover>
      <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
        <DialogContent showCloseButton={false} aria-describedby={undefined}>
          <DialogHeader><DialogTitle>Cancelar sala</DialogTitle></DialogHeader>
          <DialogFooter showCloseButton>
            <Button variant="destructive" disabled={disabled} pending={cancelPending} pendingLabel="Cancelando…" onClick={() => void cancelRoom()}>Cancelar sala</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function RoomHostPerson({ participant, label, money, disabled, removable, pending, onRemove }: {
  participant: RoomParticipant;
  label: string;
  money?: RoomParticipantMoney;
  disabled: boolean;
  removable: boolean;
  pending: boolean;
  onRemove: (participantId: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);

  async function removeParticipant() {
    await onRemove(participant.id);
    setOpen(false);
  }
  const name = participant.displayName;
  const identity = (
    <>
      <RoomParticipantAvatar id={participant.id} person={participant} size="xs" />
      <span title={name} className="max-w-40 truncate">{label}</span>
    </>
  );
  const pillClass = "flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border bg-card py-1 pr-3 pl-1.5 text-xs font-medium";
  if (participant.removed) return <span className={pillClass}>{identity}</span>;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger aria-label={name} className={`${pillClass} hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-primary`}>
        {identity}
        {money && <span className="text-muted-foreground tabular-nums"><Money cents={money.itemsCents} /></span>}
      </PopoverTrigger>
      <PopoverContent>
        <PopoverTitle>{name}</PopoverTitle>
        {money && <PopoverDescription className="flex justify-between gap-3"><span>{money.lineCount} {money.lineCount === 1 ? "item" : "itens"}</span><Money cents={money.itemsCents} /></PopoverDescription>}
        {!isRoomHost(participant) && removable && (
          <Button variant="ghost" size="sm" className="mt-2 w-full rounded-lg bg-destructive/10 text-xs font-semibold text-destructive-text hover:bg-destructive/15" disabled={disabled} pending={pending} pendingLabel="Removendo…" onClick={() => void removeParticipant()}>
            <span>{money && money.lineCount > 0 ? <>Remover e liberar <Money cents={money.itemsCents} /></> : "Remover da sala"}</span>
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}
