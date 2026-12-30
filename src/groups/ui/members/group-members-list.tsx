"use client";

import { ChevronRight, Clock, Crown, Ellipsis, QrCode, UserMinus } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import type { GroupSnapshot } from "@/groups/domain/group";
import { canRemoveMember } from "@/groups/domain/group-policy";
import { membersInOrder } from "@/groups/domain/membership";
import type { MemberToRemove } from "@/groups/ui/members/use-group-member-actions";
import { displayNames } from "@/people/domain/display-name";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { UserAvatar } from "@/people/ui/user-avatar";
import { haptics } from "@/shared/device/haptics";
import { Button } from "@/shared/ui/button";
import { Chip } from "@/shared/ui/chip";
import { IconButton } from "@/shared/ui/icon-button";
import { Popover, PopoverContent, PopoverTitle } from "@/shared/ui/popover";
import { SectionCard } from "@/shared/ui/section-card";

type Guest = GroupSnapshot["guests"][number];

export interface GroupMembersListProps {
  snapshot: GroupSnapshot;
  meId: string;
  issuingGuestId: string | null;
  onShareGuest: (guest: Guest) => void;
  onRemove: (member: MemberToRemove) => void;
}

interface RowMenu {
  name: string;
  anchor: HTMLButtonElement;
  label: string;
  icon: ReactNode;
  destructive: boolean;
  run: () => void;
}

const ROW = "flex min-h-14 min-w-0 flex-1 items-center gap-3 py-2 pl-4";

function RowName({ name, children }: { name: string; children?: ReactNode }) {
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span title={name} className="line-clamp-2 max-w-full min-w-0 text-base leading-5 font-semibold wrap-anywhere">
        {name}
      </span>
      {children}
    </span>
  );
}

export function GroupMembersList({ snapshot, meId, issuingGuestId, onShareGuest, onRemove }: GroupMembersListProps) {
  const [menu, setMenu] = useState<RowMenu | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const labels = displayNames(
    [
      ...snapshot.members.map((member) => member.user),
      ...snapshot.guests.map((guest) => ({ id: guest.id, name: guest.displayName, isGuest: true })),
    ],
    { style: "full" },
  );

  const openMenu = (next: RowMenu) => {
    haptics.tap();
    setMenu(next);
    setMenuOpen(true);
  };

  return (
    <>
      <SectionCard>
        {membersInOrder(snapshot, meId).map((member) => {
          const name = labels.get(member.userId) ?? member.user.name;
          const removable = canRemoveMember(snapshot, meId, member);
          const invited = member.status === "invited";
          const identity = (
            <>
              <UserAvatar
                id={member.userId}
                name={member.user.name}
                avatarUrl={member.user.avatarUrl}
                size="sm"
                isBot={member.user.isBot}
              />
              <span className="min-w-0 flex-1">
                <RowName name={name}>
                  {member.userId === snapshot.group.creatorId && (
                    <Chip tone="primary" icon={<Crown />}>
                      Criador
                    </Chip>
                  )}
                  {member.userId === meId && <Chip>Você</Chip>}
                </RowName>
                <span className="mt-0.5 flex items-center gap-2 text-xs leading-4 text-muted-foreground">
                  <span title={`@${member.user.handle}`} className="min-w-0 truncate">
                    @{member.user.handle}
                  </span>
                  {invited && (
                    <span className="flex shrink-0 items-center gap-1">
                      <Clock className="size-3" aria-hidden="true" />
                      Pendente
                    </span>
                  )}
                </span>
              </span>
            </>
          );
          return (
            <div key={member.userId} data-slot="list-row" className="flex items-center">
              {member.userId === meId ? (
                <div className={`${ROW} pr-4`}>{identity}</div>
              ) : (
                <Link
                  href={`/app/people/${member.userId}`}
                  className={`${ROW} outline-none transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring active:bg-muted/60 ${removable ? "pr-1" : "pr-4"}`}
                >
                  {identity}
                  {!removable && <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
                </Link>
              )}
              {removable && (
                <IconButton
                  aria-label={`Mais opções para ${name}`}
                  aria-haspopup="dialog"
                  className="mr-0.5 text-muted-foreground"
                  onClick={(event) =>
                    openMenu({
                      name,
                      anchor: event.currentTarget,
                      label: invited ? "Cancelar convite" : "Remover do grupo",
                      icon: <UserMinus aria-hidden="true" />,
                      destructive: true,
                      run: () => onRemove({ userId: member.userId, name: member.user.name, pending: invited }),
                    })
                  }
                >
                  <Ellipsis className="size-5" aria-hidden="true" />
                </IconButton>
              )}
            </div>
          );
        })}
        {snapshot.guests.map((guest) => {
          const name = labels.get(guest.id) ?? guest.displayName;
          return (
            <div key={guest.id} data-slot="list-row" className="flex items-center">
              <div className={`${ROW} pr-1`}>
                <GuestAvatar id={guest.id} name={guest.displayName} size="sm" />
                <span className="min-w-0 flex-1">
                  <RowName name={name}>
                    <Chip tone="guest">Convidado</Chip>
                  </RowName>
                </span>
              </div>
              <IconButton
                aria-label={`Mais opções para ${name}`}
                aria-haspopup="dialog"
                className="mr-0.5 text-muted-foreground"
                pending={issuingGuestId === guest.id}
                onClick={(event) =>
                  openMenu({
                    name,
                    anchor: event.currentTarget,
                    label: "Compartilhar convite",
                    icon: <QrCode aria-hidden="true" />,
                    destructive: false,
                    run: () => onShareGuest(guest),
                  })
                }
              >
                <Ellipsis className="size-5" aria-hidden="true" />
              </IconButton>
            </div>
          );
        })}
      </SectionCard>
      <Popover open={menuOpen} onOpenChange={setMenuOpen}>
        <PopoverContent
          anchor={menu?.anchor}
          align="end"
          className="w-64 max-w-[calc(var(--app-viewport-width)-24px)] gap-0 p-1.5"
        >
          <PopoverTitle className="sr-only">Mais opções para {menu?.name}</PopoverTitle>
          <Button
            variant="ghost"
            size="lg"
            className={
              menu?.destructive
                ? "w-full justify-start text-destructive-text hover:text-destructive-text"
                : "w-full justify-start"
            }
            onClick={() => {
              setMenuOpen(false);
              menu?.anchor.focus();
              menu?.run();
            }}
          >
            {menu?.icon}
            {menu?.label}
          </Button>
        </PopoverContent>
      </Popover>
    </>
  );
}
