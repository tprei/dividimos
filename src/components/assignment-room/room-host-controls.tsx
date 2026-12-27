"use client";

import { Ban, DoorClosed, MoreHorizontal, Split } from "lucide-react";
import { useState } from "react";
import { RoomFooter, roomFooterActionClass } from "@/components/assignment-room/room-footer";
import { Money } from "@/components/shared/money";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

interface RoomHostControlsProps {
  totalCents: number;
  unclaimedCents: number;
  leftoverItemCount: number;
  peopleCount: number;
  complete: boolean;
  closed: boolean;
  disabled?: boolean;
  closePending?: boolean;
  splitPending?: boolean;
  onSplitLeftovers: () => void;
  onReturnToReview?: () => void;
  onClose: () => void;
}

function HostAction({ leftoverItemCount, peopleCount, complete, closed, disabled = false, closePending = false, splitPending = false, onSplitLeftovers, onReturnToReview, onClose }: Omit<RoomHostControlsProps, "totalCents" | "unclaimedCents">) {
  if (closed) {
    return (
      <Button type="button" className={roomFooterActionClass} disabled={disabled || !onReturnToReview} onClick={onReturnToReview}>
        Voltar à revisão
      </Button>
    );
  }
  if (leftoverItemCount > 0) {
    return (
      <Button type="button" variant="outline" className={roomFooterActionClass} disabled={disabled || splitPending} onClick={onSplitLeftovers}>
        <Split aria-hidden="true" />
        {splitPending ? "Dividindo..." : `Dividir o resto por ${peopleCount}`}
      </Button>
    );
  }
  return (
    <Button type="button" className={roomFooterActionClass} disabled={disabled || !complete || closePending} onClick={onClose}>
      <DoorClosed aria-hidden="true" />
      {closePending ? "Encerrando..." : "Encerrar sala"}
    </Button>
  );
}

export function RoomHostControls({ totalCents, unclaimedCents, ...action }: RoomHostControlsProps) {
  const open = !action.closed && action.leftoverItemCount > 0;
  return (
    <RoomFooter
      summary={<><p className="text-xs text-muted-foreground">{open ? "Sem dono" : "Total"}</p><Money cents={open ? unclaimedCents : totalCents} size="lg" /></>}
      action={<HostAction {...action} />}
    />
  );
}

export function RoomHostMenu({ disabled = false, onCancel }: { disabled?: boolean; onCancel: () => void }) {
  const [open, setOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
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
            <Button variant="destructive" disabled={disabled} onClick={() => { onCancel(); setCancelOpen(false); }}>Cancelar sala</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
