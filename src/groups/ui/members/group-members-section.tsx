"use client";

import type { GroupSnapshot } from "@/groups/domain/group";
import { GroupMembersList, type GroupMembersListProps } from "@/groups/ui/members/group-members-list";
import { GroupMembersOverlays } from "@/groups/ui/members/group-members-overlays";
import { GroupMembersSettings } from "@/groups/ui/members/group-members-settings";
import { useGroupMemberActions } from "@/groups/ui/members/use-group-member-actions";

type GroupMembersSectionProps = {
  snapshot: GroupSnapshot;
  meId: string;
  onDepart: () => void;
  onShowBalances: () => void;
} & (
  | { settingsOnly: true }
  | ({ settingsOnly?: false } & Pick<GroupMembersListProps, "issuingGuestId" | "onShareGuest">)
);

export function GroupMembersSection(props: GroupMembersSectionProps) {
  const { snapshot, meId, onDepart, onShowBalances } = props;
  const actions = useGroupMemberActions({ snapshot, meId, onDepart });

  return (
    <section>
      <div className="space-y-2">
        {!props.settingsOnly && (
          <GroupMembersList
            snapshot={snapshot}
            meId={meId}
            issuingGuestId={props.issuingGuestId}
            onShareGuest={props.onShareGuest}
            onRemove={actions.setConfirmRemove}
          />
        )}
        {props.settingsOnly && (
          <GroupMembersSettings
            snapshot={snapshot}
            meId={meId}
            archiving={actions.archiving}
            onArchive={() => void actions.handleArchive()}
            onDelete={() => actions.setConfirmDelete(true)}
            onLeave={() => actions.setConfirmLeave(true)}
          />
        )}
      </div>

      <GroupMembersOverlays snapshot={snapshot} meId={meId} actions={actions} onShowBalances={onShowBalances} />
    </section>
  );
}
