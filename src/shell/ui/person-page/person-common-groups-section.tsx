"use client";

import { GroupAvatar } from "@/groups/ui/profile/group-avatar";
import { acceptedMembers } from "@/groups/domain/membership";
import type { GroupSnapshot } from "@/groups/domain/group";
import { ListRow } from "@/shared/ui/list-row";
import { SectionCard } from "@/shared/ui/section-card";
import { SectionHeading } from "@/shared/ui/section-heading";

export function CommonGroupsSection({ groups }: { groups: GroupSnapshot[] }) {
  return (
    <section aria-label="Grupos em comum">
      <SectionHeading title="Grupos em comum" count={groups.length} />
      <SectionCard>
        {groups.map((snapshot) => {
          const people = acceptedMembers(snapshot.members).length + snapshot.guests.length;
          return (
            <ListRow
              key={snapshot.group.id}
              href={`/app/groups/${snapshot.group.id}`}
              title={snapshot.group.name}
              subtitle={`${people} ${people === 1 ? "pessoa" : "pessoas"}`}
              leading={
                <GroupAvatar
                  name={snapshot.group.name}
                  avatar={snapshot.overview?.avatar}
                  groupId={snapshot.group.id}
                  size="sm"
                />
              }
            />
          );
        })}
      </SectionCard>
    </section>
  );
}
