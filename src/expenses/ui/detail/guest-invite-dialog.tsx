"use client";

import { useEffect, useRef, type ReactNode } from "react";
import type { GroupSnapshot } from "@/groups/domain/group";
import { claimerOf } from "@/groups/domain/membership";
import { useKeyedWhatsAppShare } from "@/groups/ui/invite/use-keyed-whatsapp-share";
import type { GuestParticipant } from "@/ledger/domain/expense-record";
import { guestOwedCents } from "@/ledger/domain/group-balances";
import { isRefundBill } from "@/ledger/domain/refund-bill";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { formatBRL } from "@/shared/kernel/cents";
import { fullDate } from "@/shared/kernel/dates";
import { Dialog } from "@/shared/ui/dialog";
import { Money } from "@/shared/ui/money";
import { ShareDialogContent, ShareLinkControls, SharePanel, type ShareLinkState } from "@/shared/ui/share-panel";
import { useAppStore } from "@/store/app-store";
import { useClaimLink, type ClaimLink } from "./use-claim-link";

function missingNote(guest: GuestParticipant, { claimed, unconfirmed }: ClaimLink): string | undefined {
  if (claimed) return `${guest.displayName} já entrou no grupo.`;
  if (unconfirmed) return "Não deu para confirmar se o link ainda vale.";
  if (guest.claimLinkGeneration > 0) {
    return "O link atual ficou no aparelho onde foi gerado. Se gerar outro, ele para de funcionar.";
  }
  return undefined;
}

function linkState(link: ClaimLink, guest: GuestParticipant): ShareLinkState {
  if (link.claimUrl !== null) {
    return {
      status: "ready",
      url: link.claimUrl,
      replacing: link.working === "issue",
      disabling: link.working === "revoke",
    };
  }
  return {
    status: "missing",
    note: missingNote(guest, link),
    creating: link.working === "issue",
    disabled: link.working !== null,
    onCreate: link.claimed ? undefined : () => void link.issue(),
  };
}

/**
 * Speaks for everything the guest has in the group once they are on several bills, because the link does. So does a
 * bill of money given back to them, which is no part to pay.
 */
function everythingIn(
  group: GroupSnapshot | null,
  guestId: string,
  expenseId: string,
): { detail: ReactNode; message: string } | null {
  const billCount = group?.guests.find(({ id }) => id === guestId)?.billCount ?? 1;
  if (group === null || (billCount === 1 && !isRefundBill(expenseId))) return null;
  const owedCents = guestOwedCents(group.balances, guestId);
  if (owedCents === 0) {
    return {
      detail: "Tudo acertado",
      message: `Você está em ${billCount === 1 ? "1 conta" : `${billCount} contas`} de "${group.group.name}". Confirma aqui:`,
    };
  }
  return {
    detail: (
      <>
        Falta acertar <Money cents={owedCents} size="sm" tone="negative" />
      </>
    ),
    message: `Sua parte em "${group.group.name}" está em ${formatBRL(owedCents)}. Confirma aqui:`,
  };
}

interface GuestInviteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  guest: GuestParticipant;
  /** The guest's part of the bill the invite was opened from, which speaks for the link while it is their only one. */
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
  const group = useAppStore((state) => state.groups[groupId]) ?? null;
  const claimed = claimerOf(group, guest.id) !== undefined;
  const all = everythingIn(group, guest.id, expenseId);
  const link = useClaimLink({ open, guest, claimed, groupId, expenseId });
  const issued = useRef(false);
  const { issue } = link;
  const neverIssued = !claimed && guest.claimLinkGeneration === 0;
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
          detail={
            all?.detail ?? (
              <>
                Parte de <Money cents={shareCents} size="sm" />
              </>
            )
          }
          message={all?.message ?? `Sua parte em "${expenseTitle}" deu ${formatBRL(shareCents)}. Confirma aqui:`}
          onWhatsApp={(share) => void shareKeyed({ ...share, phone })}
          footer={
            (link.claimUrl !== null || link.unconfirmed) &&
            !claimed && (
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
            <p className="text-center text-xs text-balance text-muted-foreground">
              Expira em {fullDate(link.expiresAt)}
            </p>
          )}
        </SharePanel>
      </ShareDialogContent>
    </Dialog>
  );
}
