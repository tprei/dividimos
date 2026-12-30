"use client";

import { monthAndYear } from "@/shared/kernel/dates";
import { motion, useReducedMotion } from "framer-motion";
import { Archive, ChevronRight, MessageSquare } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { GroupAvatarEditor } from "@/groups/ui/profile/group-avatar-editor";
import { GroupHero } from "@/groups/ui/profile/group-hero";
import { GroupInviteModal } from "@/groups/ui/invite/group-invite-modal";
import { GroupMembersSection } from "@/groups/ui/members/group-members-section";
import { GroupSpendingSection } from "@/groups/ui/members/group-spending-section";
import { AvatarStack } from "@/people/ui/avatar-stack";
import { haptics } from "@/shared/device/haptics";
import { springs } from "@/shared/ui/animations";
import { buttonVariants } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";
import { InviteButton } from "@/shared/ui/invite-button";
import type { GroupSnapshot } from "@/groups/domain/group";
import { isGroupArchived } from "@/groups/domain/group-policy";
import { acceptedMembers, membersInOrder } from "@/groups/domain/membership";
import { selectMoneyRead } from "@/groups/application/money-read";
import { useAppStore } from "@/store/app-store";
import { groupSizeLabel } from "@/groups/domain/event-names";

export interface GroupProfileViewProps {
  groupId: string;
  snapshot: GroupSnapshot;
  meId: string | null;
  onClose: () => void;
  onShowMembers: () => void;
  onShowBalances: () => void;
  onDepart: () => void;
}

const bodyVariants = {
  hidden: { opacity: 0, y: 14 },
  visible: { opacity: 1, y: 0, transition: { ...springs.reveal, delay: 0.06 } },
};

const bodyReducedVariants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: 0.12 } },
};

/**
 * The expanded face of a group, shown in place of the Saldos/Contas/Membros
 * tabs.
 */
export function GroupProfileView({
  groupId,
  snapshot,
  meId,
  onClose,
  onShowMembers,
  onShowBalances,
  onDepart,
}: GroupProfileViewProps) {
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorAnchor, setEditorAnchor] = useState<HTMLElement | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const reduced = useReducedMotion() ?? false;
  const moneyRead = useAppStore((state) => selectMoneyRead(state, groupId));

  const { group, overview } = snapshot;
  const accepted = acceptedMembers(membersInOrder(snapshot, meId));
  const isAcceptedMember = accepted.some((m) => m.userId === meId);
  const canEdit = isAcceptedMember && group.kind === "group";

  return (
    <div className="mx-auto max-w-lg pb-6 md:max-w-2xl md:px-4 md:pt-4">
      <GroupHero
        groupId={groupId}
        name={group.name}
        avatar={overview?.avatar}
        meta={`Desde ${monthAndYear(group.createdAt)}`}
        onBack={onClose}
        onEdit={
          canEdit
            ? (anchor) => {
                haptics.tap();
                setEditorAnchor(anchor);
                setEditorOpen(true);
              }
            : undefined
        }
      />

      <motion.div variants={reduced ? bodyReducedVariants : bodyVariants} className="px-4 md:px-0">
        <div className="mt-6 grid grid-cols-2 gap-3 large-text:max-[360px]:grid-cols-1">
          {isAcceptedMember && (
            <Link
              href={`/app/groups/${groupId}/chat`}
              className={cn(buttonVariants({ variant: "outline" }), "gap-2 border-border bg-card text-foreground")}
            >
              <MessageSquare className="size-4" aria-hidden="true" />
              Conversa
            </Link>
          )}
          <InviteButton
            className="bg-card"
            onClick={() => {
              haptics.tap();
              setInviteOpen(true);
            }}
            disabled={!isAcceptedMember}
          />
        </div>
        <GroupInviteModal
          open={inviteOpen}
          onClose={() => setInviteOpen(false)}
          groupId={groupId}
          groupName={group.name}
          groupAvatar={overview?.avatar}
          groupSize={groupSizeLabel(snapshot)}
        />

        <div className="mt-6 space-y-6">
          <button
            type="button"
            onClick={onShowMembers}
            className="flex min-h-14 w-full flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card p-4 text-left font-semibold transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring"
          >
            <AvatarStack
              size="sm"
              max={5}
              people={[
                ...accepted.map((member) => ({
                  id: member.userId,
                  name: member.user.name,
                  avatarUrl: member.user.avatarUrl,
                })),
                ...snapshot.guests.map((guest) => ({
                  id: guest.id,
                  name: guest.displayName,
                  avatarUrl: null,
                  isGuest: true,
                })),
              ]}
            />
            <span className="flex shrink-0 items-center gap-1">
              {groupSizeLabel(snapshot)}
              <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
            </span>
          </button>
          <GroupSpendingSection spending={overview?.spending} meId={meId ?? ""} moneyRead={moneyRead} />
          {isGroupArchived(snapshot) && (
            <p className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <Archive className="size-4" aria-hidden="true" />
              Grupo arquivado
            </p>
          )}
          <GroupMembersSection
            settingsOnly
            snapshot={snapshot}
            meId={meId ?? ""}
            onDepart={onDepart}
            onShowBalances={onShowBalances}
          />
        </div>
      </motion.div>
      {canEdit && (
        <GroupAvatarEditor groupId={groupId} open={editorOpen} onOpenChange={setEditorOpen} anchor={editorAnchor} />
      )}
    </div>
  );
}
