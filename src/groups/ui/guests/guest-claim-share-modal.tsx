"use client";

import { buildClaimUrl, type ClaimCredential } from "@/groups/domain/claim-link";
import { useKeyedWhatsAppShare } from "@/groups/ui/invite/use-keyed-whatsapp-share";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { Dialog } from "@/shared/ui/dialog";
import { ShareDialogContent, ShareLinkControls, SharePanel } from "@/shared/ui/share-panel";

interface GuestClaimShareModalProps {
  open: boolean;
  onClose: () => void;
  guestId: string;
  guestName: string;
  /** Transient credential from the issuer response; null while closed. */
  credential: ClaimCredential | null;
  expenseTitle: string;
  replacing: boolean;
  onReplace: () => void;
}

export function GuestClaimShareModal({
  open,
  onClose,
  guestId,
  guestName,
  credential,
  expenseTitle,
  replacing,
  onReplace,
}: GuestClaimShareModalProps) {
  const shareKeyed = useKeyedWhatsAppShare(open);

  // The credential lives only in the fragment; buildClaimUrl never puts it in
  // a path, query, or header. With no transient credential there is nothing to show.
  if (!open || credential === null) return null;

  return (
    <Dialog open onOpenChange={(next) => { if (!next) onClose(); }}>
      <ShareDialogContent title={`Convidar ${guestName}`}>
        <SharePanel
          link={{ status: "ready", url: buildClaimUrl(credential), replacing }}
          codeLabel="QR code para entrar na conta"
          face={<GuestAvatar id={guestId} name={guestName} size="sm" />}
          name={guestName}
          detail={expenseTitle}
          message={`${guestName}, participe da conta "${expenseTitle}" no Dividimos!`}
          onWhatsApp={(share) => void shareKeyed(share)}
          footer={<ShareLinkControls onReplace={onReplace} replacing={replacing} />}
        />
      </ShareDialogContent>
    </Dialog>
  );
}
