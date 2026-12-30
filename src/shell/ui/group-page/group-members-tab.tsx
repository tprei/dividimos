"use client";

import { AnimatePresence } from "framer-motion";
import { ChevronDown, Share2 } from "lucide-react";
import { useRef } from "react";
import type { GroupSnapshot } from "@/groups/domain/group";
import { GroupInvitePanel } from "@/groups/ui/invite/group-invite-panel";
import { haptics } from "@/shared/device/haptics";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";
import { InviteButton } from "@/shared/ui/invite-button";
import { GroupMembers } from "@/shell/ui/group-page/group-members";
import type { GroupDetailScreen } from "@/shell/ui/group-page/use-group-detail";

export function GroupMembersTab({
  groupId,
  screen,
  snapshot,
  canInvite,
}: {
  groupId: string;
  screen: GroupDetailScreen;
  snapshot: GroupSnapshot;
  canInvite: boolean;
}) {
  const { meId, setTab, showInvitePanel, setShowInvitePanel, setShowInviteModal, departedRef } = screen;
  const inviteOpenerRef = useRef<HTMLButtonElement>(null);
  const closeInvitePanel = () => {
    setShowInvitePanel(false);
    inviteOpenerRef.current?.focus();
  };

  return (
    <div className="mt-4 space-y-4">
      {canInvite && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            className="flex-1 gap-1.5"
            onClick={() => {
              haptics.tap();
              setShowInviteModal(true);
            }}
            aria-label="Compartilhar link e QR code do grupo"
          >
            <Share2 className="size-4" />
            Link e QR
          </Button>
          <InviteButton
            ref={inviteOpenerRef}
            className="flex-1"
            onClick={() => {
              haptics.tap();
              setShowInvitePanel(!showInvitePanel);
            }}
            aria-expanded={showInvitePanel}
          >
            Convidar
            <ChevronDown className={cn("size-4 motion-safe:transition-transform", showInvitePanel && "rotate-180")} />
          </InviteButton>
        </div>
      )}
      <AnimatePresence>
        {showInvitePanel && canInvite && (
          <GroupInvitePanel
            groupId={groupId}
            members={snapshot.members}
            onClose={closeInvitePanel}
            onInvited={closeInvitePanel}
          />
        )}
      </AnimatePresence>
      <GroupMembers
        snapshot={snapshot}
        meId={meId ?? ""}
        onDepart={() => {
          departedRef.current = true;
        }}
        onShowBalances={() => setTab("saldos")}
      />
    </div>
  );
}
