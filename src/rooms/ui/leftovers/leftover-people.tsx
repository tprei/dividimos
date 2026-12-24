import { Check, Plus } from "lucide-react";
import { useId } from "react";
import { RoomParticipantAvatar } from "@/rooms/ui/board/room-participant-avatar";
import type { RoomPeople } from "@/rooms/ui/board/use-room-people";
import { haptics } from "@/shared/device/haptics";
import { ChoiceChip } from "@/shared/ui/choice-chip";
import { cn } from "@/shared/ui/cn";

const chipFocus = "rounded-full focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary-text";

type LeftoverPeopleProps = {
  people: RoomPeople;
  chosenIds: ReadonlySet<string>;
  locked: boolean;
  onToggle: (participantId: string) => void;
};

export function LeftoverPeople({ people, chosenIds, locked, onToggle }: LeftoverPeopleProps) {
  const headingId = useId();
  return (
      <section aria-labelledby={headingId} className="space-y-1">
        <h2 id={headingId} className="px-1 text-sm font-bold">Dividir igualmente entre</h2>
        <div role="group" aria-labelledby={headingId} className="-ml-0.5 flex flex-wrap gap-x-1.5">
          {people.active.map((participant) => {
            const selected = chosenIds.has(participant.id);
            const Icon = selected ? Check : Plus;
            return (
              <ChoiceChip
                key={participant.id}
                selected={selected}
                size="sm"
                disabled={locked}
                className={cn(chipFocus, "max-w-full")}
                onClick={() => {
                  haptics.selectionChanged();
                  onToggle(participant.id);
                }}
              >
                <span aria-hidden="true" className={cn("shrink-0", !selected && "grayscale")}><RoomParticipantAvatar id={participant.id} person={participant} size="xs" /></span>
                <span className="truncate" title={participant.displayName}>{people.labels.get(participant.id) ?? participant.displayName}</span>
                <Icon aria-hidden="true" className="size-4 shrink-0" />
              </ChoiceChip>
            );
          })}
        </div>
      </section>
  );
}
