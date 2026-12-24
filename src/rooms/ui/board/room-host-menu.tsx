"use client";

import { Ban, MoreHorizontal } from "lucide-react";
import { useState } from "react";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";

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
