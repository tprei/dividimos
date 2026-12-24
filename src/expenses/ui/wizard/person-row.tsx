"use client";

import { Plus } from "lucide-react";
import { UserAvatar } from "@/people/ui/user-avatar";
import { Button } from "@/shared/ui/button";
import { Chip } from "@/shared/ui/chip";
import type { Person } from "@/people/domain/person";

export function PersonRow({
  profile,
  selected,
  onAdd,
}: {
  profile: Person;
  selected: boolean;
  onAdd: (profile: Person) => void;
}) {
  const content = (
    <>
      <UserAvatar id={profile.id} name={profile.name} avatarUrl={profile.avatarUrl} size="sm" isBot={profile.isBot} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold leading-5" title={profile.name}>{profile.name}</span>
        <span className="block truncate text-xs font-normal leading-4 text-muted-foreground" title={`@${profile.handle}`}>@{profile.handle}</span>
      </span>
      {selected ? <Chip>Na conta</Chip> : <Plus className="size-4 text-primary-text" aria-hidden="true" />}
    </>
  );

  return selected ? (
    <div className="flex h-12 items-center gap-2.5 px-3 py-1.5">{content}</div>
  ) : (
    <Button
      type="button"
      variant="ghost"
      aria-label={`Adicionar ${profile.name}`}
      onClick={() => onAdd(profile)}
      className="h-12 w-full justify-start gap-2.5 rounded-none border-0 px-3 py-1.5 text-left focus-visible:ring-inset motion-safe:active:scale-100"
    >
      {content}
    </Button>
  );
}
