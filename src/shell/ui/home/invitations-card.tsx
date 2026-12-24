"use client";

import { motion, useReducedMotion } from "framer-motion";
import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { GroupAvatar } from "@/groups/ui/profile/group-avatar";
import { SectionHeading } from "@/shared/ui/section-heading";
import { UserAvatar } from "@/people/ui/user-avatar";
import { Button } from "@/shared/ui/button";
import { ListRow } from "@/shared/ui/list-row";
import { SectionCard } from "@/shared/ui/section-card";
import { haptics } from "@/shared/device/haptics";
import { fadeUp } from "@/shared/ui/animations";
import { useAppStore } from "@/store/app-store";
import type { HomeInvitationItem } from "./home-selectors";

const COLLAPSED_INVITATION_COUNT = 3;

export interface InvitationsCardProps {
  invitations: HomeInvitationItem[];
  pendingGroupId: string | null;
  onAccept: (invitation: HomeInvitationItem) => void;
  onDecline: (invitation: HomeInvitationItem) => void;
  onOpen: (invitation: HomeInvitationItem) => void;
}

function InvitationRow({ invitation, pending, disabled, onAccept, onDecline, onOpen }: {
  invitation: HomeInvitationItem;
  pending: boolean;
  disabled: boolean;
} & Pick<InvitationsCardProps, "onAccept" | "onDecline" | "onOpen">) {
  const avatar = useAppStore((state) => state.groups[invitation.groupId]?.overview?.avatar);
  const [tappedAction, setTappedAction] = useState<"accept" | "decline" | null>(null);
  const isDm = invitation.kind === "dm";
  let subtitle = "Convite para o grupo";
  if (isDm) {
    subtitle = "Quer conversar com você";
  } else if (invitation.inviter) {
    subtitle = `${invitation.inviter.name} te convidou`;
  }
  const invitationLabel = isDm
    ? `conversa com ${invitation.title}`
    : `grupo ${invitation.title}`;

  return (
    <div data-slot="list-row" aria-busy={pending} className="flex items-center pr-3">
      <ListRow
        title={invitation.title}
        subtitle={subtitle}
        className="min-w-0 flex-1 py-3 pr-0"
        leading={isDm ? (
          <UserAvatar
            id={invitation.inviter?.id ?? invitation.groupId}
            name={invitation.title}
            avatarUrl={invitation.inviter?.avatarUrl}
          />
        ) : (
          <GroupAvatar name={invitation.title} groupId={invitation.groupId} avatar={avatar} />
        )}
        onClick={() => {
          haptics.tap();
          onOpen(invitation);
        }}
      />
      <div className="flex shrink-0 items-center">
        <Button
          variant="ghost"
          size="icon"
          className="text-muted-foreground"
          disabled={disabled}
          pending={pending && tappedAction === "decline"}
          aria-label={`Recusar convite para ${invitationLabel}`}
          onClick={() => {
            haptics.tap();
            setTappedAction("decline");
            onDecline(invitation);
          }}
        >
          <X aria-hidden="true" className="size-4" />
        </Button>
        <Button
          variant="secondary"
          size="sm"
          className="min-w-18"
          disabled={disabled}
          pending={pending && tappedAction === "accept"}
          pendingLabel="Aceitando…"
          aria-label={`Aceitar convite para ${invitationLabel}`}
          onClick={() => {
            haptics.tap();
            setTappedAction("accept");
            onAccept(invitation);
          }}
        >
          Aceitar
        </Button>
      </div>
      <span className="sr-only" role="status">{pending ? "Respondendo…" : ""}</span>
    </div>
  );
}

export function InvitationsCard({ invitations, pendingGroupId, onAccept, onDecline, onOpen }: InvitationsCardProps) {
  const [expanded, setExpanded] = useState(false);
  const reducedMotion = useReducedMotion();
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!expanded) return;
    list.current?.querySelectorAll<HTMLElement>("button[data-slot=list-row]")[COLLAPSED_INVITATION_COUNT]?.focus();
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
      <SectionCard ref={list}>
        {visibleInvitations.map((invitation) => (
          <InvitationRow
            key={invitation.groupId}
            invitation={invitation}
            pending={pendingGroupId === invitation.groupId}
            disabled={pendingGroupId !== null}
            onAccept={onAccept}
            onDecline={onDecline}
            onOpen={onOpen}
          />
        ))}
        {!expanded && invitations.length > COLLAPSED_INVITATION_COUNT && (
          <Button
            variant="ghost"
            size="sm"
            className="w-full rounded-none border-t border-border text-xs font-semibold text-muted-foreground"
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
