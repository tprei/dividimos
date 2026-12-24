"use client";

import type { GroupSnapshot } from "@/groups/domain/group";
import { GroupMembersList } from "@/groups/ui/members/group-members-list";
import { GroupMembersOverlays } from "@/groups/ui/members/group-members-overlays";
import { GroupMembersSettings } from "@/groups/ui/members/group-members-settings";
import { useGroupMemberActions } from "@/groups/ui/members/use-group-member-actions";
import { useGuestShare } from "@/groups/ui/members/use-guest-share";



interface GroupMembersSectionProps {
  snapshot: GroupSnapshot;
  meId: string;
  onDepart: () => void;
  settingsOnly?: boolean;
}

export function GroupMembersSection({ snapshot, meId, onDepart, settingsOnly = false }: GroupMembersSectionProps) {
  const actions = useGroupMemberActions({ snapshot, meId, onDepart });
  const guest = useGuestShare({ snapshot });

  return (
    <section>
      <div className="space-y-2">
        {!settingsOnly && (
          <GroupMembersList
            snapshot={snapshot}
            meId={meId}
            issuingGuestId={guest.issuingGuestId}
            onShareGuest={guest.handleShareGuest}
            onRemove={actions.setConfirmRemove}
          />
        )}
        {settingsOnly && (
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

      <GroupMembersOverlays snapshot={snapshot} meId={meId} actions={actions} guest={guest} />
    </section>
  );
}
