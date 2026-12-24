"use client";

import { motion, useReducedMotion } from "framer-motion";
import { useEffect, useRef, useState } from "react";
import type { PendingInvitation } from "@/groups/application/group-lists";
import { InvitationRow } from "@/groups/ui/list/invitation-row";
import { haptics } from "@/shared/device/haptics";
import { fadeUp } from "@/shared/ui/animations";
import { Button } from "@/shared/ui/button";
import { SectionCard } from "@/shared/ui/section-card";
import { SectionHeading } from "@/shared/ui/section-heading";

const COLLAPSED_INVITATION_COUNT = 3;

export interface InvitationsCardProps {
  invitations: PendingInvitation[];
  pendingGroupId: string | null;
  onAccept: (invitation: PendingInvitation) => void;
  onDecline: (invitation: PendingInvitation) => void;
}

export function InvitationsCard({ invitations, pendingGroupId, onAccept, onDecline }: InvitationsCardProps) {
  const [expanded, setExpanded] = useState(false);
  const reducedMotion = useReducedMotion();
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!expanded) return;
    list.current?.querySelectorAll<HTMLElement>("[data-slot=list-row]")[COLLAPSED_INVITATION_COUNT]?.focus();
  }, [expanded]);

  if (invitations.length === 0) return null;

  const visibleInvitations = expanded ? invitations : invitations.slice(0, COLLAPSED_INVITATION_COUNT);

  return (
    <motion.section
      aria-label="Convites"
      variants={fadeUp()}
      initial={reducedMotion ? false : "hidden"}
      animate="visible"
    >
      <SectionHeading title="Convites" count={invitations.length} />
      <SectionCard ref={list} className="divide-y divide-border">
        {visibleInvitations.map((invitation) => (
          <InvitationRow
            key={invitation.groupId}
            invitation={invitation}
            pending={pendingGroupId === invitation.groupId}
            disabled={pendingGroupId !== null}
            onAccept={onAccept}
            onDecline={onDecline}
          />
        ))}
        {!expanded && invitations.length > COLLAPSED_INVITATION_COUNT && (
          <Button
            variant="ghost"
            className="w-full rounded-none text-muted-foreground"
            onClick={() => {
              haptics.selectionChanged();
              setExpanded(true);
            }}
          >
            Ver todos ({invitations.length})
          </Button>
        )}
      </SectionCard>
    </motion.section>
  );
}
