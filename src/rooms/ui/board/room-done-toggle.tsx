"use client";

import { Check, CircleCheck } from "lucide-react";
import { roomFooterActionClass } from "@/rooms/ui/board/room-footer";
import { Button } from "@/shared/ui/button";
import { haptics } from "@/shared/device/haptics";
import { cn } from "@/shared/ui/cn";

export interface RoomDoneToggleProps {
  done: boolean;
  disabled: boolean;
  pending: boolean;
  onDoneChange: (done: boolean) => void;
}

export function RoomDoneToggle({ done, disabled, pending, onDoneChange }: RoomDoneToggleProps) {
  return (
    <Button
      type="button"
      aria-pressed={done}
      variant={done ? "outline" : "default"}
      disabled={disabled}
      pending={pending}
      className={cn(
        roomFooterActionClass,
        "px-4 max-[379px]:[&_svg]:hidden",
        done &&
          "border-success/40 bg-success/5 text-success-text hover:border-success/70 hover:bg-success/5 hover:text-success-text dark:border-success/40 dark:bg-success/10 dark:hover:bg-success/15",
      )}
      onClick={() => {
        if (done) haptics.tap();
        else haptics.success();
        onDoneChange(!done);
      }}
    >
      {done ? (
        <CircleCheck aria-hidden="true" className="size-5 fill-success text-background" strokeWidth={2.5} />
      ) : (
        <Check aria-hidden="true" strokeWidth={2.5} />
      )}
      Já escolhi tudo
    </Button>
  );
}
