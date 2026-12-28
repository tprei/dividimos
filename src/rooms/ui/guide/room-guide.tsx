"use client";

import { useRef } from "react";
import { GuideCarousel } from "@/rooms/ui/guide/guide-carousel";
import type { GuideRole } from "@/rooms/ui/guide/guide-room";
import { useMediaQuery } from "@/shared/device/use-media-query";
import { cn } from "@/shared/ui/cn";
import { Dialog, DialogContent, DialogTitle } from "@/shared/ui/dialog";

const ROOM_FOR_A_DIALOG = "(min-width: 48rem) and (min-height: 641px)";
const FULL_SCREEN =
  "top-(--app-viewport-top) left-0 h-(--app-viewport-height) max-h-none max-w-none translate-x-0 translate-y-0 rounded-none border-0 motion-safe:data-open:zoom-in-100 motion-safe:data-closed:zoom-out-100 sm:max-w-none";

export interface RoomGuideProps {
  role: GuideRole;
  open: boolean;
  onClose: () => void;
}

export function RoomGuide({ role, open, onClose }: RoomGuideProps) {
  const carousel = useRef<HTMLDivElement>(null);
  const inDialog = useMediaQuery(ROOM_FOR_A_DIALOG);
  return (
    <Dialog
      open={open}
      onOpenChange={(stillOpen) => {
        if (!stillOpen) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        initialFocus={carousel}
        aria-describedby={undefined}
        className={cn("gap-0 overflow-hidden p-0", inDialog ? "rounded-3xl" : FULL_SCREEN)}
      >
        <DialogTitle className="sr-only">Como funciona</DialogTitle>
        <GuideCarousel ref={carousel} role={role} onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}
