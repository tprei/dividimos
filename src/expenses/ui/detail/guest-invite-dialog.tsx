"use client";

import { useEffect, useRef } from "react";
import { useKeyedWhatsAppShare } from "@/groups/ui/invite/use-keyed-whatsapp-share";
import type { GuestParticipant } from "@/ledger/domain/expense-record";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { formatBRL } from "@/shared/kernel/cents";
import { Button } from "@/shared/ui/button";
import { Dialog } from "@/shared/ui/dialog";
import { Money } from "@/shared/ui/money";
import { ShareDialogContent, ShareLinkControls, SharePanel, type ShareLinkState } from "@/shared/ui/share-panel";
import { useClaimLink, type ClaimLink } from "./use-claim-link";

function missingNote(guest: GuestParticipant): string {
  if (guest.claimedBy !== null) return `${guest.displayName} já entrou na conta.`;
  if (guest.claimLinkGeneration > 0) {
    return "O link atual ficou no aparelho onde foi gerado. Se gerar outro, ele para de funcionar.";
  }
  return `Quem abrir o link assume a parte de ${guest.displayName}.`;
}

function linkState(link: ClaimLink, guest: GuestParticipant): ShareLinkState {
  if (link.claimUrl !== null) return { status: "ready", url: link.claimUrl, replacing: link.working === "issue" };
  return {
    status: "missing",
    note: missingNote(guest),
    creating: link.working === "issue",
    disabled: link.working !== null,
    onCreate: link.canReplace ? () => void link.issue() : undefined,
  };
}

function ConfirmReplace({ link }: { link: ClaimLink }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-center text-sm">O link atual para de funcionar.</p>
      <div className="flex gap-2">
        <Button
          type="button"
          variant="outline"
          className="min-w-0 flex-1"
          disabled={link.working !== null}
          onClick={() => link.setConfirming(false)}
        >
          Cancelar
        </Button>
        <Button
          type="button"
          variant="destructive"
          className="min-w-0 flex-1"
          pending={link.working === "issue"}
          pendingLabel="Trocando…"
          onClick={() => void link.issue()}
        >
          Trocar link
        </Button>
      </div>
    </div>
  );
}

interface GuestInviteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  guest: GuestParticipant;
  shareCents: number;
  expenseTitle: string;
  expenseId: string;
  groupId: string;
  /** Opens the conversation with this number when the guest came from the contacts. */
  phone?: string;
  /** For a button that already asks for the link: makes the first one without a second tap. */
  issueOnOpen?: boolean;
}

export function GuestInviteDialog({
  open,
  onOpenChange,
  guest,
  shareCents,
  expenseTitle,
  expenseId,
  groupId,
  phone,
  issueOnOpen = false,
}: GuestInviteDialogProps) {
  const shareKeyed = useKeyedWhatsAppShare(open);
  const link = useClaimLink({ open, guest, groupId, expenseId });
  const issued = useRef(false);
  const { issue } = link;
  const neverIssued = guest.claimedBy === null && guest.claimLinkGeneration === 0;
  useEffect(() => {
    if (!open || !issueOnOpen || !neverIssued || issued.current) return;
    issued.current = true;
    void issue();
  }, [open, issueOnOpen, neverIssued, issue]);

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
          onWhatsApp={(share) => void shareKeyed({ ...share, phone })}
          footer={
            link.claimUrl !== null && link.canReplace && (
              link.confirming ? (
                <ConfirmReplace link={link} />
              ) : (
                <ShareLinkControls
                  onReplace={() => link.setConfirming(true)}
                  onDisable={() => void link.revoke()}
                  disabling={link.working === "revoke"}
                />
              )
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
