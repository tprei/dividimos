"use client";

import { useId } from "react";
import type { GroupSnapshot } from "@/groups/domain/group";
import { NewGroupMark } from "@/groups/ui/list/group-pick-list";
import { GroupAvatar } from "@/groups/ui/profile/group-avatar";
import { namesInLine } from "@/people/domain/display-name";
import { UserAvatar } from "@/people/ui/user-avatar";
import { Skeleton } from "@/shared/ui/skeleton";

export type RoomDestination =
  | { kind: "group"; snapshot: GroupSnapshot | null }
  | { kind: "new"; name: string };

export interface RoomDestinationSectionProps {
  destination: RoomDestination;
  joining: readonly string[];
}

export function RoomDestinationSection({ destination, joining }: RoomDestinationSectionProps) {
  const titleId = useId();
  const place = placeOf(destination);

  return (
    <section aria-labelledby={titleId} className="space-y-1.5">
      <h2 id={titleId} className="px-1 text-xs font-semibold text-muted-foreground">{place?.title ?? "Grupo"}</h2>
      {place ? (
        <div className="flex items-start gap-3 px-1">
          <span aria-hidden="true" className="shrink-0">{place.mark}</span>
          <p className="min-w-0 flex-1 pt-1.5 text-base leading-5 font-semibold wrap-break-word">
            {place.name}
            {joining.length > 0 && (
              <span className="mt-0.5 block text-sm leading-5 font-normal text-muted-foreground">
                Ao criar essa conta, {namesInLine(joining)} {joining.length > 1 ? "farão" : "fará"} parte do grupo.
              </span>
            )}
          </p>
        </div>
      ) : (
        <div role="status" aria-label="Carregando o grupo" className="flex items-center gap-3 px-1">
          <Skeleton className="size-8 shrink-0 rounded-group-mark" />
          <Skeleton className="h-4 w-32" />
        </div>
      )}
    </section>
  );
}

function placeOf(destination: RoomDestination) {
  if (destination.kind === "new") return { title: "Grupo novo", mark: <NewGroupMark />, name: destination.name };
  if (destination.snapshot === null) return null;
  const { group, overview, dmCounterparty } = destination.snapshot;
  if (dmCounterparty) {
    const { id, name, avatarUrl } = dmCounterparty;
    return { title: "Conversa", mark: <UserAvatar id={id} name={name} avatarUrl={avatarUrl} size="sm" />, name };
  }
  return {
    title: "Grupo",
    mark: <GroupAvatar name={group.name} avatar={overview?.avatar} groupId={group.id} size="sm" />,
    name: group.name,
  };
}
