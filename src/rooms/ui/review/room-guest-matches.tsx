"use client";

import { Check } from "lucide-react";
import { useId, useState } from "react";
import type { GroupGuest } from "@/ledger/domain/spending";
import { foldForSearch } from "@/people/domain/person-search";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import type { RoomGuest } from "@/rooms/domain/room-guests";
import { haptics } from "@/shared/device/haptics";
import { Button } from "@/shared/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/shared/ui/popover";
import { SectionCard } from "@/shared/ui/section-card";

export interface RoomGuestMatchesProps {
  guests: readonly RoomGuest[];
  /** Everybody the host can point to. */
  groupGuests: readonly GroupGuest[];
  /** Null for somebody who is new in the group. */
  onPick: (participantId: string, guestId: string | null) => void;
}

function placeInGroup({ displayName, groupGuest }: RoomGuest): string {
  if (groupGuest === null) return "pessoa nova no grupo";
  if (foldForSearch(groupGuest.displayName) === foldForSearch(displayName)) return "já está no grupo";
  return `já está no grupo como ${groupGuest.displayName}`;
}

/** Says who of the room is already a guest of the group, so nobody turns into two people. */
export function RoomGuestMatches({ guests, groupGuests, onPick }: RoomGuestMatchesProps) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="space-y-1.5">
      <h2 id={titleId} className="px-1 text-xs font-semibold text-muted-foreground">Quem entrou sem conta</h2>
      <SectionCard role="list" aria-labelledby={titleId}>
        {guests.map((guest) => (
          <div key={guest.participantId} role="listitem" data-slot="list-row" className="flex min-h-14 items-center gap-3 py-2 pr-2 pl-3">
            <GuestAvatar id={guest.groupGuest?.id ?? guest.participantId} name={guest.displayName} size="sm" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm leading-5 font-semibold wrap-break-word">{guest.displayName}</span>
              <span className="block text-xs leading-4 text-muted-foreground wrap-break-word">{placeInGroup(guest)}</span>
            </span>
            <WhoIsIt guest={guest} groupGuests={groupGuests} onPick={(guestId) => onPick(guest.participantId, guestId)} />
          </div>
        ))}
      </SectionCard>
    </section>
  );
}

function WhoIsIt({ guest, groupGuests, onPick }: {
  guest: RoomGuest;
  groupGuests: readonly GroupGuest[];
  onPick: (guestId: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const { participantId, displayName, groupGuest } = guest;
  const options = [
    ...groupGuests.map(({ id, displayName: name }) => ({ guestId: id, avatarId: id, name, detail: "já está no grupo" })),
    { guestId: null, avatarId: participantId, name: displayName, detail: "pessoa nova no grupo" },
  ];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={<Button type="button" variant="ghost" size="sm" className="text-primary-text" aria-label={`Trocar ${displayName}`} />}
      >
        Trocar
      </PopoverTrigger>
      <PopoverContent align="end">
        <PopoverTitle id={titleId} className="px-1 wrap-break-word">Quem é {displayName}?</PopoverTitle>
        <ul aria-labelledby={titleId}>
          {options.map(({ guestId, avatarId, name, detail }) => {
            const current = guestId === (groupGuest?.id ?? null);
            return (
              <li key={guestId ?? "new"}>
                <Button
                  type="button"
                  variant="ghost"
                  aria-current={current || undefined}
                  className="h-auto min-h-12 w-full justify-start gap-3 px-2 py-1.5 text-left whitespace-normal focus-visible:ring-inset motion-safe:active:scale-100"
                  onClick={() => {
                    haptics.selectionChanged();
                    onPick(guestId);
                    setOpen(false);
                  }}
                >
                  <GuestAvatar id={avatarId} name={name} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm leading-5 font-semibold wrap-break-word">{name}</span>
                    <span className="block text-xs leading-4 font-normal text-muted-foreground">{detail}</span>
                  </span>
                  {current && <Check aria-hidden="true" className="size-4 shrink-0 text-primary-text" />}
                </Button>
              </li>
            );
          })}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
