"use client";

import type { GroupAvatar as GroupAvatarData } from "@/groups/domain/group";
import { GroupInviteContacts } from "@/groups/ui/invite/group-invite-contacts";
import { useInviteContacts } from "@/groups/ui/invite/use-invite-contacts";
import { useInviteLink } from "@/groups/ui/invite/use-invite-link";
import { useKeyedWhatsAppShare } from "@/groups/ui/invite/use-keyed-whatsapp-share";
import { GroupAvatar } from "@/groups/ui/profile/group-avatar";
import { keyedWhatsAppUsesShareSheet } from "@/shared/device/share";
import { useClientOnly } from "@/shared/device/use-client-only";
import { fullDate } from "@/shared/kernel/dates";
import { Dialog } from "@/shared/ui/dialog";
import { ShareDialogContent, ShareLinkControls, SharePanel } from "@/shared/ui/share-panel";
import { Skeleton } from "@/shared/ui/skeleton";

interface GroupInviteModalProps {
  open: boolean;
  onClose: () => void;
  groupId: string;
  groupName: string;
  groupAvatar?: GroupAvatarData;
  groupSize: string;
}

export function GroupInviteModal({
  open,
  onClose,
  groupId,
  groupName,
  groupAvatar,
  groupSize,
}: GroupInviteModalProps) {
  const usesShareSheet = useClientOnly(keyedWhatsAppUsesShareSheet);
  const shareKeyed = useKeyedWhatsAppShare(open);
  const { link, expiresAt, unconfirmed, deactivating, deactivate, regenerate } = useInviteLink({ open, groupId });
  const replacing = link.status === "ready" && link.replacing === true;
  const url = link.status === "ready" && !replacing && !deactivating ? link.url : null;
  const message = `Entra no grupo "${groupName}" pra gente rachar as contas:`;
  const invites = useInviteContacts({ open, url, message, send: shareKeyed });

  if (!open) return null;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <ShareDialogContent title="Convidar pro grupo">
        <SharePanel
          link={link}
          codeLabel="QR code do convite"
          face={<GroupAvatar name={groupName} avatar={groupAvatar} groupId={groupId} size="sm" />}
          name={groupName}
          detail={groupSize}
          message={message}
          onWhatsApp={(share) => void shareKeyed(share)}
          footer={
            (link.status !== "missing" || unconfirmed) && (
              <ShareLinkControls
                onReplace={unconfirmed ? undefined : regenerate}
                replacing={replacing}
                onDisable={() => void deactivate()}
                disabling={deactivating}
                disabled={link.status === "loading"}
              />
            )
          }
        >
          {link.status === "loading" && <Skeleton className="mx-auto h-4 w-44" />}
          {expiresAt && (
            <p className="text-center text-xs text-muted-foreground">
              Expira em {fullDate(expiresAt)}
            </p>
          )}
          <GroupInviteContacts
            invites={invites}
            disabled={url === null}
            sendLabel={usesShareSheet ? "Compartilhar" : "Enviar"}
          />
        </SharePanel>
      </ShareDialogContent>
    </Dialog>
  );
}
