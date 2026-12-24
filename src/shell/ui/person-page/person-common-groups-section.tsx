"use client";

import { GroupAvatar } from "@/groups/ui/profile/group-avatar";
import { groupSizeLabel } from "@/groups/domain/event-names";
import type { GroupSnapshot } from "@/groups/domain/group";
import { ListRow } from "@/shared/ui/list-row";
import { SectionCard } from "@/shared/ui/section-card";
import { SectionHeading } from "@/shared/ui/section-heading";

export function CommonGroupsSection({ groups }: { groups: GroupSnapshot[] }) {
  return (
    <section aria-label="Grupos em comum">
      <SectionHeading title="Grupos em comum" count={groups.length} />
      <SectionCard>
        {groups.map((snapshot) => (
          <ListRow
            key={snapshot.group.id}
            href={`/app/groups/${snapshot.group.id}`}
            title={snapshot.group.name}
            subtitle={groupSizeLabel(snapshot)}
            leading={
              <GroupAvatar
                name={snapshot.group.name}
                avatar={snapshot.overview?.avatar}
                groupId={snapshot.group.id}
                size="sm"
              />
            }
          />
        ))}
      </SectionCard>
    </section>
  );
}
