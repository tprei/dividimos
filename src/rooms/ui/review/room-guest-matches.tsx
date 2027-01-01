"use client";

import { Check, ChevronDown } from "lucide-react";
import { useId, useState } from "react";
import { foldForSearch } from "@/people/domain/person-search";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { UserAvatar } from "@/people/ui/user-avatar";
import type { KnownRoomGuest, RoomGuest } from "@/rooms/domain/room-guests";
import { haptics } from "@/shared/device/haptics";
import { Button } from "@/shared/ui/button";
import { PillButton } from "@/shared/ui/pill-button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/shared/ui/popover";
import { SectionCard } from "@/shared/ui/section-card";

export interface RoomGuestMatchesProps {
  guests: readonly RoomGuest[];
  /** Null for somebody who is new in the group. */
  onPick: (participantId: string, known: KnownRoomGuest | null) => void;
}

const NEW_GUEST = "Novo convidado";
const EXISTING_GUEST = "Convidado existente";

/** Shows who the people of the room are in the group, and lets the host change it. */
export function RoomGuestMatches({ guests, onPick }: RoomGuestMatchesProps) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="space-y-1.5">
      <h2 id={titleId} className="px-1 text-xs font-semibold text-muted-foreground">
        Convidados
      </h2>
      <SectionCard role="list" aria-labelledby={titleId}>
        {guests.map((guest) => (
          <div
            key={guest.participantId}
            role="listitem"
            data-slot="list-row"
            className="flex min-h-15 flex-wrap items-center gap-x-3 py-2 pr-2 pl-3"
          >
            {guest.place.kind === "known" ? (
              <KnownFace {...guest.place} />
            ) : (
              <GuestAvatar id={guest.participantId} name={guest.displayName} size="sm" />
            )}
            <span className="min-w-0 flex-1 basis-20 text-sm leading-5 font-semibold wrap-break-word">
              {guest.place.kind === "new" ? guest.newName : guest.displayName}
            </span>
            <WhoIsIt guest={guest} onPick={(known) => onPick(guest.participantId, known)} />
          </div>
        ))}
      </SectionCard>
    </section>
  );
}

function KnownFace({ guest, claimer }: KnownRoomGuest) {
  return claimer === null ? (
    <GuestAvatar id={guest.id} name={guest.displayName} size="sm" />
  ) : (
    <UserAvatar id={claimer.id} name={claimer.name} avatarUrl={claimer.avatarUrl} size="sm" />
  );
}

/** Who they are in the group, in the fewest words that tell it. Null while the host has to say. */
function answerOf({ displayName, place }: RoomGuest): string | null {
  if (place.kind === "asked") return null;
  if (place.kind === "new") return NEW_GUEST;
  if (place.claimer !== null) return `@${place.claimer.handle}`;
  const isSameName = foldForSearch(place.guest.displayName) === foldForSearch(displayName);
  return isSameName ? EXISTING_GUEST : place.guest.displayName;
}

/** The answer itself opens the other ones. */
function WhoIsIt({ guest, onPick }: { guest: RoomGuest; onPick: (known: KnownRoomGuest | null) => void }) {
  const { participantId, displayName, newName, place, choices } = guest;
  const answer = answerOf(guest);
  const question = `Quem é ${displayName}?`;
  const [open, setOpen] = useState(false);
  const titleId = useId();
  if (place.kind === "new" && choices.length === 0) {
    return <span className="shrink-0 px-2 text-xs font-semibold text-muted-foreground">{answer}</span>;
  }

  const options = [
    {
      known: null,
      face: <GuestAvatar id={participantId} name={displayName} size="sm" />,
      name: newName,
      detail: NEW_GUEST,
      current: place.kind === "new",
    },
    ...choices.map((known) => ({
      known,
      face: <KnownFace {...known} />,
      name: known.claimer?.name ?? known.guest.displayName,
      detail: known.claimer === null ? EXISTING_GUEST : `@${known.claimer.handle}`,
      current: place.kind === "known" && place.guest.id === known.guest.id,
    })),
  ];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <PillButton
            tone={answer === null ? "primary" : "muted"}
            aria-label={answer === null ? question : `${question} ${answer}`}
          />
        }
      >
        <span className="min-w-0 truncate">{answer ?? "Escolher"}</span>
        <ChevronDown aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent align="end">
        <PopoverTitle id={titleId} className="px-1 wrap-break-word">
          {question}
        </PopoverTitle>
        <ul aria-labelledby={titleId}>
          {options.map(({ known, face, name, detail, current }) => (
            <li key={known?.guest.id ?? "new"}>
              <Button
                type="button"
                variant="ghost"
                aria-current={current || undefined}
                className="h-auto min-h-12 w-full justify-start gap-3 px-2 py-1.5 text-left whitespace-normal focus-visible:ring-inset motion-safe:active:scale-100"
                onClick={() => {
                  haptics.selectionChanged();
                  onPick(known);
                  setOpen(false);
                }}
              >
                {face}
                <span className="min-w-0 flex-1">
                  <span className="block text-sm leading-5 font-semibold wrap-break-word">{name}</span>
                  <span className="block text-xs leading-4 font-normal text-muted-foreground">{detail}</span>
                </span>
                {current && <Check aria-hidden="true" className="size-4 shrink-0 text-primary-text" />}
              </Button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
