"use client";

import { motion } from "framer-motion";
import { Bot, MessageSquare } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { groupHeroLayoutId } from "@/groups/ui/profile/group-hero";
import { isBotGroup } from "@/groups/domain/bot-group";
import type { GroupSnapshot } from "@/groups/domain/group";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { IconButton } from "@/shared/ui/icon-button";
import { UnreadBadge } from "@/shared/ui/unread-badge";
import { haptics } from "@/shared/device/haptics";
import { cn } from "@/shared/ui/cn";
import { PullScale } from "@/shared/ui/pull-reveal";
import { springs } from "@/shared/ui/animations";
import type { GroupDetailScreen } from "@/shell/ui/group-page/use-group-detail";

export function GroupDetailHeader({
  groupId,
  screen,
  snapshot,
  groupAvatar,
  peopleCount,
  isAcceptedMember,
}: {
  groupId: string;
  screen: GroupDetailScreen;
  snapshot: GroupSnapshot;
  groupAvatar: ReactNode;
  peopleCount: number;
  isAcceptedMember: boolean;
}) {
  const { router, meId, reduced, avatarButtonRef, openProfile } = screen;
  const members = snapshot.members;
  return (
    <ScreenHeader
      back
      leading={
        <button
          type="button"
          ref={avatarButtonRef}
          aria-label="Ver perfil do grupo"
          onClick={() => { haptics.tap(); openProfile(); }}
          className="flex size-11 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <motion.span
            layoutId={reduced ? undefined : groupHeroLayoutId(groupId)}
            transition={springs.reveal}
            className={cn("block", snapshot.overview?.avatar?.kind === "photo" && "avatar-circle")}
          >
            <PullScale>{groupAvatar}</PullScale>
          </motion.span>
        </button>
      }
      subtitle={`${peopleCount} pessoas`}
      title={snapshot.group.name}
      onBack={() => router.push("/app/groups")}
      onTitleClick={() => { haptics.tap(); openProfile(); }}
      titleClickLabel="Ver perfil do grupo"
      titleBadge={
        isBotGroup(members, meId ?? "") ? (
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-gold/40 bg-gold/10 px-2.5 py-1 text-xs font-semibold text-gold">
            <Bot className="size-3.5" aria-hidden="true" />
            Grupo de bots
          </span>
        ) : null
      }
      action={
        isAcceptedMember && (
          <IconButton
            aria-label="Conversa"
            className="relative"
            nativeButton={false}
            role="link"
            render={<Link href={`/app/groups/${groupId}/chat`} />}
            onClick={() => haptics.tap()}
          >
            <MessageSquare className="size-5" />
            {snapshot.unreadCount > 0 && <span aria-label={`${snapshot.unreadCount} mensagens não lidas`}><UnreadBadge count={snapshot.unreadCount} /></span>}
          </IconButton>
        )
      }
    />
  );
}
