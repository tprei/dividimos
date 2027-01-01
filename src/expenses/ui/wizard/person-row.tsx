"use client";

import { Plus, type LucideIcon } from "lucide-react";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { UserAvatar } from "@/people/ui/user-avatar";
import { Button } from "@/shared/ui/button";
import { Chip } from "@/shared/ui/chip";
import type { Person } from "@/people/domain/person";
import type { GroupGuestOption } from "./people-picker";

export const PERSON_ROW_CLASS =
  "h-auto min-h-14 w-full justify-start gap-2.5 rounded-none border-0 px-3 py-2 text-left whitespace-normal focus-visible:ring-inset motion-safe:active:scale-100";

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
      <PersonRowText title={profile.name} detail={`@${profile.handle}`} />
      {selected ? <Chip>Na conta</Chip> : <RowMark icon={Plus} />}
    </>
  );

  return selected ? (
    <div className="flex min-h-14 items-center gap-2.5 px-3 py-2">{content}</div>
  ) : (
    <Button
      type="button"
      variant="ghost"
      aria-label={`Adicionar ${profile.name}`}
      onClick={() => onAdd(profile)}
      className={PERSON_ROW_CLASS}
    >
      {content}
    </Button>
  );
}

export function GroupGuestRow({
  guest,
  selected,
  onAdd,
}: {
  guest: GroupGuestOption;
  selected: boolean;
  onAdd: (guest: GroupGuestOption) => void;
}) {
  const { id, name, label } = guest;
  const content = (
    <>
      <GuestAvatar id={id} name={name} size="sm" />
      <PersonRowText title={label} detail="Convidado existente" />
      {selected ? <Chip>Na conta</Chip> : <RowMark icon={Plus} />}
    </>
  );

  return selected ? (
    <div className="flex min-h-14 items-center gap-2.5 px-3 py-2">{content}</div>
  ) : (
    <Button
      type="button"
      variant="ghost"
      aria-label={`Adicionar ${label}, convidado existente`}
      onClick={() => onAdd(guest)}
      className={PERSON_ROW_CLASS}
    >
      {content}
    </Button>
  );
}

export function PersonRowText({ title, detail }: { title: string; detail: string }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="block text-sm leading-5 font-semibold wrap-break-word">{title}</span>
      <span className="block text-xs leading-4 font-normal text-muted-foreground wrap-anywhere">{detail}</span>
    </span>
  );
}

export function RowMark({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span
      aria-hidden="true"
      className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary-text"
    >
      <Icon className="size-4" />
    </span>
  );
}
