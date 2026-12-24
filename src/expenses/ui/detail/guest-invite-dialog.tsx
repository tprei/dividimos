"use client";

import { useKeyedWhatsAppShare } from "@/groups/ui/invite/use-keyed-whatsapp-share";
import type { GuestParticipant } from "@/ledger/domain/expense-record";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { formatBRL } from "@/shared/kernel/cents";
import { Dialog } from "@/shared/ui/dialog";
import { Money } from "@/shared/ui/money";
import { ShareDialogContent, ShareLinkControls, SharePanel, type ShareLinkState } from "@/shared/ui/share-panel";
import { useClaimLink, type ClaimLink } from "./use-claim-link";

function missingNote(guest: GuestParticipant, unconfirmed: boolean): string {
  if (guest.claimedBy !== null) return `${guest.displayName} já entrou na conta.`;
  if (unconfirmed) return "Não deu para confirmar se o link ainda vale.";
  if (guest.claimLinkGeneration > 0) {
    return "O link atual ficou no aparelho onde foi gerado. Se gerar outro, ele para de funcionar.";
  }
  return `Quem abrir o link assume a parte de ${guest.displayName}.`;
}

function linkState(link: ClaimLink, guest: GuestParticipant): ShareLinkState {
  if (link.claimUrl !== null) {
    return { status: "ready", url: link.claimUrl, replacing: link.working === "issue", disabling: link.working === "revoke" };
  }
  return {
    status: "missing",
    note: missingNote(guest, link.unconfirmed),
    creating: link.working === "issue",
    disabled: link.working !== null,
    onCreate: link.canReplace ? () => void link.issue() : undefined,
  };
}

interface GuestInviteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  guest: GuestParticipant;
  shareCents: number;
  expenseTitle: string;
  expenseId: string;
  billVersionNo: number;
  groupId: string;
}

export function GuestInviteDialog({
  open,
  onOpenChange,
  guest,
  shareCents,
  expenseTitle,
  expenseId,
  billVersionNo,
  groupId,
}: GuestInviteDialogProps) {
  const shareKeyed = useKeyedWhatsAppShare(open);
  const link = useClaimLink({ open, guest, groupId, expenseId, billVersionNo });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <ShareDialogContent title={`Convidar ${guest.displayName}`}>
        <SharePanel
          link={linkState(link, guest)}
          codeLabel={`QR code do convite de ${guest.displayName}`}
          face={<GuestAvatar id={guest.id} name={guest.displayName} size="sm" />}
          name={guest.displayName}
          detail={<>Parte de <Money cents={shareCents} size="sm" /></>}
          message={`Participe da conta "${expenseTitle}" no Dividimos! Sua parte: ${formatBRL(shareCents)}`}
          onWhatsApp={(share) => void shareKeyed(share)}
          footer={
            (link.claimUrl !== null || link.unconfirmed) && link.canReplace && (
              <ShareLinkControls
                onReplace={link.unconfirmed ? undefined : () => void link.issue()}
                replacing={link.working === "issue"}
                onDisable={() => void link.revoke()}
                disabling={link.working === "revoke"}
                disabled={link.working === "issue"}
              />
            )
          }
        >
          {link.expiresAt && (
            <p className="text-center text-xs text-muted-foreground">
              Expira em {new Date(link.expiresAt).toLocaleDateString("pt-BR")}
            </p>
          )}
        </SharePanel>
      </ShareDialogContent>
    </Dialog>
  );
}
