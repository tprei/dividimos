"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import type { EventRow } from "@/conversations/domain/timeline";
import { getGroupName, personIn, shortNamesIn } from "@/groups/domain/event-names";
import type { GroupSnapshot } from "@/groups/domain/group";
import { GroupAvatar } from "@/groups/ui/profile/group-avatar";
import { UserAvatar } from "@/people/ui/user-avatar";
import { haptics } from "@/shared/device/haptics";
import { SectionCard } from "@/shared/ui/section-card";
import { ActivityRow } from "./activity-row";

export interface ActivityGroupCardProps {
  groupId: string;
  rows: readonly EventRow[];
  groups: Record<string, GroupSnapshot>;
  meId: string;
  voidedIds: ReadonlySet<string>;
}

/** What happened in one group on one day, under the group's name. */
export function ActivityGroupCard({ groupId, rows, groups, meId, voidedIds }: ActivityGroupCardProps) {
  const group = groups[groupId];
  const isDm = group?.group.kind === "dm";
  const counterparty = isDm
    ? (group.members.find(({ userId }) => userId !== meId)?.user ?? group.dmCounterparty)
    : null;
  const name = getGroupName(groupId, groups, meId);
  const href = counterparty ? `/app/conversations/${counterparty.id}` : `/app/groups/${groupId}`;
  const names = shortNamesIn(group, meId);
  const copy = { viewerId: meId, nameOf: (id: string) => names.get(id) ?? null, isDm };

  return (
    <SectionCard>
      <Link
        href={href}
        onClick={() => haptics.tap()}
        className="flex min-h-12 items-center gap-3 px-3 py-2 outline-none transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span aria-hidden="true" className="shrink-0">
          {counterparty ? (
            <UserAvatar
              id={counterparty.id}
              name={counterparty.name}
              avatarUrl={counterparty.avatarUrl}
              size="sm"
              isBot={counterparty.isBot}
            />
          ) : (
            <GroupAvatar name={name} groupId={groupId} avatar={group?.overview?.avatar} size="sm" />
          )}
        </span>
        <h3 className="min-w-0 flex-1 text-base leading-5 font-bold wrap-break-word">{name}</h3>
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </Link>
      <ul className="divide-y divide-border border-t border-border">
        {rows.map((events) => {
          const { id, settlementId } = events[0];
          return (
            <li key={id}>
              <ActivityRow
                events={events}
                groupHref={href}
                copy={copy}
                personOf={(personId) => personIn(group, personId)}
                voided={settlementId !== null && voidedIds.has(settlementId)}
                undoable={group?.settlements.some((settlement) => settlement.id === settlementId) ?? false}
              />
            </li>
          );
        })}
      </ul>
    </SectionCard>
  );
}
