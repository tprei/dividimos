import { Check } from "lucide-react";
import { RoomParticipantAvatar } from "@/components/assignment-room/room-participant-avatar";
import { finishedNames, stillChoosingStatus } from "@/lib/assignment-room-notices";
import { cn } from "@/lib/utils";
import type { AssignmentRoomParticipant } from "@/types/assignment-room";

export interface RoomFinishedStripProps {
  guests: readonly AssignmentRoomParticipant[];
  labels: ReadonlyMap<string, string>;
}

export function RoomFinishedStrip({ guests, labels }: RoomFinishedStripProps) {
  const doneNames: string[] = [];
  const pendingNames: string[] = [];
  for (const guest of guests) {
    (guest.done ? doneNames : pendingNames).push(labels.get(guest.id) ?? guest.displayName);
  }
  return (
    <div className="mx-auto flex w-full max-w-lg flex-wrap items-center gap-x-3 gap-y-1 px-4 pb-2 md:max-w-2xl">
      <span role="img" aria-label={finishedNames(doneNames)} className="flex flex-wrap gap-1.5">
        {guests.map((guest) => (
          <span key={guest.id} className="relative flex">
            <span className={cn("flex motion-safe:transition-[opacity,filter] motion-safe:duration-300", !guest.done && "opacity-45 grayscale")}>
              <RoomParticipantAvatar id={guest.id} person={guest} size="sm" />
            </span>
            {guest.done && (
              <span className="absolute -right-1 -bottom-1 flex size-4 items-center justify-center rounded-full bg-success text-success-foreground ring-2 ring-background">
                <Check aria-hidden="true" className="size-2.5" strokeWidth={4} />
              </span>
            )}
          </span>
        ))}
      </span>
      <p role="status" className="min-w-0 flex-1 basis-32 text-sm font-semibold text-muted-foreground">
        {stillChoosingStatus(pendingNames)}
      </p>
    </div>
  );
}
