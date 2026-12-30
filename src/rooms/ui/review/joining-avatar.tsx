"use client";

import { useId, useState } from "react";
import { NewGroupMark } from "@/groups/ui/list/group-pick-list";
import { GroupAvatar } from "@/groups/ui/profile/group-avatar";
import { UserAvatar } from "@/people/ui/user-avatar";
import { placeName, type RoomPlace } from "@/rooms/domain/room-destination";
import { Popover, PopoverContent, PopoverDescription, PopoverTrigger } from "@/shared/ui/popover";

export interface JoiningAvatarProps {
  id: string;
  name: string;
  avatarUrl: string | null;
  place: RoomPlace;
  text: string;
}

export function JoiningAvatar({ id, name, avatarUrl, place, text }: JoiningAvatarProps) {
  const [open, setOpen] = useState(false);
  const placeId = useId();
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={`Entrada de ${name} no grupo`}
        className="-m-1.5 flex size-11 shrink-0 items-center justify-center rounded-full outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset aria-expanded:bg-muted"
      >
        <UserAvatar id={id} name={name} avatarUrl={avatarUrl} size="sm" mark="info" />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-labelledby={placeId}
        className="w-max max-w-[min(18rem,calc(var(--app-viewport-width)-24px))]"
      >
        <div className="flex items-center gap-3">
          <span aria-hidden="true" className="shrink-0">
            <PlaceMark place={place} />
          </span>
          <p id={placeId} className="min-w-0 text-base leading-5 font-semibold wrap-break-word">
            {placeName(place)}
          </p>
        </div>
        <PopoverDescription className="text-foreground">{text}</PopoverDescription>
      </PopoverContent>
    </Popover>
  );
}

function PlaceMark({ place }: { place: RoomPlace }) {
  if (place.kind === "new") return <NewGroupMark />;
  const { group, overview } = place.snapshot;
  return <GroupAvatar name={group.name} avatar={overview?.avatar} groupId={group.id} size="sm" />;
}
