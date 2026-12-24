"use client";

import { ChevronRight, Clock, Crown, QrCode, Trash2 } from "lucide-react";
import Link from "next/link";
import { UserAvatar } from "@/people/ui/user-avatar";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { PersonLabel } from "@/people/ui/person-label";
import { Chip } from "@/shared/ui/chip";
import { displayNames } from "@/people/domain/display-name";
import { cn } from "@/shared/ui/cn";
import { Button } from "@/shared/ui/button";
import { haptics } from "@/shared/device/haptics";
import { canRemoveMember } from "@/groups/domain/group-policy";
import type { MemberRemovalDraft } from "@/groups/ui/members/use-group-member-actions";
import type { GroupSnapshot } from "@/groups/domain/group";

export interface GroupMembersListProps {
  snapshot: GroupSnapshot;
  meId: string;
  issuingGuestId: string | null;
  onShareGuest: (guest: { id: string; displayName: string; expenseId: string }) => void;
  onRemove: (member: MemberRemovalDraft) => void;
}

export function GroupMembersList({ snapshot, meId, issuingGuestId, onShareGuest, onRemove }: GroupMembersListProps) {
  const creatorId = snapshot.group.creatorId;
  const labels = displayNames([
    ...snapshot.members.map((member) => member.user),
    ...snapshot.guests.map((guest) => ({ id: guest.id, name: guest.displayName, isGuest: true })),
  ], { style: "full" });

  return (
    <>
      {snapshot.members.map((member) => {
        const identity = (
          <>
            <UserAvatar
              id={member.userId}
              name={member.user.name}
              avatarUrl={member.user.avatarUrl}
              size="sm"
              isBot={member.user.isBot}
            />
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-2">
                <PersonLabel name={member.user.name} overrideName={labels.get(member.userId)} nameClassName="text-base" />
                {member.userId === creatorId && (
                  <Chip tone="primary" icon={<Crown />}>Criador</Chip>
                )}
                {member.userId === meId && (
                  <Chip tone="primary">Você</Chip>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <p title={`@${member.user.handle}`} className="truncate text-xs text-muted-foreground">
                  @{member.user.handle}
                </p>
                {member.status === "invited" && (
                  <span className="flex items-center gap-1 text-xs text-muted-foreground">
                    <Clock className="h-3 w-3" />
                    Pendente
                  </span>
                )}
              </div>
            </div>
          </>
        );
        const canRemove = canRemoveMember(snapshot, meId, member);
        return (
          <div
            key={member.userId}
            className="flex items-center overflow-hidden rounded-2xl border border-border bg-card"
          >
            {member.userId === meId ? (
              <div className="flex min-w-0 flex-1 items-center gap-3 p-3">{identity}</div>
            ) : (
              <Link
                href={`/app/people/${member.userId}`}
                className={cn(
                  "flex min-h-14 min-w-0 flex-1 items-center gap-3 p-3 outline-none transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring active:bg-muted/60",
                  canRemove && "pr-1",
                )}
              >
                {identity}
                {!canRemove && <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
              </Link>
            )}
            {canRemove && (
              <Button
                variant="ghost"
                size="icon"
                onClick={(event) => {
                  haptics.tap();
                  onRemove({ userId: member.userId, name: member.user.name, anchor: event.currentTarget, pending: member.status === "invited" });
                }}
                aria-label={member.status === "invited" ? `Cancelar convite de ${member.user.name}` : `Remover ${member.user.name}`}
                className="mr-3 ml-2 shrink-0 text-muted-foreground hover:text-destructive-text"
              >
                <Trash2 className="size-4" />
              </Button>
            )}
          </div>
        );
      })}


      {snapshot.guests.length > 0 && (
        <div className="pt-2">
          <div className="space-y-2">
            {snapshot.guests.map((guest) => (
              <div
                key={guest.id}
                className="rounded-xl border border-dashed bg-card p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-3">
                    <GuestAvatar id={guest.id} name={guest.displayName} size="sm" />
                    <PersonLabel name={guest.displayName} overrideName={labels.get(guest.id)} nameClassName="text-sm" />
                  </div>
                  <Chip tone="guest">Convidado</Chip>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="mt-2 w-full gap-1.5 text-xs"
                  pending={issuingGuestId === guest.id}
                  pendingLabel="Compartilhando…"
                  onClick={() => onShareGuest(guest)}
                  aria-label={`Compartilhar convite de ${guest.displayName}`}
                >
                  <QrCode className="h-3.5 w-3.5" />
                  Compartilhar convite
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
